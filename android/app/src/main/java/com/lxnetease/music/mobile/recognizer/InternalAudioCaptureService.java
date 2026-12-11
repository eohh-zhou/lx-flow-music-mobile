package com.lxnetease.music.mobile.recognizer;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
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
import androidx.core.content.ContextCompat;

import com.lxnetease.music.mobile.MainActivity;
import com.lxnetease.music.mobile.R;

/**
 * Foreground service that owns the Android 10+ MediaProjection session used to capture
 * internal device playback audio (e.g. while scrolling short videos) AND optionally
 * maintains foreground microphone capability so background floating recognition can
 * seamlessly fall back to microphone capture for apps that block AudioPlaybackCapture.
 */
public class InternalAudioCaptureService extends Service {
  private static final String TAG = "InternalAudioService";
  private static final String CHANNEL_ID = "lx_internal_audio_capture";
  private static final int NOTIFICATION_ID = 49102;

  public static final String ACTION_START = "com.lxflow.music.recognizer.ACTION_START";
  public static final String ACTION_START_MIC_ONLY = "com.lxflow.music.recognizer.ACTION_START_MIC_ONLY";
  public static final String ACTION_STOP = "com.lxflow.music.recognizer.ACTION_STOP";
  public static final String EXTRA_RESULT_CODE = "result_code";
  public static final String EXTRA_RESULT_DATA = "result_data";

  public static final class CaptureTrack {
    public final AudioRecord recorder;
    public final int sampleRate;
    public final int channelCount;

    public CaptureTrack(AudioRecord recorder, int sampleRate, int channelCount) {
      this.recorder = recorder;
      this.sampleRate = sampleRate;
      this.channelCount = channelCount;
    }
  }

  public interface SessionListener {
    void onProjectionReady();
    void onProjectionError(String message);
    void onProjectionStopped(String reason);
  }

  private static volatile InternalAudioCaptureService activeInstance = null;
  private static volatile SessionListener sessionListener = null;

  private MediaProjection mediaProjection = null;
  private MediaProjection.Callback projectionCallback = null;
  private volatile boolean micOnlyMode = false;

  public static void setSessionListener(@Nullable SessionListener listener) {
    sessionListener = listener;
  }

  public static boolean isProjectionActive() {
    InternalAudioCaptureService inst = activeInstance;
    return inst != null && inst.mediaProjection != null;
  }

  public static boolean isServiceActive() {
    InternalAudioCaptureService inst = activeInstance;
    return inst != null && (inst.mediaProjection != null || inst.micOnlyMode);
  }

  public static boolean isMicOnlyMode() {
    InternalAudioCaptureService inst = activeInstance;
    return inst != null && inst.micOnlyMode && inst.mediaProjection == null;
  }

