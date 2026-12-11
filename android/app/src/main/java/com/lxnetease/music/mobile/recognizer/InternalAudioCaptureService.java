package com.lxnetease.music.mobile.recognizer;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioPlaybackCaptureConfiguration;
import android.media.AudioRecord;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.util.Log;

import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;

import com.lxnetease.music.mobile.MainActivity;
import com.lxnetease.music.mobile.R;

/**
 * Foreground service that owns the Android 10+ MediaProjection session used to capture
 * internal device playback audio (e.g. while scrolling short videos) without microphone noise.
 */
public class InternalAudioCaptureService extends Service {
  private static final String TAG = "InternalAudioService";
  private static final String CHANNEL_ID = "lx_internal_audio_capture";
  private static final int NOTIFICATION_ID = 49102;

  public static final String ACTION_START = "com.lxflow.music.recognizer.ACTION_START";
  public static final String ACTION_STOP = "com.lxflow.music.recognizer.ACTION_STOP";
  public static final String EXTRA_RESULT_CODE = "result_code";
  public static final String EXTRA_RESULT_DATA = "result_data";

  public interface SessionListener {
    void onProjectionReady();
    void onProjectionError(String message);
    void onProjectionStopped(String reason);
  }

  private static volatile InternalAudioCaptureService activeInstance = null;
  private static volatile SessionListener sessionListener = null;

  private MediaProjection mediaProjection = null;
  private MediaProjection.Callback projectionCallback = null;

  public static void setSessionListener(@Nullable SessionListener listener) {
    sessionListener = listener;
  }

  public static boolean isProjectionActive() {
    InternalAudioCaptureService inst = activeInstance;
    return inst != null && inst.mediaProjection != null;
  }

