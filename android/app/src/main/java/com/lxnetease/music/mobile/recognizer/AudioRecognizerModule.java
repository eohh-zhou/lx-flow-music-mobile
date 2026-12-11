package com.lxnetease.music.mobile.recognizer;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.media.projection.MediaProjectionManager;
import android.net.Uri;
import android.os.Build;
import android.os.Process;
import android.provider.Settings;
import android.util.Base64;
import android.util.Log;

import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;

import com.facebook.react.bridge.ActivityEventListener;
import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.BaseActivityEventListener;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.WritableMap;
import com.facebook.react.modules.core.DeviceEventManagerModule;
import com.lxnetease.music.mobile.MainActivity;

import java.io.ByteArrayOutputStream;

public class AudioRecognizerModule extends ReactContextBaseJavaModule {
  private static final String TAG = "AudioRecognizerModule";
  private static final String EVENT_LEVEL = "audioRecognizerLevel";
  private static final String EVENT_OVERLAY_ACTION = "audioRecognizerOverlayAction";
  private static final String EVENT_PROJECTION_STATE = "audioRecognizerProjectionState";
  private static final int REQUEST_MEDIA_PROJECTION = 49103;

  private static final int SAMPLE_RATE = 16000;
  private static final int MAX_DURATION_SECONDS = 20;
  private static final int MAX_BUFFER_BYTES = SAMPLE_RATE * 2 * MAX_DURATION_SECONDS;

  private final ReactApplicationContext reactContext;
  private final Object bufferLock = new Object();
  private final Object projectionLock = new Object();
  private final FloatingRecognizerOverlay floatingOverlay;

  private volatile boolean isRecording = false;
  private volatile String activeCaptureSource = "mic";
  private AudioRecord audioRecord = null;
  private Thread recordingThread = null;
  private ByteArrayOutputStream pcmBuffer = null;
  private long startTimeMs = 0L;
  private Promise pendingProjectionPromise = null;