  /**
   * Probe device Audio HAL formats in descending compatibility order (48kHz Stereo first,
   * matching Android AudioFlinger's native mixer output on almost all OEM ROMs) and create
   * an AudioPlaybackCapture AudioRecord.
   */
  @Nullable
  public static CaptureTrack createPlaybackCaptureTrack() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
      return null;
    }
    InternalAudioCaptureService inst = activeInstance;
    if (inst == null || inst.mediaProjection == null) {
      return null;
    }

    int[][] profiles = new int[][]{
      {48000, AudioFormat.CHANNEL_IN_STEREO, 2},
      {44100, AudioFormat.CHANNEL_IN_STEREO, 2},
      {48000, AudioFormat.CHANNEL_IN_MONO, 1},
      {44100, AudioFormat.CHANNEL_IN_MONO, 1},
      {16000, AudioFormat.CHANNEL_IN_MONO, 1},
    };

    for (int[] profile : profiles) {
      int rate = profile[0];
      int channelMask = profile[1];
      int channels = profile[2];
      try {
        int minBuf = AudioRecord.getMinBufferSize(rate, channelMask, AudioFormat.ENCODING_PCM_16BIT);
        if (minBuf <= 0) {
          minBuf = rate * channels * 2 / 5;
        }
        int bufSize = Math.max(minBuf * 3, rate * channels * 2 / 4);

        AudioPlaybackCaptureConfiguration config =
          new AudioPlaybackCaptureConfiguration.Builder(inst.mediaProjection)
            .addMatchingUsage(AudioAttributes.USAGE_MEDIA)
            .addMatchingUsage(AudioAttributes.USAGE_GAME)
            .addMatchingUsage(AudioAttributes.USAGE_UNKNOWN)
            .build();

        AudioFormat format = new AudioFormat.Builder()
          .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
          .setSampleRate(rate)
          .setChannelMask(channelMask)
          .build();

        AudioRecord recorder = new AudioRecord.Builder()
          .setAudioFormat(format)
          .setBufferSizeInBytes(bufSize)
          .setAudioPlaybackCaptureConfig(config)
          .build();

        if (recorder.getState() == AudioRecord.STATE_INITIALIZED) {
          Log.i(TAG, "AudioPlaybackCapture initialized at " + rate + "Hz ch=" + channels + " buf=" + bufSize);
          return new CaptureTrack(recorder, rate, channels);
        }
        recorder.release();
      } catch (Exception err) {
        Log.w(TAG, "AudioPlaybackCapture probe failed for " + rate + "Hz ch=" + channels + ": " + err.getMessage());
      }
    }
    return null;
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

    if (ACTION_START_MIC_ONLY.equals(intent.getAction())) {
      releaseProjectionQuietly();
      micOnlyMode = true;
      try {
        startAsForeground(true);
        notifyReady();
      } catch (Exception err) {
        micOnlyMode = false;
        Log.e(TAG, "Failed to promote mic-only floating service to foreground", err);
        notifyError("无法启动悬浮识曲前台服务：" + err.getMessage());
        stopSelf();
      }
      return START_NOT_STICKY;
    }

    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
      notifyError("内录识曲需要 Android 10 及以上系统");
      stopSelf();
      return START_NOT_STICKY;
    }

    micOnlyMode = false;
    try {
      startAsForeground(false);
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

  private void startAsForeground(boolean micOnly) {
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

    String title = micOnly ? "悬浮外放识曲已开启" : "悬浮内录识曲已开启";
    String content = micOnly
      ? "刷短视频或听外放时点击悬浮球即可后台识曲"
      : "刷短视频时点击悬浮球即可识别内部播放歌曲（限制应用将自动切外放）";

    Notification notification = new NotificationCompat.Builder(this, CHANNEL_ID)
      .setContentTitle(title)
      .setContentText(content)
      .setSmallIcon(R.mipmap.ic_launcher)
      .setOngoing(true)
      .setSilent(true)
      .setPriority(NotificationCompat.PRIORITY_LOW)
      .setContentIntent(contentIntent)
      .addAction(0, "关闭悬浮识曲", stopPending)
      .build();

    boolean hasRecordAudio =
      ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
        == PackageManager.PERMISSION_GRANTED;

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      int fgsType = 0;
      if (micOnly) {
        fgsType = ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
      } else {
        fgsType = ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION;
        if (hasRecordAudio) {
          fgsType |= ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
        }
      }
      try {
        startForeground(NOTIFICATION_ID, notification, fgsType);
      } catch (SecurityException secErr) {
        // Fallback if OEM restricts combined FGS types on a specific ROM
        if (!micOnly) {
          Log.w(TAG, "Combined FGS type rejected, falling back to MEDIA_PROJECTION only", secErr);
          startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION);
        } else {
          throw secErr;
        }
      }
    } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      startForeground(
        NOTIFICATION_ID,
        notification,
        micOnly ? ServiceInfo.FOREGROUND_SERVICE_TYPE_NONE : ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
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
    channel.setDescription("用于在后台捕获手机内部播放或外放的音乐旋律以进行听歌识曲");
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
    micOnlyMode = false;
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
    micOnlyMode = false;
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