  @Nullable
  public static AudioRecord createPlaybackAudioRecord(int sampleRate, int bufferSize) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
      return null;
    }
    InternalAudioCaptureService inst = activeInstance;
    if (inst == null || inst.mediaProjection == null) {
      return null;
    }
    try {
      AudioPlaybackCaptureConfiguration config =
        new AudioPlaybackCaptureConfiguration.Builder(inst.mediaProjection)
          .addMatchingUsage(AudioAttributes.USAGE_MEDIA)
          .addMatchingUsage(AudioAttributes.USAGE_GAME)
          .addMatchingUsage(AudioAttributes.USAGE_UNKNOWN)
          .build();

      AudioFormat format = new AudioFormat.Builder()
        .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
        .setSampleRate(sampleRate)
        .setChannelMask(AudioFormat.CHANNEL_IN_MONO)
        .build();

      AudioRecord recorder = new AudioRecord.Builder()
        .setAudioFormat(format)
        .setBufferSizeInBytes(bufferSize)
        .setAudioPlaybackCaptureConfig(config)
        .build();

      if (recorder.getState() == AudioRecord.STATE_INITIALIZED) {
        return recorder;
      }
      recorder.release();
    } catch (Exception err) {
      Log.w(TAG, "Failed to create AudioPlaybackCapture AudioRecord", err);
    }
    return null;
  }

  public static void stopService(Context context) {
    InternalAudioCaptureService inst = activeInstance;
    if (inst != null) {
      inst.stopInternal("user_closed");
      return;
    }
    try {
      Intent intent = new Intent(context, InternalAudioCaptureService.class);
      intent.setAction(ACTION_STOP);
      context.stopService(intent);
    } catch (Exception ignored) {
    }
  }

  @Override
  public void onCreate() {
    super.onCreate();
    activeInstance = this;
  }

  @Override
  public int onStartCommand(Intent intent, int flags, int startId) {
    if (intent == null || ACTION_STOP.equals(intent.getAction())) {
      stopInternal("stopped");
      return START_NOT_STICKY;
    }

    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
      notifyError("内录识曲需要 Android 10 及以上系统");
      stopSelf();
      return START_NOT_STICKY;
    }

    try {
      startAsForeground();
    } catch (Exception err) {
      Log.e(TAG, "Failed to promote service to foreground", err);
      notifyError("无法启动内录前台服务：" + err.getMessage());
      stopSelf();
      return START_NOT_STICKY;
    }

    int resultCode = intent.getIntExtra(EXTRA_RESULT_CODE, 0);
    Intent resultData = intent.getParcelableExtra(EXTRA_RESULT_DATA);
    if (resultData == null) {
      notifyError("未获取到系统内录授权数据，请重新授权");
      stopInternal("missing_token");
      return START_NOT_STICKY;
    }

    releaseProjectionQuietly();

    try {
      MediaProjectionManager manager =
        (MediaProjectionManager) getSystemService(Context.MEDIA_PROJECTION_SERVICE);
      if (manager == null) {
        notifyError("当前设备不支持系统音频捕获服务");
        stopInternal("unsupported");
        return START_NOT_STICKY;
      }

      MediaProjection projection = manager.getMediaProjection(resultCode, resultData);
      if (projection == null) {
        notifyError("获取系统音频捕获权限失败，请重试");
        stopInternal("projection_null");
        return START_NOT_STICKY;
      }

      projectionCallback = new MediaProjection.Callback() {
        @Override
        public void onStop() {
          Log.i(TAG, "MediaProjection stopped by system/user");
          stopInternal("projection_revoked");
        }
      };
      projection.registerCallback(projectionCallback, new Handler(Looper.getMainLooper()));
      mediaProjection = projection;
      notifyReady();
    } catch (Exception err) {
      Log.e(TAG, "getMediaProjection failed", err);
      notifyError("启动系统内录失败：" + err.getMessage());
      stopInternal("projection_error");
    }

    return START_NOT_STICKY;
  }

  private void startAsForeground() {
    createNotificationChannel();
    Intent launchIntent = new Intent(this, MainActivity.class);
    launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
    int piFlags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
      ? PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
      : PendingIntent.FLAG_UPDATE_CURRENT;
    PendingIntent contentIntent = PendingIntent.getActivity(this, 0, launchIntent, piFlags);

    Intent stopIntent = new Intent(this, InternalAudioCaptureService.class);
    stopIntent.setAction(ACTION_STOP);
    PendingIntent stopPending = PendingIntent.getService(this, 1, stopIntent, piFlags);

    Notification notification = new NotificationCompat.Builder(this, CHANNEL_ID)
      .setContentTitle("悬浮内录识曲已开启")
      .setContentText("刷短视频时点击悬浮球即可识别手机内部播放的歌曲")
      .setSmallIcon(R.mipmap.ic_launcher)
      .setOngoing(true)
      .setSilent(true)
      .setPriority(NotificationCompat.PRIORITY_LOW)
      .setContentIntent(contentIntent)
      .addAction(0, "关闭悬浮识曲", stopPending)
      .build();

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      startForeground(
        NOTIFICATION_ID,
        notification,
        ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
      );
    } else {
      startForeground(NOTIFICATION_ID, notification);
    }
  }

  private void createNotificationChannel() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
    NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
    if (nm == null) return;
    NotificationChannel channel = new NotificationChannel(
      CHANNEL_ID,
      "悬浮内录识曲",
      NotificationManager.IMPORTANCE_LOW
    );
    channel.setDescription("用于在后台捕获手机内部播放的音乐旋律以进行听歌识曲");
    channel.setSound(null, null);
    channel.enableVibration(false);
    nm.createNotificationChannel(channel);
  }

  private void releaseProjectionQuietly() {
    MediaProjection proj = mediaProjection;
    mediaProjection = null;
    MediaProjection.Callback cb = projectionCallback;
    projectionCallback = null;
    if (proj != null) {
      try {
        if (cb != null) proj.unregisterCallback(cb);
      } catch (Exception ignored) {
      }
      try {
        proj.stop();
      } catch (Exception ignored) {
      }
    }
  }

  private void stopInternal(String reason) {
    releaseProjectionQuietly();
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
        stopForeground(STOP_FOREGROUND_REMOVE);
      } else {
        stopForeground(true);
      }
    } catch (Exception ignored) {
    }
    stopSelf();
    notifyStopped(reason);
  }

  private void notifyReady() {
    SessionListener listener = sessionListener;
    if (listener != null) listener.onProjectionReady();
  }

  private void notifyError(String message) {
    SessionListener listener = sessionListener;
    if (listener != null) listener.onProjectionError(message);
  }

  private void notifyStopped(String reason) {
    SessionListener listener = sessionListener;
    if (listener != null) listener.onProjectionStopped(reason);
  }

  @Override
  public void onDestroy() {
    releaseProjectionQuietly();
    if (activeInstance == this) {
      activeInstance = null;
    }
    super.onDestroy();
  }

  @Nullable
  @Override
  public IBinder onBind(Intent intent) {
    return null;
  }
}