  private final ActivityEventListener activityEventListener = new BaseActivityEventListener() {
    @Override
    public void onActivityResult(Activity activity, int requestCode, int resultCode, Intent data) {
      if (requestCode != REQUEST_MEDIA_PROJECTION) return;
      if (resultCode != Activity.RESULT_OK || data == null) {
        WritableMap cancelled = Arguments.createMap();
        cancelled.putBoolean("granted", false);
        cancelled.putBoolean("active", false);
        resolvePendingProjection(cancelled);
        return;
      }

      try {
        Intent serviceIntent = new Intent(reactContext, InternalAudioCaptureService.class);
        serviceIntent.setAction(InternalAudioCaptureService.ACTION_START);
        serviceIntent.putExtra(InternalAudioCaptureService.EXTRA_RESULT_CODE, resultCode);
        serviceIntent.putExtra(InternalAudioCaptureService.EXTRA_RESULT_DATA, data);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
          reactContext.startForegroundService(serviceIntent);
        } else {
          reactContext.startService(serviceIntent);
        }
      } catch (Exception err) {
        rejectPendingProjection("E_SERVICE_START", "启动内录前台服务失败：" + err.getMessage(), err);
      }
    }
  };

  private final InternalAudioCaptureService.SessionListener projectionListener =
    new InternalAudioCaptureService.SessionListener() {
      @Override
      public void onProjectionReady() {
        WritableMap res = Arguments.createMap();
        res.putBoolean("granted", true);
        res.putBoolean("active", true);
        resolvePendingProjection(res);
        emitProjectionState(true, "ready");
      }

      @Override
      public void onProjectionError(String message) {
        rejectPendingProjection("E_PROJECTION_FAILED", message != null ? message : "内录初始化失败", null);
        emitProjectionState(false, "error");
      }

      @Override
      public void onProjectionStopped(String reason) {
        if ("internal".equals(activeCaptureSource) && isRecording) {
          stopInternal();
        }
        floatingOverlay.hide();
        emitProjectionState(false, reason != null ? reason : "stopped");
      }
    };

  public AudioRecognizerModule(ReactApplicationContext context) {
    super(context);
    this.reactContext = context;
    this.floatingOverlay = new FloatingRecognizerOverlay(context, this::emitOverlayAction);
    context.addActivityEventListener(activityEventListener);
    InternalAudioCaptureService.setSessionListener(projectionListener);
  }

  @NonNull
  @Override
  public String getName() {
    return "AudioRecognizerModule";
  }

  @ReactMethod
  public void addListener(String eventName) {
    // Required for NativeEventEmitter
  }

  @ReactMethod
  public void removeListeners(Integer count) {
    // Required for NativeEventEmitter
  }

  @ReactMethod
  public void getInternalCaptureCapabilities(Promise promise) {
    try {
      WritableMap map = Arguments.createMap();
      map.putBoolean("supported", Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q);
      map.putBoolean("hasOverlayPermission", hasOverlayPermissionInternal());
      map.putBoolean("isProjectionActive", InternalAudioCaptureService.isProjectionActive());
      map.putBoolean("isOverlayVisible", floatingOverlay.isVisible());
      map.putInt("sdkInt", Build.VERSION.SDK_INT);
      promise.resolve(map);
    } catch (Exception err) {
      promise.reject("E_CAPABILITIES", err.getMessage(), err);
    }
  }

  @ReactMethod
  public void checkOverlayPermission(Promise promise) {
    promise.resolve(hasOverlayPermissionInternal());
  }

  @ReactMethod
  public void openOverlayPermissionSettings(Promise promise) {
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
        Intent intent = new Intent(
          Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
          Uri.parse("package:" + reactContext.getPackageName())
        );
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        reactContext.startActivity(intent);
      }
      promise.resolve(true);
    } catch (Exception err) {
      promise.reject("E_OVERLAY_SETTINGS", "无法打开悬浮窗权限设置页：" + err.getMessage(), err);
    }
  }

  @ReactMethod
  public void requestInternalCapturePermission(Promise promise) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
      promise.reject("E_UNSUPPORTED", "手机内录识曲需要 Android 10 及以上系统");
      return;
    }

    int perm = ContextCompat.checkSelfPermission(reactContext, Manifest.permission.RECORD_AUDIO);
    if (perm != PackageManager.PERMISSION_GRANTED) {
      promise.reject("E_PERMISSION", "请先授予录音权限后再开启手机内录识曲");
      return;
    }

    if (InternalAudioCaptureService.isProjectionActive()) {
      WritableMap already = Arguments.createMap();
      already.putBoolean("granted", true);
      already.putBoolean("active", true);
      promise.resolve(already);
      return;
    }

    Activity activity = getCurrentActivity();
    if (activity == null) {
      promise.reject("E_NO_ACTIVITY", "当前界面不可用，请回到应用前台后重试");
      return;
    }

    MediaProjectionManager manager =
      (MediaProjectionManager) reactContext.getSystemService(Context.MEDIA_PROJECTION_SERVICE);
    if (manager == null) {
      promise.reject("E_UNSUPPORTED", "当前设备不支持系统音频捕获");
      return;
    }

    synchronized (projectionLock) {
      if (pendingProjectionPromise != null) {
        pendingProjectionPromise.reject("E_CANCELLED", "已发起新的内录授权请求");
      }
      pendingProjectionPromise = promise;
    }

    try {
      Intent captureIntent = manager.createScreenCaptureIntent();
      activity.startActivityForResult(captureIntent, REQUEST_MEDIA_PROJECTION);
    } catch (Exception err) {
      rejectPendingProjection("E_INTENT_FAILED", "无法调起系统内录授权窗口：" + err.getMessage(), err);
    }
  }

  @ReactMethod
  public void showFloatingOverlay(Promise promise) {
    if (!hasOverlayPermissionInternal()) {
      promise.reject("E_OVERLAY_PERMISSION", "未授予悬浮窗权限，请先允许在其他应用上层显示");
      return;
    }
    floatingOverlay.show();
    promise.resolve(true);
  }

  @ReactMethod
  public void hideFloatingOverlay(Promise promise) {
    floatingOverlay.hide();
    promise.resolve(true);
  }

  @ReactMethod
  public void updateFloatingOverlayState(String state, String title, String subtitle, Promise promise) {
    floatingOverlay.updateState(state, title, subtitle);
    promise.resolve(true);
  }

  @ReactMethod
  public void stopInternalCaptureSession(Promise promise) {
    try {
      stopInternal();
      floatingOverlay.hide();
      InternalAudioCaptureService.stopService(reactContext);
      promise.resolve(true);
    } catch (Exception err) {
      promise.reject("E_STOP_SESSION", err.getMessage(), err);
    }
  }

  @ReactMethod
  public void bringAppToFront(Promise promise) {
    try {
      Intent intent = new Intent(reactContext, MainActivity.class);
      intent.addFlags(
        Intent.FLAG_ACTIVITY_NEW_TASK
          | Intent.FLAG_ACTIVITY_SINGLE_TOP
          | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
      );
      reactContext.startActivity(intent);
      promise.resolve(true);
    } catch (Exception err) {
      promise.reject("E_BRING_FRONT", err.getMessage(), err);
    }
  }

  @ReactMethod
  public void startRecording(Promise promise) {
    try {
      int perm = ContextCompat.checkSelfPermission(reactContext, Manifest.permission.RECORD_AUDIO);
      if (perm != PackageManager.PERMISSION_GRANTED) {
        promise.reject("E_PERMISSION", "未授予麦克风录音权限，请在系统权限弹窗中允许访问麦克风");
        return;
      }

      stopInternal();

      int bufferSize = computeBufferSize();
      AudioRecord recorder = createRecorder(MediaRecorder.AudioSource.MIC, bufferSize);
      if (recorder == null) {
        recorder = createRecorder(MediaRecorder.AudioSource.VOICE_RECOGNITION, bufferSize);
      }
      if (recorder == null) {
        promise.reject("E_INIT_FAILED", "无法初始化手机麦克风，请检查是否有其他应用正在占用录音");
        return;
      }

      startRecorderLoop(recorder, "mic", promise);
    } catch (Exception err) {
      stopInternal();
      promise.reject("E_RECORD_ERROR", err.getMessage(), err);
    }
  }

  @ReactMethod
  public void startInternalRecording(Promise promise) {
    try {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
        promise.reject("E_UNSUPPORTED", "手机内录识曲需要 Android 10 及以上系统");
        return;
      }
      int perm = ContextCompat.checkSelfPermission(reactContext, Manifest.permission.RECORD_AUDIO);
      if (perm != PackageManager.PERMISSION_GRANTED) {
        promise.reject("E_PERMISSION", "未授予录音权限，无法开启内部音频捕获");
        return;
      }
      if (!InternalAudioCaptureService.isProjectionActive()) {
        promise.reject("E_NO_PROJECTION", "内录授权未激活，请重新开启悬浮内录识曲");
        return;
      }

      stopInternal();

      int bufferSize = computeBufferSize();
      AudioRecord recorder = InternalAudioCaptureService.createPlaybackAudioRecord(SAMPLE_RATE, bufferSize);
      if (recorder == null) {
        promise.reject("E_INTERNAL_INIT_FAILED", "无法初始化手机内部音频捕获，请重新授权后再试");
        return;
      }

      startRecorderLoop(recorder, "internal", promise);
    } catch (Exception err) {
      stopInternal();
      promise.reject("E_INTERNAL_RECORD_ERROR", err.getMessage(), err);
    }
  }

  private int computeBufferSize() {
    int minBufferSize = AudioRecord.getMinBufferSize(
      SAMPLE_RATE,
      AudioFormat.CHANNEL_IN_MONO,
      AudioFormat.ENCODING_PCM_16BIT
    );
    if (minBufferSize == AudioRecord.ERROR || minBufferSize == AudioRecord.ERROR_BAD_VALUE) {
      minBufferSize = SAMPLE_RATE * 2;
    }
    return Math.max(minBufferSize * 2, 4096);
  }

  private void startRecorderLoop(AudioRecord recorder, String source, Promise promise) {
    synchronized (bufferLock) {
      pcmBuffer = new ByteArrayOutputStream(SAMPLE_RATE * 2 * 6);
    }
    audioRecord = recorder;
    activeCaptureSource = source;
    isRecording = true;
    startTimeMs = System.currentTimeMillis();

    try {
      audioRecord.startRecording();
    } catch (Exception err) {
      stopInternal();
      promise.reject("E_START_FAILED", "启动音频采集失败：" + err.getMessage(), err);
      return;
    }

    final AudioRecord activeRecorder = audioRecord;
    recordingThread = new Thread(() -> {
      Process.setThreadPriority(Process.THREAD_PRIORITY_AUDIO);
      byte[] chunk = new byte[2048];
      long lastEmitMs = 0L;

      while (isRecording) {
        int bytesRead;
        try {
          bytesRead = activeRecorder.read(chunk, 0, chunk.length);
        } catch (Exception err) {
          Log.w(TAG, "AudioRecord read failed", err);
          break;
        }

        if (bytesRead <= 0) {
          continue;
        }

        int sampleCount;
        synchronized (bufferLock) {
          if (pcmBuffer == null) break;
          if (pcmBuffer.size() + bytesRead > MAX_BUFFER_BYTES) {
            byte[] existing = pcmBuffer.toByteArray();
            int keepBytes = Math.max(0, MAX_BUFFER_BYTES - bytesRead);
            int dropBytes = Math.max(0, existing.length - keepBytes);
            dropBytes = dropBytes & ~1;
            pcmBuffer.reset();
            if (existing.length > dropBytes) {
              pcmBuffer.write(existing, dropBytes, existing.length - dropBytes);
            }
          }
          pcmBuffer.write(chunk, 0, bytesRead);
          sampleCount = pcmBuffer.size() / 2;
        }

        long now = System.currentTimeMillis();
        if (now - lastEmitMs >= 65L) {
          lastEmitMs = now;
          double sumSquares = 0.0;
          int maxAbs = 0;
          int pairs = bytesRead / 2;
          for (int i = 0; i < pairs * 2; i += 2) {
            short sample = (short) ((chunk[i] & 0xff) | (chunk[i + 1] << 8));
            int abs = Math.abs((int) sample);
            if (abs > maxAbs) maxAbs = abs;
            double norm = sample / 32768.0;
            sumSquares += norm * norm;
          }
          double rms = pairs > 0 ? Math.sqrt(sumSquares / pairs) : 0.0;
          double db = rms > 1e-6 ? 20.0 * Math.log10(rms) : -60.0;
          double level = Math.max(0.0, Math.min(1.0, (db + 52.0) / 44.0));
          double peak = Math.min(1.0, maxAbs / 32768.0);
          emitLevel(level, peak, now - startTimeMs, sampleCount, source);
        }
      }
    }, "LXAudioRecognizerThread");
    recordingThread.start();

    WritableMap result = Arguments.createMap();
    result.putInt("sampleRate", SAMPLE_RATE);
    result.putBoolean("recording", true);
    result.putString("source", source);
    promise.resolve(result);
  }

  private AudioRecord createRecorder(int audioSource, int bufferSize) {
    try {
      AudioRecord recorder = new AudioRecord(
        audioSource,
        SAMPLE_RATE,
        AudioFormat.CHANNEL_IN_MONO,
        AudioFormat.ENCODING_PCM_16BIT,
        bufferSize
      );
      if (recorder.getState() == AudioRecord.STATE_INITIALIZED) {
        return recorder;
      }
      recorder.release();
    } catch (Exception err) {
      Log.w(TAG, "createRecorder failed for source=" + audioSource, err);
    }
    return null;
  }

  @ReactMethod
  public void getSnapshot(int maxDurationMs, Promise promise) {
    try {
      byte[] data;
      synchronized (bufferLock) {
        if (pcmBuffer == null || pcmBuffer.size() == 0) {
          WritableMap empty = Arguments.createMap();
          empty.putString("pcmBase64", "");
          empty.putInt("sampleRate", SAMPLE_RATE);
          empty.putInt("durationMs", 0);
          empty.putInt("sampleCount", 0);
          promise.resolve(empty);
          return;
        }
        data = pcmBuffer.toByteArray();
      }

      int maxBytes = maxDurationMs > 0
        ? (int) Math.min((long) data.length, ((long) maxDurationMs * SAMPLE_RATE * 2L) / 1000L)
        : data.length;
      maxBytes = maxBytes & ~1;

      int offset = Math.max(0, data.length - maxBytes);
      offset = offset & ~1;
      int length = (data.length - offset) & ~1;

      String base64 = Base64.encodeToString(data, offset, length, Base64.NO_WRAP);
      int sampleCount = length / 2;
      int durationMs = (int) ((sampleCount * 1000L) / SAMPLE_RATE);

      WritableMap map = Arguments.createMap();
      map.putString("pcmBase64", base64);
      map.putInt("sampleRate", SAMPLE_RATE);
      map.putInt("durationMs", durationMs);
      map.putInt("sampleCount", sampleCount);
      promise.resolve(map);
    } catch (Exception err) {
      promise.reject("E_SNAPSHOT_FAILED", err.getMessage(), err);
    }
  }

  @ReactMethod
  public void stopRecording(Promise promise) {
    try {
      int totalSamples = 0;
      synchronized (bufferLock) {
        if (pcmBuffer != null) {
          totalSamples = pcmBuffer.size() / 2;
        }
      }
      stopInternal();
      WritableMap result = Arguments.createMap();
      result.putInt("sampleRate", SAMPLE_RATE);
      result.putInt("sampleCount", totalSamples);
      result.putInt("durationMs", (int) ((totalSamples * 1000L) / SAMPLE_RATE));
      promise.resolve(result);
    } catch (Exception err) {
      promise.reject("E_STOP_FAILED", err.getMessage(), err);
    }
  }

  private boolean hasOverlayPermissionInternal() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true;
    return Settings.canDrawOverlays(reactContext);
  }

  private void resolvePendingProjection(WritableMap map) {
    Promise p;
    synchronized (projectionLock) {
      p = pendingProjectionPromise;
      pendingProjectionPromise = null;
    }
    if (p != null) {
      p.resolve(map);
    }
  }

  private void rejectPendingProjection(String code, String message, Throwable err) {
    Promise p;
    synchronized (projectionLock) {
      p = pendingProjectionPromise;
      pendingProjectionPromise = null;
    }
    if (p != null) {
      if (err != null) p.reject(code, message, err);
      else p.reject(code, message);
    }
  }

  private void emitLevel(double level, double peak, long elapsedMs, int sampleCount, String source) {
    if (!reactContext.hasActiveReactInstance()) return;
    try {
      WritableMap params = Arguments.createMap();
      params.putDouble("level", level);
      params.putDouble("peak", peak);
      params.putDouble("elapsedMs", (double) elapsedMs);
      params.putInt("sampleCount", sampleCount);
      params.putString("source", source);
      reactContext
        .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter.class)
        .emit(EVENT_LEVEL, params);
    } catch (Exception ignored) {
    }
  }

  private void emitOverlayAction(String action) {
    if (!reactContext.hasActiveReactInstance()) return;
    try {
      WritableMap params = Arguments.createMap();
      params.putString("action", action);
      reactContext
        .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter.class)
        .emit(EVENT_OVERLAY_ACTION, params);
    } catch (Exception ignored) {
    }
  }

  private void emitProjectionState(boolean active, String reason) {
    if (!reactContext.hasActiveReactInstance()) return;
    try {
      WritableMap params = Arguments.createMap();
      params.putBoolean("active", active);
      params.putString("reason", reason);
      reactContext
        .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter.class)
        .emit(EVENT_PROJECTION_STATE, params);
    } catch (Exception ignored) {
    }
  }

  private void stopInternal() {
    isRecording = false;
    AudioRecord recorder = audioRecord;
    audioRecord = null;
    if (recorder != null) {
      try {
        if (recorder.getRecordingState() == AudioRecord.RECORDSTATE_RECORDING) {
          recorder.stop();
        }
      } catch (Exception ignored) {
      }
      try {
        recorder.release();
      } catch (Exception ignored) {
      }
    }
    Thread thread = recordingThread;
    recordingThread = null;
    if (thread != null && thread != Thread.currentThread()) {
      try {
        thread.join(350);
      } catch (InterruptedException ignored) {
        Thread.currentThread().interrupt();
      }
    }
    synchronized (bufferLock) {
      pcmBuffer = null;
    }
  }

  @Override
  public void invalidate() {
    super.invalidate();
    stopInternal();
    floatingOverlay.hide();
    InternalAudioCaptureService.setSessionListener(null);
    reactContext.removeActivityEventListener(activityEventListener);
    rejectPendingProjection("E_INVALIDATED", "模块已重载", null);
  }
}
