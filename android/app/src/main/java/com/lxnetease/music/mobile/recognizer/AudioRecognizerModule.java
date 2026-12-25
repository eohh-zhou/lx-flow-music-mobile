package com.lxnetease.music.mobile.recognizer;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.media.projection.MediaProjectionConfig;
import android.media.projection.MediaProjectionManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.Process;
import android.os.SystemClock;
import android.provider.Settings;
import android.speech.RecognitionListener;
import android.speech.RecognitionService;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.util.Base64;
import android.util.Log;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.core.content.ContextCompat;

import com.facebook.react.bridge.ActivityEventListener;
import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.BaseActivityEventListener;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.WritableArray;
import com.facebook.react.bridge.WritableMap;
import com.facebook.react.modules.core.DeviceEventManagerModule;
import com.lxnetease.music.mobile.MainActivity;

import java.io.ByteArrayOutputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Android-native audio capture, real-time anti-aliased 16kHz resampler,
 * high-speed native fingerprinting/matching bridge, and fully native background
 * floating song recognizer controller.
 */
public class AudioRecognizerModule extends ReactContextBaseJavaModule {
  private static final String TAG = "AudioRecognizerModule";
  private static final String EVENT_LEVEL = "audioRecognizerLevel";
  private static final String EVENT_OVERLAY_ACTION = "audioRecognizerOverlayAction";
  private static final String EVENT_PROJECTION_STATE = "audioRecognizerProjectionState";
  private static final String EVENT_NATIVE_RESULT = "audioRecognizerNativeResult";
  private static final String EVENT_FLOATING_STATE = "audioRecognizerFloatingState";
  private static final String EVENT_SPEECH = "audioRecognizerSpeechEvent";
  private static final int REQUEST_MEDIA_PROJECTION = 49103;
  private static final int REQUEST_SPEECH_ACTIVITY = 49104;

  private static final int TARGET_SAMPLE_RATE = 16000;
  private static final int MAX_DURATION_SECONDS = 20;
  private static final int MAX_BUFFER_BYTES = TARGET_SAMPLE_RATE * 2 * MAX_DURATION_SECONDS;

  private static final int[] FLOATING_STAGE_MS = {3000, 5800, 9000, 12800};
  private static final long INTERNAL_SILENCE_FALLBACK_MS = 1800L;
  private static final double INTERNAL_SILENCE_THRESHOLD = 0.0012;

  private final ReactApplicationContext reactContext;
  private final Object bufferLock = new Object();
  private final Object projectionLock = new Object();
  private final Object floatingTaskLock = new Object();
  private final FloatingRecognizerOverlay floatingOverlay;
  private final Handler mainHandler = new Handler(Looper.getMainLooper());
  private final ExecutorService recognitionExecutor = Executors.newCachedThreadPool();
  private final ScheduledExecutorService floatingScheduler = Executors.newSingleThreadScheduledExecutor();

  private volatile boolean isRecording = false;
  private volatile String activeCaptureSource = "mic";
  private volatile int activeInputSampleRate = TARGET_SAMPLE_RATE;
  private volatile int activeInputChannels = 1;
  private AudioRecord audioRecord = null;
  private Thread recordingThread = null;
  private ByteArrayOutputStream pcmBuffer = null;
  private long startElapsedMs = 0L;
  private Promise pendingProjectionPromise = null;

  // Native background floating recognition state machine (immune to RN background timer throttling)
  private final AtomicInteger floatingSessionSeq = new AtomicInteger(0);
  private final List<ScheduledFuture<?>> floatingStageFutures = new ArrayList<>();
  private ScheduledFuture<?> floatingAutoDismissFuture = null;
  private volatile String floatingEngineMode = "dual";
  private volatile boolean floatingListening = false;
  private volatile boolean floatingFallbackAttempted = false;
  private volatile boolean floatingInStageMatching = false;
  private volatile double floatingSessionMaxPeak = 0.0;
  private volatile long floatingLastUiTickMs = 0L;
  private volatile String floatingStatusMessage = "";

  // Cached latest native recognition result so foreground UI can pick it up on resume
  private final Object lastResultLock = new Object();
  private List<NativeRecognizerClient.RecognizedItem> lastNativeTracks = null;
  private long lastNativeRecognizedAt = 0L;
  private String lastNativeCaptureSource = "internal";
  private long lastNativeElapsedMs = 0L;

  // Native Android SpeechRecognizer state for lyric/singing recognition (all SpeechRecognizer API calls stay on mainHandler)
  private final AtomicInteger speechSessionSeq = new AtomicInteger(0);
  private final Object speechActivityLock = new Object();
  private SpeechRecognizer speechRecognizer = null;
  private volatile boolean speechListening = false;
  private volatile String lastSpeechPartialText = "";
  private volatile String bestSpeechPartialText = "";
  private final List<String> lastSpeechPartialCandidates = new ArrayList<>();
  private final List<String> bestSpeechPartialCandidates = new ArrayList<>();
  private long lastSpeechRmsEmitMs = 0L;
  private Runnable speechStopTimeoutTask = null;
  private Promise pendingSpeechActivityPromise = null;

  /**
   * Stateful anti-aliased mono downsampler from any hardware AudioRecord format
   * (48kHz/44.1kHz/16kHz Stereo or Mono Int16 LE) into exact 16kHz Mono Int16.
   */
  private static final class Pcm16kResampler {
    private final int inputRate;
    private final int channels;
    private final double step;
    private double phase = 0.0;
    private short prevMono = 0;
    private boolean hasPrev = false;

    // Exact 3:1 carry-over for 48kHz -> 16kHz
    private final short[] carry48 = new short[3];
    private int carry48Count = 0;

    Pcm16kResampler(int inputRate, int channels) {
      this.inputRate = Math.max(8000, inputRate);
      this.channels = Math.max(1, channels);
      this.step = (double) this.inputRate / (double) TARGET_SAMPLE_RATE;
    }

    short[] process(byte[] rawBytes, int byteLength) {
      int frameBytes = channels * 2;
      int frameCount = byteLength / frameBytes;
      if (frameCount <= 0) return new short[0];

      // 1. Decode to mono Int16
      short[] mono = new short[frameCount];
      if (channels == 1) {
        for (int i = 0; i < frameCount; i++) {
          int off = i * 2;
          mono[i] = (short) ((rawBytes[off] & 0xff) | (rawBytes[off + 1] << 8));
        }
      } else {
        for (int i = 0; i < frameCount; i++) {
          int off = i * frameBytes;
          int sum = 0;
          for (int c = 0; c < channels; c++) {
            int cOff = off + c * 2;
            short s = (short) ((rawBytes[cOff] & 0xff) | (rawBytes[cOff + 1] << 8));
            sum += s;
          }
          mono[i] = (short) (sum / channels);
        }
      }

      // 2. Fast path: already 16kHz mono
      if (inputRate == TARGET_SAMPLE_RATE) {
        return mono;
      }

      // 3. Fast anti-aliased 3-tap box decimation for 48kHz -> 16kHz (most Android HALs)
      if (inputRate == 48000) {
        int total = carry48Count + frameCount;
        int outCount = total / 3;
        short[] out = new short[outCount];
        int outIdx = 0;
        int inIdx = 0;

        if (carry48Count > 0 && total >= 3) {
          int sum = 0;
          for (int k = 0; k < carry48Count; k++) sum += carry48[k];
          int need = 3 - carry48Count;
          for (int k = 0; k < need; k++) sum += mono[inIdx++];
          out[outIdx++] = (short) (sum / 3);
          carry48Count = 0;
        }

        while (inIdx + 2 < frameCount) {
          int sum = mono[inIdx] + mono[inIdx + 1] + mono[inIdx + 2];
          out[outIdx++] = (short) (sum / 3);
          inIdx += 3;
        }

        while (inIdx < frameCount && carry48Count < 3) {
          carry48[carry48Count++] = mono[inIdx++];
        }
        return out;
      }

      // 4. General box-averaged linear resampler (e.g. 44.1kHz -> 16kHz)
      int estimated = (int) Math.ceil((frameCount + 2) / step) + 2;
      short[] tmp = new short[Math.max(1, estimated)];
      int outCount = 0;

      while (phase < frameCount) {
        int idx0 = (int) Math.floor(phase);
        double frac = phase - idx0;

        // Lightweight 3-point anti-aliasing average around sample position
        short sPrev = idx0 > 0 ? mono[idx0 - 1] : (hasPrev ? prevMono : mono[0]);
        short sCurr = idx0 >= 0 && idx0 < frameCount ? mono[idx0] : mono[frameCount - 1];
        short sNext = idx0 + 1 < frameCount ? mono[idx0 + 1] : sCurr;
        short sNext2 = idx0 + 2 < frameCount ? mono[idx0 + 2] : sNext;

        double v0 = 0.25 * sPrev + 0.5 * sCurr + 0.25 * sNext;
        double v1 = 0.25 * sCurr + 0.5 * sNext + 0.25 * sNext2;
        int sample = (int) Math.round(v0 + (v1 - v0) * frac);
        if (sample > 32767) sample = 32767;
        else if (sample < -32768) sample = -32768;

        if (outCount < tmp.length) {
          tmp[outCount++] = (short) sample;
        }
        phase += step;
      }

      phase -= frameCount;
      prevMono = mono[frameCount - 1];
      hasPrev = true;

      if (outCount == tmp.length) return tmp;
      short[] out = new short[outCount];
      System.arraycopy(tmp, 0, out, 0, outCount);
      return out;
    }
  }

  private final ActivityEventListener activityEventListener = new BaseActivityEventListener() {
    @Override
    public void onActivityResult(Activity activity, int requestCode, int resultCode, Intent data) {
      if (requestCode == REQUEST_SPEECH_ACTIVITY) {
        WritableMap map = Arguments.createMap();
        WritableArray candidatesArr = Arguments.createArray();
        String bestText = "";
        if (resultCode == Activity.RESULT_OK && data != null) {
          ArrayList<String> matches = data.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS);
          if (matches != null) {
            for (String item : matches) {
              if (item == null) continue;
              String trimmed = item.trim();
              if (trimmed.isEmpty()) continue;
              if (bestText.isEmpty()) bestText = trimmed;
              candidatesArr.pushString(trimmed);
            }
          }
          map.putBoolean("cancelled", false);
          map.putString("text", bestText);
          map.putArray("candidates", candidatesArr);
        } else {
          map.putBoolean("cancelled", true);
          map.putString("text", "");
          map.putArray("candidates", candidatesArr);
        }
        resolvePendingSpeechActivity(map);
        return;
      }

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
        res.putBoolean("active", InternalAudioCaptureService.isProjectionActive());
        res.putBoolean("serviceActive", InternalAudioCaptureService.isServiceActive());
        res.putBoolean("micOnly", InternalAudioCaptureService.isMicOnlyMode());
        resolvePendingProjection(res);
        if (InternalAudioCaptureService.isProjectionActive()) {
          emitProjectionState(true, "ready");
        }
        emitFloatingStateEvent();
      }

      @Override
      public void onProjectionError(String message) {
        rejectPendingProjection("E_PROJECTION_FAILED", message != null ? message : "内录初始化失败", null);
        emitProjectionState(false, "error");
        emitFloatingStateEvent();
      }

      @Override
      public void onProjectionStopped(String reason) {
        cancelNativeFloatingSession(false);
        if ("internal".equals(activeCaptureSource) && isRecording) {
          stopInternal();
        }
        floatingOverlay.hide();
        floatingStatusMessage = "projection_revoked".equals(reason) ? "系统已停止内录授权" : "";
        emitProjectionState(false, reason != null ? reason : "stopped");
        emitFloatingStateEvent();
      }
    };

  public AudioRecognizerModule(ReactApplicationContext context) {
    super(context);
    this.reactContext = context;
    this.floatingOverlay = new FloatingRecognizerOverlay(context, this::handleOverlayActionNative);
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
      map.putBoolean("isServiceActive", InternalAudioCaptureService.isServiceActive());
      map.putBoolean("isMicOnlyMode", InternalAudioCaptureService.isMicOnlyMode());
      map.putBoolean("isOverlayVisible", floatingOverlay.isVisible());
      map.putBoolean("isFloatingListening", floatingListening);
      map.putBoolean("nativeEngineSupported", true);
      map.putString("activeCaptureSource", activeCaptureSource);
      map.putString("statusMessage", floatingStatusMessage);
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
      // Android 14+ (API 34+): default to entire display so switching to TikTok/Bilibili
      // never cuts off MediaProjection with "single app" capture mode.
      Intent captureIntent;
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
        captureIntent = manager.createScreenCaptureIntent(
          MediaProjectionConfig.createConfigForDefaultDisplay()
        );
      } else {
        captureIntent = manager.createScreenCaptureIntent();
      }
      activity.startActivityForResult(captureIntent, REQUEST_MEDIA_PROJECTION);
    } catch (Exception err) {
      rejectPendingProjection("E_INTENT_FAILED", "无法调起系统内录授权窗口：" + err.getMessage(), err);
    }
  }

  /**
   * Start floating recognizer in mic-only foreground service mode (no screen-capture dialog needed).
   * Useful for Android < 10 devices or users who only want external-speaker floating recognition.
   */
  @ReactMethod
  public void startMicOnlyFloatingSession(Promise promise) {
    int perm = ContextCompat.checkSelfPermission(reactContext, Manifest.permission.RECORD_AUDIO);
    if (perm != PackageManager.PERMISSION_GRANTED) {
      promise.reject("E_PERMISSION", "未授予麦克风录音权限，无法开启外放悬浮识曲");
      return;
    }
    if (!hasOverlayPermissionInternal()) {
      promise.reject("E_OVERLAY_PERMISSION", "未授予悬浮窗权限，请先允许在其他应用上层显示");
      return;
    }

    synchronized (projectionLock) {
      if (pendingProjectionPromise != null) {
        pendingProjectionPromise.reject("E_CANCELLED", "已切换新的悬浮识曲会话");
      }
      pendingProjectionPromise = promise;
    }

    try {
      Intent serviceIntent = new Intent(reactContext, InternalAudioCaptureService.class);
      serviceIntent.setAction(InternalAudioCaptureService.ACTION_START_MIC_ONLY);
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        reactContext.startForegroundService(serviceIntent);
      } else {
        reactContext.startService(serviceIntent);
      }
    } catch (Exception err) {
      rejectPendingProjection("E_SERVICE_START", "启动外放悬浮前台服务失败：" + err.getMessage(), err);
    }
  }

  @ReactMethod
  public void setFloatingEngineMode(String mode) {
    if ("netease".equals(mode) || "shazam".equals(mode) || "dual".equals(mode)) {
      this.floatingEngineMode = mode;
    }
  }

  @ReactMethod
  public void showFloatingOverlay(Promise promise) {
    if (!hasOverlayPermissionInternal()) {
      promise.reject("E_OVERLAY_PERMISSION", "未授予悬浮窗权限，请先允许在其他应用上层显示");
      return;
    }
    floatingOverlay.show(() -> {
      emitFloatingStateEvent();
      promise.resolve(floatingOverlay.isVisible());
    });
  }

  @ReactMethod
  public void hideFloatingOverlay(Promise promise) {
    cancelNativeFloatingSession(false);
    floatingOverlay.hide();
    emitFloatingStateEvent();
    promise.resolve(true);
  }

  @ReactMethod
  public void updateFloatingOverlayState(String state, String title, String subtitle, Promise promise) {
    floatingOverlay.updateState(state, title, subtitle);
    promise.resolve(true);
  }

  @ReactMethod
  public void startNativeFloatingRecognition(Promise promise) {
    try {
      beginNativeFloatingSession();
      promise.resolve(true);
    } catch (Exception err) {
      promise.reject("E_FLOATING_START", err.getMessage(), err);
    }
  }

  @ReactMethod
  public void stopNativeFloatingRecognition(Promise promise) {
    try {
      cancelNativeFloatingSession(true);
      promise.resolve(true);
    } catch (Exception err) {
      promise.reject("E_FLOATING_STOP", err.getMessage(), err);
    }
  }

  @ReactMethod
  public void getLastNativeResult(Promise promise) {
    try {
      WritableMap map = buildLastNativeResultMap();
      promise.resolve(map);
    } catch (Exception err) {
      promise.reject("E_LAST_RESULT", err.getMessage(), err);
    }
  }

  @ReactMethod
  public void stopInternalCaptureSession(Promise promise) {
    try {
      cancelNativeFloatingSession(false);
      stopInternal();
      floatingOverlay.hide();
      InternalAudioCaptureService.stopService(reactContext);
      floatingStatusMessage = "";
      emitFloatingStateEvent();
      promise.resolve(true);
    } catch (Exception err) {
      promise.reject("E_STOP_SESSION", err.getMessage(), err);
    }
  }

  @ReactMethod
  public void bringAppToFront(Promise promise) {
    try {
      bringAppToFrontInternal();
      promise.resolve(true);
    } catch (Exception err) {
      promise.reject("E_BRING_FRONT", err.getMessage(), err);
    }
  }

  private void bringAppToFrontInternal() {
    Intent intent = new Intent(reactContext, MainActivity.class);
    intent.addFlags(
      Intent.FLAG_ACTIVITY_NEW_TASK
        | Intent.FLAG_ACTIVITY_SINGLE_TOP
        | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
    );
    reactContext.startActivity(intent);
  }

  @ReactMethod
  public void startRecording(Promise promise) {
    try {
      int perm = ContextCompat.checkSelfPermission(reactContext, Manifest.permission.RECORD_AUDIO);
      if (perm != PackageManager.PERMISSION_GRANTED) {
        promise.reject("E_PERMISSION", "未授予麦克风录音权限，请在系统权限弹窗中允许访问麦克风");
        return;
      }

      cancelSpeechRecognitionInternal();
      cancelNativeFloatingSession(false);
      stopInternal();

      InternalAudioCaptureService.CaptureTrack track = createMicCaptureTrack();
      if (track == null) {
        promise.reject("E_INIT_FAILED", "无法初始化手机麦克风，请检查是否有其他应用正在占用录音");
        return;
      }

      startRecorderLoop(track.recorder, track.sampleRate, track.channelCount, "mic", false);

      WritableMap result = Arguments.createMap();
      result.putInt("sampleRate", TARGET_SAMPLE_RATE);
      result.putInt("hardwareSampleRate", track.sampleRate);
      result.putInt("channels", track.channelCount);
      result.putBoolean("recording", true);
      result.putString("source", "mic");
      promise.resolve(result);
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

      cancelSpeechRecognitionInternal();
      stopInternal();

      InternalAudioCaptureService.CaptureTrack track =
        InternalAudioCaptureService.createPlaybackCaptureTrack();
      if (track == null) {
        promise.reject("E_INTERNAL_INIT_FAILED", "无法初始化手机内部音频捕获，请重新授权后再试");
        return;
      }

      startRecorderLoop(track.recorder, track.sampleRate, track.channelCount, "internal", false);

      WritableMap result = Arguments.createMap();
      result.putInt("sampleRate", TARGET_SAMPLE_RATE);
      result.putInt("hardwareSampleRate", track.sampleRate);
      result.putInt("channels", track.channelCount);
      result.putBoolean("recording", true);
      result.putString("source", "internal");
      promise.resolve(result);
    } catch (Exception err) {
      stopInternal();
      promise.reject("E_INTERNAL_RECORD_ERROR", err.getMessage(), err);
    }
  }

  /**
   * High-speed native recognition on the current buffered 16kHz PCM audio.
   * Executes DSP fingerprinting + concurrent NetEase/Shazam HTTPS off the JS thread (~20ms DSP).
   */
  @ReactMethod
  public void recognizeCurrentBuffer(String mode, int maxDurationMs, Promise promise) {
    final String safeMode = ("netease".equals(mode) || "shazam".equals(mode)) ? mode : "dual";
    final int safeMaxMs = maxDurationMs > 0 ? maxDurationMs : 15000;
    final String sourceSnapshot = activeCaptureSource;
    final short[] samples = copyBufferedSamples16k(safeMaxMs);
    final int sampleDurationMs = (int) ((samples.length * 1000L) / TARGET_SAMPLE_RATE);

    if (samples.length < TARGET_SAMPLE_RATE * 2) {
      WritableMap shortRes = Arguments.createMap();
      shortRes.putArray("tracks", Arguments.createArray());
      shortRes.putBoolean("allErrored", false);
      shortRes.putString("errorSummary", "");
      shortRes.putInt("neteasePeaks", 0);
      shortRes.putInt("shazamPeaks", 0);
      shortRes.putDouble("elapsedMs", 0);
      shortRes.putInt("sampleDurationMs", sampleDurationMs);
      shortRes.putString("captureSource", sourceSnapshot);
      shortRes.putBoolean("tooShort", true);
      promise.resolve(shortRes);
      return;
    }

    recognitionExecutor.execute(() -> {
      try {
        NativeRecognizerClient.RecognitionOutcome outcome =
          NativeRecognizerClient.recognize(samples, safeMode);
        WritableMap res = Arguments.createMap();
        res.putArray("tracks", tracksToWritableArray(outcome.tracks));
        res.putBoolean("allErrored", outcome.allErrored);
        res.putString("errorSummary", outcome.errorSummary != null ? outcome.errorSummary : "");
        res.putInt("neteasePeaks", outcome.neteasePeaks);
        res.putInt("shazamPeaks", outcome.shazamPeaks);
        res.putDouble("elapsedMs", (double) outcome.elapsedMs);
        res.putInt("sampleDurationMs", sampleDurationMs);
        res.putString("captureSource", sourceSnapshot);
        res.putBoolean("tooShort", false);
        promise.resolve(res);
      } catch (Exception err) {
        promise.reject("E_NATIVE_RECOGNIZE", err.getMessage(), err);
      }
    });
  }

  /**
   * Handle floating overlay button taps directly in Java so background recognition works
   * reliably even when React Native JS timers are suspended by Android power management.
   */
  private void handleOverlayActionNative(String action) {
    if ("start".equals(action)) {
      beginNativeFloatingSession();
    } else if ("stop".equals(action)) {
      cancelNativeFloatingSession(true);
    } else if ("dismissPill".equals(action)) {
      cancelFloatingAutoDismiss();
      floatingOverlay.updateState("idle", "", "");
    } else if ("close".equals(action)) {
      cancelNativeFloatingSession(false);
      stopInternal();
      floatingOverlay.hide();
      InternalAudioCaptureService.stopService(reactContext);
      floatingStatusMessage = "";
      emitFloatingStateEvent();
    } else if ("openResult".equals(action)) {
      cancelFloatingAutoDismiss();
      floatingOverlay.updateState("idle", "", "");
      try {
        bringAppToFrontInternal();
      } catch (Exception err) {
        Log.w(TAG, "bringAppToFrontInternal failed", err);
      }
    }
    emitOverlayAction(action);
  }

  private void beginNativeFloatingSession() {
    cancelSpeechRecognitionInternal();
    cancelNativeFloatingSession(false);
    final int seq = floatingSessionSeq.incrementAndGet();

    boolean preferInternal = InternalAudioCaptureService.isProjectionActive();
    InternalAudioCaptureService.CaptureTrack track = null;
    String chosenSource = "internal";

    if (preferInternal) {
      track = InternalAudioCaptureService.createPlaybackCaptureTrack();
      if (track == null) {
        Log.w(TAG, "PlaybackCapture init returned null, falling back to mic");
      }
    }

    if (track == null) {
      int perm = ContextCompat.checkSelfPermission(reactContext, Manifest.permission.RECORD_AUDIO);
      if (perm == PackageManager.PERMISSION_GRANTED) {
        track = createMicCaptureTrack();
        chosenSource = "mic";
      }
    }

    if (track == null) {
      floatingListening = false;
      floatingStatusMessage = preferInternal
        ? "内录启动失败，请返回应用重新授权"
        : "未获取到录音权限，请返回应用授予权限";
      floatingOverlay.updateState("message", "无法启动悬浮识曲", floatingStatusMessage);
      scheduleFloatingAutoDismiss(seq, 4500L);
      emitFloatingStateEvent();
      return;
    }

    floatingListening = true;
    floatingFallbackAttempted = !"internal".equals(chosenSource);
    floatingInStageMatching = false;
    floatingSessionMaxPeak = 0.0;
    floatingLastUiTickMs = 0L;
    floatingStatusMessage = "internal".equals(chosenSource)
      ? "正在内录识曲…"
      : "正在外放识曲…";

    try {
      startRecorderLoop(track.recorder, track.sampleRate, track.channelCount, chosenSource, true);
    } catch (Exception err) {
      Log.e(TAG, "Failed to start native floating recorder", err);
      floatingListening = false;
      floatingStatusMessage = "启动音频采集失败：" + err.getMessage();
      floatingOverlay.updateState("message", "采集启动失败", "点此重试或返回应用重新开启");
      scheduleFloatingAutoDismiss(seq, 4500L);
      emitFloatingStateEvent();
      return;
    }

    if ("internal".equals(chosenSource)) {
      floatingOverlay.updateState("listening", "正在内录识曲…", "监听手机内部播放音频中");
    } else {
      floatingOverlay.updateState("listening", "正在外放识曲…", "通过麦克风监听环境音乐中");
    }
    emitFloatingStateEvent();
    scheduleFloatingStages(seq);
  }

  private void scheduleFloatingStages(final int seq) {
    cancelFloatingStageFutures();
    synchronized (floatingTaskLock) {
      for (int i = 0; i < FLOATING_STAGE_MS.length; i++) {
        final int stageIdx = i;
        final boolean isFinal = (i == FLOATING_STAGE_MS.length - 1);
        ScheduledFuture<?> future = floatingScheduler.schedule(
          () -> runNativeFloatingStage(seq, stageIdx, isFinal),
          FLOATING_STAGE_MS[i],
          TimeUnit.MILLISECONDS
        );
        floatingStageFutures.add(future);
      }
    }
  }

  private void runNativeFloatingStage(final int seq, final int stageIdx, final boolean isFinal) {
    if (floatingSessionSeq.get() != seq || !floatingListening || !isRecording) return;

    final String mode = floatingEngineMode;
    final String sourceLabel = "internal".equals(activeCaptureSource) ? "内录" : "外放";
    final String engineLabel = "netease".equals(mode)
      ? "网易云引擎"
      : ("shazam".equals(mode) ? "Shazam 引擎" : "网易云 + Shazam 双引擎");

    floatingInStageMatching = true;
    floatingOverlay.updateState(
      "listening",
      isFinal ? "深度匹配曲库中…" : ("正在识别 (" + (stageIdx + 1) + "/" + FLOATING_STAGE_MS.length + ")…"),
      engineLabel + " · " + sourceLabel
    );

    final short[] samples = copyBufferedSamples16k(15000);
    if (samples.length < TARGET_SAMPLE_RATE * 2) {
      if (isFinal && floatingSessionSeq.get() == seq) {
        finishFloatingNoMatch(seq, false, "采集音频过短，点此重试");
      } else {
        floatingInStageMatching = false;
      }
      return;
    }

    recognitionExecutor.execute(() -> {
      if (floatingSessionSeq.get() != seq || !floatingListening) return;

      NativeRecognizerClient.RecognitionOutcome outcome =
        NativeRecognizerClient.recognize(samples, mode);

      if (floatingSessionSeq.get() != seq || !floatingListening) return;

      if (outcome.tracks != null && !outcome.tracks.isEmpty()) {
        NativeRecognizerClient.RecognizedItem top = outcome.tracks.get(0);
        String finalSource = activeCaptureSource;
        cancelFloatingStageFutures();
        floatingListening = false;
        floatingInStageMatching = false;
        stopInternal();

        long now = System.currentTimeMillis();
        synchronized (lastResultLock) {
          lastNativeTracks = new ArrayList<>(outcome.tracks);
          lastNativeRecognizedAt = now;
          lastNativeCaptureSource = finalSource;
          lastNativeElapsedMs = outcome.elapsedMs;
        }

        floatingStatusMessage = "已识别：" + top.title + " - " + top.artist;
        floatingOverlay.updateState("result", top.title, top.artist + " · 点此打开播放");
        emitNativeResultEvent(outcome.tracks, now, finalSource, outcome.elapsedMs);
        emitFloatingStateEvent();
        return;
      }

      if (isFinal) {
        finishFloatingNoMatch(seq, outcome.allErrored, outcome.errorSummary);
      } else {
        floatingInStageMatching = false;
      }
    });
  }

  private void finishFloatingNoMatch(int seq, boolean allErrored, String errorSummary) {
    if (floatingSessionSeq.get() != seq) return;
    cancelFloatingStageFutures();
    floatingListening = false;
    floatingInStageMatching = false;
    String src = activeCaptureSource;
    double peak = floatingSessionMaxPeak;
    stopInternal();

    if (allErrored) {
      floatingStatusMessage = "识曲网络异常：" + (errorSummary != null ? errorSummary : "请检查网络");
      floatingOverlay.updateState("message", "识曲连接异常", "请检查网络后点此重试");
    } else if (peak < INTERNAL_SILENCE_THRESHOLD) {
      if ("internal".equals(src)) {
        floatingStatusMessage = "未检测到内录声音（请确认媒体未静音）";
        floatingOverlay.updateState("message", "未检测到声音", "请确认视频未静音后点此重试");
      } else {
        floatingStatusMessage = "未检测到声音（请调大手机外放音量后重试）";
        floatingOverlay.updateState("message", "未检测到声音", "该应用限制内录，请开外放后点此重试");
      }
    } else {
      floatingStatusMessage = "未能识别出这首歌，等副歌再试一次";
      floatingOverlay.updateState("message", "未能识别出这首歌", "等副歌段落再点悬浮球试一次");
    }
    emitFloatingStateEvent();
    scheduleFloatingAutoDismiss(seq, 5000L);
  }

  /**
   * Triggered automatically during floating internal capture if the foreground app blocks
   * AudioPlaybackCapture (producing pure digital zeros for 1.8s): seamlessly switches the
   * active session to microphone capture without requiring user intervention.
   */
  private void triggerFloatingMicFallback(final int seq) {
    if (floatingSessionSeq.get() != seq || !floatingListening) return;
    int perm = ContextCompat.checkSelfPermission(reactContext, Manifest.permission.RECORD_AUDIO);
    if (perm != PackageManager.PERMISSION_GRANTED) return;

    recognitionExecutor.execute(() -> {
      if (floatingSessionSeq.get() != seq || !floatingListening) return;
      Log.i(TAG, "Internal capture silent for " + INTERNAL_SILENCE_FALLBACK_MS + "ms; hot-switching to mic");

      cancelFloatingStageFutures();
      stopInternal();

      if (floatingSessionSeq.get() != seq || !floatingListening) return;

      InternalAudioCaptureService.CaptureTrack micTrack = createMicCaptureTrack();
      if (micTrack == null) {
        finishFloatingNoMatch(seq, false, "");
        return;
      }

      floatingSessionMaxPeak = 0.0;
      floatingInStageMatching = false;
      floatingLastUiTickMs = 0L;
      floatingStatusMessage = "该应用限制内录，已自动切外放识曲…";
      floatingOverlay.updateState("listening", "已切外放识曲…", "该应用限制内录，正通过麦克风收音");
      emitFloatingStateEvent();

      try {
        startRecorderLoop(micTrack.recorder, micTrack.sampleRate, micTrack.channelCount, "mic", true);
        scheduleFloatingStages(seq);
      } catch (Exception err) {
        Log.w(TAG, "Hot-switch to mic failed", err);
        finishFloatingNoMatch(seq, false, "");
      }
    });
  }

  private void cancelNativeFloatingSession(boolean collapseToOrb) {
    floatingSessionSeq.incrementAndGet();
    cancelFloatingStageFutures();
    cancelFloatingAutoDismiss();
    boolean wasListening = floatingListening;
    floatingListening = false;
    floatingInStageMatching = false;
    if (wasListening) {
      stopInternal();
      emitFloatingStateEvent();
    }
    if (collapseToOrb && floatingOverlay.isVisible()) {
      floatingOverlay.updateState("idle", "", "");
    }
  }

  private void cancelFloatingStageFutures() {
    synchronized (floatingTaskLock) {
      for (ScheduledFuture<?> f : floatingStageFutures) {
        if (f != null) f.cancel(false);
      }
      floatingStageFutures.clear();
    }
  }

  private void cancelFloatingAutoDismiss() {
    synchronized (floatingTaskLock) {
      if (floatingAutoDismissFuture != null) {
        floatingAutoDismissFuture.cancel(false);
        floatingAutoDismissFuture = null;
      }
    }
  }

  private void scheduleFloatingAutoDismiss(final int seq, long delayMs) {
    cancelFloatingAutoDismiss();
    synchronized (floatingTaskLock) {
      floatingAutoDismissFuture = floatingScheduler.schedule(() -> {
        if (floatingSessionSeq.get() != seq || floatingListening) return;
        if (floatingOverlay.isVisible()) {
          floatingOverlay.updateState("idle", "", "");
        }
      }, delayMs, TimeUnit.MILLISECONDS);
    }
  }

  /**
   * Probe highest-fidelity music microphone source & native sample rate.
   * Prefers UNPROCESSED (when hardware-supported) or VOICE_RECOGNITION so OEM voice
   * noise-suppression / AGC does not strip music accompaniment before fingerprinting.
   */
  @Nullable
  private InternalAudioCaptureService.CaptureTrack createMicCaptureTrack() {
    boolean supportsUnprocessed = false;
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
      try {
        AudioManager am = (AudioManager) reactContext.getSystemService(Context.AUDIO_SERVICE);
        if (am != null) {
          supportsUnprocessed = "true".equals(
            am.getProperty(AudioManager.PROPERTY_SUPPORT_AUDIO_SOURCE_UNPROCESSED)
          );
        }
      } catch (Exception ignored) {
      }
    }

    int[] sources;
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
      sources = supportsUnprocessed
        ? new int[]{
            MediaRecorder.AudioSource.UNPROCESSED,
            MediaRecorder.AudioSource.VOICE_RECOGNITION,
            MediaRecorder.AudioSource.CAMCORDER,
            MediaRecorder.AudioSource.MIC,
          }
        : new int[]{
            MediaRecorder.AudioSource.VOICE_RECOGNITION,
            MediaRecorder.AudioSource.CAMCORDER,
            MediaRecorder.AudioSource.MIC,
            MediaRecorder.AudioSource.UNPROCESSED,
          };
    } else {
      sources = new int[]{
        MediaRecorder.AudioSource.VOICE_RECOGNITION,
        MediaRecorder.AudioSource.CAMCORDER,
        MediaRecorder.AudioSource.MIC,
      };
    }

    int[] rates = new int[]{48000, 44100, 16000};

    for (int src : sources) {
      for (int rate : rates) {
        try {
          int minBuf = AudioRecord.getMinBufferSize(
            rate,
            AudioFormat.CHANNEL_IN_MONO,
            AudioFormat.ENCODING_PCM_16BIT
          );
          if (minBuf <= 0) {
            minBuf = rate * 2 / 5;
          }
          int bufSize = Math.max(minBuf * 2, rate * 2 / 5);
          AudioRecord recorder = new AudioRecord(
            src,
            rate,
            AudioFormat.CHANNEL_IN_MONO,
            AudioFormat.ENCODING_PCM_16BIT,
            bufSize
          );
          if (recorder.getState() == AudioRecord.STATE_INITIALIZED) {
            Log.i(TAG, "Mic AudioRecord initialized src=" + src + " rate=" + rate + "Hz buf=" + bufSize);
            return new InternalAudioCaptureService.CaptureTrack(recorder, rate, 1);
          }
          recorder.release();
        } catch (Exception err) {
          Log.w(TAG, "Mic probe failed src=" + src + " rate=" + rate + ": " + err.getMessage());
        }
      }
    }
    return null;
  }

  private void startRecorderLoop(
    final AudioRecord recorder,
    final int inputRate,
    final int inputChannels,
    final String source,
    final boolean isFloatingSession
  ) {
    synchronized (bufferLock) {
      pcmBuffer = new ByteArrayOutputStream(TARGET_SAMPLE_RATE * 2 * 6);
    }
    audioRecord = recorder;
    activeCaptureSource = source;
    activeInputSampleRate = inputRate;
    activeInputChannels = inputChannels;
    isRecording = true;
    startElapsedMs = SystemClock.elapsedRealtime();

    try {
      audioRecord.startRecording();
    } catch (Exception err) {
      stopInternal();
      throw new RuntimeException("启动音频采集失败：" + err.getMessage(), err);
    }

    final AudioRecord activeRecorder = audioRecord;
    final int expectedFloatingSeq = floatingSessionSeq.get();
    final Pcm16kResampler resampler = new Pcm16kResampler(inputRate, inputChannels);
    final int chunkBytes = Math.max(2048, ((inputRate * inputChannels * 2) / 20) & ~3);

    recordingThread = new Thread(() -> {
      Process.setThreadPriority(Process.THREAD_PRIORITY_AUDIO);
      byte[] rawChunk = new byte[chunkBytes];
      byte[] outBytes = new byte[4096];
      long lastEmitElapsed = 0L;

      while (isRecording) {
        int bytesRead;
        try {
          bytesRead = activeRecorder.read(rawChunk, 0, rawChunk.length);
        } catch (Exception err) {
          Log.w(TAG, "AudioRecord read failed", err);
          break;
        }

        if (bytesRead <= 0) {
          continue;
        }

        short[] pcm16k = resampler.process(rawChunk, bytesRead);
        if (pcm16k.length == 0) continue;

        int outLen = pcm16k.length * 2;
        if (outBytes.length < outLen) {
          outBytes = new byte[outLen];
        }

        double sumSquares = 0.0;
        int maxAbs = 0;
        for (int i = 0; i < pcm16k.length; i++) {
          short s = pcm16k[i];
          outBytes[i * 2] = (byte) (s & 0xff);
          outBytes[i * 2 + 1] = (byte) ((s >>> 8) & 0xff);
          int abs = Math.abs((int) s);
          if (abs > maxAbs) maxAbs = abs;
          double norm = s / 32768.0;
          sumSquares += norm * norm;
        }

        int sampleCount;
        synchronized (bufferLock) {
          if (pcmBuffer == null) break;
          if (pcmBuffer.size() + outLen > MAX_BUFFER_BYTES) {
            byte[] existing = pcmBuffer.toByteArray();
            int keepBytes = Math.max(0, MAX_BUFFER_BYTES - outLen);
            int dropBytes = Math.max(0, existing.length - keepBytes);
            dropBytes = dropBytes & ~1;
            pcmBuffer.reset();
            if (existing.length > dropBytes) {
              pcmBuffer.write(existing, dropBytes, existing.length - dropBytes);
            }
          }
          pcmBuffer.write(outBytes, 0, outLen);
          sampleCount = pcmBuffer.size() / 2;
        }

        double rms = Math.sqrt(sumSquares / pcm16k.length);
        double db = rms > 1e-6 ? 20.0 * Math.log10(rms) : -60.0;
        double level = Math.max(0.0, Math.min(1.0, (db + 52.0) / 44.0));
        double peak = Math.min(1.0, maxAbs / 32768.0);
        long nowElapsed = SystemClock.elapsedRealtime();
        long elapsedMs = nowElapsed - startElapsedMs;

        if (isFloatingSession && floatingSessionSeq.get() == expectedFloatingSeq && floatingListening) {
          if (peak > floatingSessionMaxPeak) {
            floatingSessionMaxPeak = peak;
          }

          // Hot-switch to mic if target app blocks AudioPlaybackCapture (pure silence for 1.8s)
          if (
            "internal".equals(source)
              && !floatingFallbackAttempted
              && elapsedMs >= INTERNAL_SILENCE_FALLBACK_MS
              && floatingSessionMaxPeak < INTERNAL_SILENCE_THRESHOLD
          ) {
            floatingFallbackAttempted = true;
            triggerFloatingMicFallback(expectedFloatingSeq);
            break;
          }

          if (!floatingInStageMatching && (nowElapsed - floatingLastUiTickMs >= 800L)) {
            floatingLastUiTickMs = nowElapsed;
            int sec = Math.max(1, (int) Math.round(elapsedMs / 1000.0));
            if ("internal".equals(source)) {
              floatingOverlay.updateState("listening", "内录识曲中 " + sec + "s", "正在捕获手机内部播放音频…");
            } else {
              String sub = (elapsedMs > 2500L && floatingSessionMaxPeak < 0.015)
                ? "声音偏小，请稍微调大手机外放音量"
                : "正在通过麦克风采集旋律…";
              floatingOverlay.updateState("listening", "外放识曲中 " + sec + "s", sub);
            }
          }
        }

        if (nowElapsed - lastEmitElapsed >= 65L) {
          lastEmitElapsed = nowElapsed;
          emitLevel(level, peak, elapsedMs, sampleCount, source);
        }
      }
    }, "LXAudioRecognizerThread");
    recordingThread.start();
  }

  private short[] copyBufferedSamples16k(int maxDurationMs) {
    byte[] data;
    synchronized (bufferLock) {
      if (pcmBuffer == null || pcmBuffer.size() == 0) {
        return new short[0];
      }
      data = pcmBuffer.toByteArray();
    }

    int maxBytes = maxDurationMs > 0
      ? (int) Math.min((long) data.length, ((long) maxDurationMs * TARGET_SAMPLE_RATE * 2L) / 1000L)
      : data.length;
    maxBytes = maxBytes & ~1;

    int offset = Math.max(0, data.length - maxBytes);
    offset = offset & ~1;
    int length = (data.length - offset) & ~1;
    return NativeFingerprintEngine.bytesToShortsLE(data, offset, length);
  }

  @ReactMethod
  public void getSnapshot(int maxDurationMs, Promise promise) {
    try {
      byte[] data;
      synchronized (bufferLock) {
        if (pcmBuffer == null || pcmBuffer.size() == 0) {
          WritableMap empty = Arguments.createMap();
          empty.putString("pcmBase64", "");
          empty.putInt("sampleRate", TARGET_SAMPLE_RATE);
          empty.putInt("durationMs", 0);
          empty.putInt("sampleCount", 0);
          promise.resolve(empty);
          return;
        }
        data = pcmBuffer.toByteArray();
      }

      int maxBytes = maxDurationMs > 0
        ? (int) Math.min((long) data.length, ((long) maxDurationMs * TARGET_SAMPLE_RATE * 2L) / 1000L)
        : data.length;
      maxBytes = maxBytes & ~1;

      int offset = Math.max(0, data.length - maxBytes);
      offset = offset & ~1;
      int length = (data.length - offset) & ~1;

      String base64 = Base64.encodeToString(data, offset, length, Base64.NO_WRAP);
      int sampleCount = length / 2;
      int durationMs = (int) ((sampleCount * 1000L) / TARGET_SAMPLE_RATE);

      WritableMap map = Arguments.createMap();
      map.putString("pcmBase64", base64);
      map.putInt("sampleRate", TARGET_SAMPLE_RATE);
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
      result.putInt("sampleRate", TARGET_SAMPLE_RATE);
      result.putInt("sampleCount", totalSamples);
      result.putInt("durationMs", (int) ((totalSamples * 1000L) / TARGET_SAMPLE_RATE));
      promise.resolve(result);
    } catch (Exception err) {
      promise.reject("E_STOP_FAILED", err.getMessage(), err);
    }
  }

  private WritableArray tracksToWritableArray(@Nullable List<NativeRecognizerClient.RecognizedItem> tracks) {
    WritableArray arr = Arguments.createArray();
    if (tracks == null) return arr;
    for (NativeRecognizerClient.RecognizedItem item : tracks) {
      WritableMap m = Arguments.createMap();
      m.putString("id", item.id != null ? item.id : "");
      m.putString("title", item.title != null ? item.title : "");
      m.putString("artist", item.artist != null ? item.artist : "未知歌手");
      m.putString("album", item.album != null ? item.album : "");
      m.putString("cover", item.cover != null ? item.cover : "");
      if (item.durationMs > 0) m.putDouble("durationMs", (double) item.durationMs);
      if (item.offsetSeconds >= 0) m.putInt("offsetSeconds", item.offsetSeconds);
      if (item.releaseYear != null && !item.releaseYear.isEmpty()) m.putString("releaseYear", item.releaseYear);
      if (item.lyricSnippet != null && !item.lyricSnippet.isEmpty()) m.putString("lyricSnippet", item.lyricSnippet);
      m.putString("engine", item.engine != null ? item.engine : "netease");
      m.putDouble("score", item.score);
      if (item.wySongId != null && !item.wySongId.isEmpty()) m.putString("wySongId", item.wySongId);
      if (item.shazamKey != null && !item.shazamKey.isEmpty()) m.putString("shazamKey", item.shazamKey);
      m.putDouble("recognizedAt", (double) item.recognizedAt);
      arr.pushMap(m);
    }
    return arr;
  }

  private WritableMap buildLastNativeResultMap() {
    WritableMap map = Arguments.createMap();
    synchronized (lastResultLock) {
      map.putArray("tracks", tracksToWritableArray(lastNativeTracks));
      map.putDouble("recognizedAt", (double) lastNativeRecognizedAt);
      map.putString("captureSource", lastNativeCaptureSource != null ? lastNativeCaptureSource : "internal");
      map.putDouble("elapsedMs", (double) lastNativeElapsedMs);
    }
    return map;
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

  private void emitNativeResultEvent(
    List<NativeRecognizerClient.RecognizedItem> tracks,
    long recognizedAt,
    String captureSource,
    long elapsedMs
  ) {
    if (!reactContext.hasActiveReactInstance()) return;
    try {
      WritableMap params = Arguments.createMap();
      params.putArray("tracks", tracksToWritableArray(tracks));
      params.putDouble("recognizedAt", (double) recognizedAt);
      params.putString("captureSource", captureSource != null ? captureSource : "internal");
      params.putDouble("elapsedMs", (double) elapsedMs);
      reactContext
        .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter.class)
        .emit(EVENT_NATIVE_RESULT, params);
    } catch (Exception ignored) {
    }
  }

  private void emitFloatingStateEvent() {
    if (!reactContext.hasActiveReactInstance()) return;
    try {
      WritableMap params = Arguments.createMap();
      params.putBoolean("isListening", floatingListening);
      params.putString("captureSource", activeCaptureSource);
      params.putString("statusMessage", floatingStatusMessage != null ? floatingStatusMessage : "");
      params.putBoolean("overlayVisible", floatingOverlay.isVisible());
      params.putBoolean("projectionActive", InternalAudioCaptureService.isProjectionActive());
      params.putBoolean("serviceActive", InternalAudioCaptureService.isServiceActive());
      params.putBoolean("micOnlyMode", InternalAudioCaptureService.isMicOnlyMode());
      reactContext
        .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter.class)
        .emit(EVENT_FLOATING_STATE, params);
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

  private boolean isRecognitionServiceAvailableInternal() {
    if (SpeechRecognizer.isRecognitionAvailable(reactContext)) return true;
    PackageManager pm = reactContext.getPackageManager();
    if (pm == null) return false;
    List<ResolveInfo> services = pm.queryIntentServices(
      new Intent(RecognitionService.SERVICE_INTERFACE),
      0
    );
    return services != null && !services.isEmpty();
  }

  private void cancelSpeechRecognitionInternal() {
    speechSessionSeq.incrementAndGet();
    speechListening = false;
    lastSpeechPartialText = "";
    bestSpeechPartialText = "";
    mainHandler.post(() -> {
      cancelSpeechStopTimeout();
      lastSpeechPartialCandidates.clear();
      bestSpeechPartialCandidates.clear();
      destroySpeechRecognizerInternal();
    });
  }

  private String pickBestFallbackPartialText() {
    String last = lastSpeechPartialText != null ? lastSpeechPartialText.trim() : "";
    String best = bestSpeechPartialText != null ? bestSpeechPartialText.trim() : "";
    if (last.length() >= 2) return last;
    if (best.length() >= 2) return best;
    return last.length() >= best.length() ? last : best;
  }

  private List<String> pickBestFallbackPartialCandidates(String chosenText) {
    List<String> out = new ArrayList<>();
    String last = lastSpeechPartialText != null ? lastSpeechPartialText.trim() : "";
    List<String> primary = (last.length() >= 2) ? lastSpeechPartialCandidates : bestSpeechPartialCandidates;
    for (String item : primary) {
      if (item != null && !item.trim().isEmpty() && !out.contains(item.trim())) {
        out.add(item.trim());
      }
    }
    if (chosenText != null && !chosenText.isEmpty() && !out.contains(chosenText)) {
      out.add(0, chosenText);
    }
    return out;
  }

  @ReactMethod
  public void checkSpeechRecognitionAvailable(Promise promise) {
    try {
      boolean serviceAvailable = isRecognitionServiceAvailableInternal();
      PackageManager pm = reactContext.getPackageManager();
      int serviceCount = 0;
      boolean activityAvailable = false;
      if (pm != null) {
        List<ResolveInfo> services = pm.queryIntentServices(
          new Intent(RecognitionService.SERVICE_INTERFACE),
          0
        );
        if (services != null) {
          serviceCount = services.size();
        }
        List<ResolveInfo> activities = pm.queryIntentActivities(
          new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH),
          0
        );
        activityAvailable = activities != null && !activities.isEmpty();
      }
      boolean hasPermission = ContextCompat.checkSelfPermission(
        reactContext,
        Manifest.permission.RECORD_AUDIO
      ) == PackageManager.PERMISSION_GRANTED;

      WritableMap map = Arguments.createMap();
      map.putBoolean("available", serviceAvailable);
      map.putBoolean("activityFallback", activityAvailable);
      map.putInt("serviceCount", serviceCount);
      map.putBoolean("hasPermission", hasPermission);
      promise.resolve(map);
    } catch (Exception err) {
      promise.reject("E_SPEECH_CHECK", err.getMessage(), err);
    }
  }

  @ReactMethod
  public void startSpeechRecognition(@Nullable String locale, Promise promise) {
    int perm = ContextCompat.checkSelfPermission(reactContext, Manifest.permission.RECORD_AUDIO);
    if (perm != PackageManager.PERMISSION_GRANTED) {
      promise.reject("E_PERMISSION", "未获得录音权限，请在系统设置中开启录音权限后重试");
      return;
    }

    // Release raw AudioRecord first if active so SpeechRecognizer has exclusive mic access
    if (isRecording) {
      cancelNativeFloatingSession(false);
      stopInternal();
    }

    final String targetLocale = (locale != null && !locale.trim().isEmpty()) ? locale.trim() : "zh-CN";
    final int seq = speechSessionSeq.incrementAndGet();

    mainHandler.post(() -> {
      try {
        if (seq != speechSessionSeq.get()) {
          promise.reject("E_CANCELLED", "语音识词已取消");
          return;
        }
        if (!isRecognitionServiceAvailableInternal()) {
          promise.reject("E_SPEECH_UNAVAILABLE", "当前系统未安装可用的语音识别服务");
          return;
        }

        destroySpeechRecognizerInternal();
        lastSpeechPartialText = "";
        bestSpeechPartialText = "";
        lastSpeechPartialCandidates.clear();
        bestSpeechPartialCandidates.clear();
        lastSpeechRmsEmitMs = 0L;

        SpeechRecognizer recognizer = SpeechRecognizer.createSpeechRecognizer(reactContext);
        speechRecognizer = recognizer;
        speechListening = true;

        recognizer.setRecognitionListener(new RecognitionListener() {
          @Override
          public void onReadyForSpeech(Bundle params) {
            if (seq != speechSessionSeq.get()) return;
            emitSpeechEvent("ready", "", null, 0.0, 0, "");
          }

          @Override
          public void onBeginningOfSpeech() {
            if (seq != speechSessionSeq.get()) return;
            emitSpeechEvent("beginning", "", null, 0.0, 0, "");
          }

          @Override
          public void onRmsChanged(float rmsdB) {
            if (seq != speechSessionSeq.get() || !speechListening) return;
            long now = SystemClock.elapsedRealtime();
            if (now - lastSpeechRmsEmitMs < 70L) return;
            lastSpeechRmsEmitMs = now;
            // Android SpeechRecognizer rmsdB typically spans -2dB..10dB
            double normalized = Math.max(0.0, Math.min(1.0, (rmsdB + 2.0) / 12.0));
            emitSpeechEvent("rms", "", null, normalized, 0, "");
          }

          @Override
          public void onBufferReceived(byte[] buffer) {
          }

          @Override
          public void onEndOfSpeech() {
            if (seq != speechSessionSeq.get()) return;
            String current = pickBestFallbackPartialText();
            emitSpeechEvent("end", current, pickBestFallbackPartialCandidates(current), 0.0, 0, "");
          }

          @Override
          public void onError(int error) {
            if (seq != speechSessionSeq.get()) return;
            cancelSpeechStopTimeout();
            speechListening = false;
            String fallbackText = pickBestFallbackPartialText();
            List<String> fallbackCandidates = pickBestFallbackPartialCandidates(fallbackText);
            destroySpeechRecognizerInternal();

            if (
              (error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT)
                && fallbackText.length() >= 2
            ) {
              emitSpeechEvent("result", fallbackText, fallbackCandidates, 0.0, 0, "");
              return;
            }
            emitSpeechEvent("error", "", null, 0.0, error, mapSpeechErrorMessage(error));
          }

          @Override
          public void onResults(Bundle results) {
            if (seq != speechSessionSeq.get()) return;
            cancelSpeechStopTimeout();
            speechListening = false;
            List<String> matches = extractSpeechMatches(results);
            String fallbackText = pickBestFallbackPartialText();
            if (matches.isEmpty() && fallbackText.length() >= 2) {
              matches = pickBestFallbackPartialCandidates(fallbackText);
            }
            String best = matches.isEmpty() ? "" : matches.get(0);
            destroySpeechRecognizerInternal();
            if (best.isEmpty()) {
              emitSpeechEvent("error", "", null, 0.0, SpeechRecognizer.ERROR_NO_MATCH, mapSpeechErrorMessage(SpeechRecognizer.ERROR_NO_MATCH));
            } else {
              emitSpeechEvent("result", best, matches, 0.0, 0, "");
            }
          }

          @Override
          public void onPartialResults(Bundle partialResults) {
            if (seq != speechSessionSeq.get() || !speechListening) return;
            List<String> matches = extractSpeechMatches(partialResults);
            if (matches.isEmpty()) return;
            String best = matches.get(0);
            if (!best.isEmpty()) {
              lastSpeechPartialText = best;
              lastSpeechPartialCandidates.clear();
              lastSpeechPartialCandidates.addAll(matches);
              if (best.length() >= 2 && best.length() >= bestSpeechPartialText.length()) {
                bestSpeechPartialText = best;
                bestSpeechPartialCandidates.clear();
                bestSpeechPartialCandidates.addAll(matches);
              }
              emitSpeechEvent("partial", best, matches, 0.0, 0, "");
            }
          }

          @Override
          public void onEvent(int eventType, Bundle params) {
          }
        });

        Intent intent = buildSpeechIntent(targetLocale);
        recognizer.startListening(intent);

        WritableMap res = Arguments.createMap();
        res.putBoolean("listening", true);
        res.putString("locale", targetLocale);
        promise.resolve(res);
      } catch (Exception err) {
        speechListening = false;
        destroySpeechRecognizerInternal();
        promise.reject("E_SPEECH_START", "启动语音识词失败：" + err.getMessage(), err);
      }
    });
  }

  @ReactMethod
  public void stopSpeechRecognition(Promise promise) {
    final int seq = speechSessionSeq.get();
    mainHandler.post(() -> {
      try {
        if (speechRecognizer != null && speechListening) {
          speechRecognizer.stopListening();
          cancelSpeechStopTimeout();
          speechStopTimeoutTask = () -> {
            if (seq != speechSessionSeq.get() || !speechListening) return;
            speechListening = false;
            String fallbackText = pickBestFallbackPartialText();
            List<String> fallbackCandidates = pickBestFallbackPartialCandidates(fallbackText);
            destroySpeechRecognizerInternal();
            if (fallbackText.length() >= 2) {
              emitSpeechEvent("result", fallbackText, fallbackCandidates, 0.0, 0, "");
            } else {
              emitSpeechEvent(
                "error",
                "",
                null,
                0.0,
                SpeechRecognizer.ERROR_NO_MATCH,
                mapSpeechErrorMessage(SpeechRecognizer.ERROR_NO_MATCH)
              );
            }
          };
          mainHandler.postDelayed(speechStopTimeoutTask, 1400L);
          promise.resolve(true);
          return;
        }
        promise.resolve(false);
      } catch (Exception err) {
        speechListening = false;
        destroySpeechRecognizerInternal();
        promise.resolve(false);
      }
    });
  }

  @ReactMethod
  public void cancelSpeechRecognition(Promise promise) {
    cancelSpeechRecognitionInternal();
    promise.resolve(true);
  }

  @ReactMethod
  public void launchSpeechRecognitionActivity(@Nullable String locale, Promise promise) {
    int perm = ContextCompat.checkSelfPermission(reactContext, Manifest.permission.RECORD_AUDIO);
    if (perm != PackageManager.PERMISSION_GRANTED) {
      promise.reject("E_PERMISSION", "未获得录音权限，请在系统设置中开启录音权限后重试");
      return;
    }

    Activity activity = getCurrentActivity();
    if (activity == null) {
      promise.reject("E_NO_ACTIVITY", "当前界面不可用，请返回前台后重试");
      return;
    }

    final String targetLocale = (locale != null && !locale.trim().isEmpty()) ? locale.trim() : "zh-CN";
    Intent intent = buildSpeechIntent(targetLocale);
    intent.putExtra(RecognizerIntent.EXTRA_PROMPT, "请唱出或念出几句歌词…");

    PackageManager pm = reactContext.getPackageManager();
    if (pm == null || intent.resolveActivity(pm) == null) {
      promise.reject("E_SPEECH_UNAVAILABLE", "当前系统未安装可用的语音识别组件");
      return;
    }

    synchronized (speechActivityLock) {
      if (pendingSpeechActivityPromise != null) {
        pendingSpeechActivityPromise.reject("E_CANCELLED", "已发起新的语音识词请求");
      }
      pendingSpeechActivityPromise = promise;
    }

    try {
      activity.startActivityForResult(intent, REQUEST_SPEECH_ACTIVITY);
    } catch (Exception err) {
      rejectPendingSpeechActivity("E_SPEECH_ACTIVITY", "无法唤起系统语音识词：" + err.getMessage(), err);
    }
  }

  private Intent buildSpeechIntent(String locale) {
    Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
    intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
    intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, locale);
    intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, locale);
    intent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
    intent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 5);
    intent.putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, reactContext.getPackageName());
    intent.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 2600L);
    intent.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 2200L);
    intent.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_MINIMUM_LENGTH_MILLIS, 4500L);
    return intent;
  }

  private List<String> extractSpeechMatches(@Nullable Bundle bundle) {
    List<String> list = new ArrayList<>();
    if (bundle == null) return list;
    ArrayList<String> raw = bundle.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
    if (raw == null) return list;
    for (String item : raw) {
      if (item == null) continue;
      String trimmed = item.trim();
      if (!trimmed.isEmpty() && !list.contains(trimmed)) {
        list.add(trimmed);
      }
    }
    return list;
  }

  private String mapSpeechErrorMessage(int errorCode) {
    switch (errorCode) {
      case SpeechRecognizer.ERROR_AUDIO:
        return "麦克风音频采集异常，请重试";
      case SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS:
        return "缺少录音权限，请在系统设置中允许录音";
      case SpeechRecognizer.ERROR_NETWORK:
      case SpeechRecognizer.ERROR_NETWORK_TIMEOUT:
        return "系统语音服务网络连接异常，可检查网络或直接输入半句歌词";
      case SpeechRecognizer.ERROR_NO_MATCH:
        return "没有听清歌词，请清晰唱出或念出 5~10 个字的歌词再试";
      case SpeechRecognizer.ERROR_RECOGNIZER_BUSY:
        return "系统语音识别正忙，请稍候一秒再试";
      case SpeechRecognizer.ERROR_SERVER:
        return "系统语音识别服务暂不可用，可直接输入半句歌词搜索";
      case SpeechRecognizer.ERROR_SPEECH_TIMEOUT:
        return "未检测到人声输入，请靠近麦克风唱出或念出歌词";
      case SpeechRecognizer.ERROR_CLIENT:
      default:
        return "系统语音识别未能启动，请检查系统语音服务或直接输入半句歌词";
    }
  }

  private void cancelSpeechStopTimeout() {
    if (speechStopTimeoutTask != null) {
      mainHandler.removeCallbacks(speechStopTimeoutTask);
      speechStopTimeoutTask = null;
    }
  }

  private void destroySpeechRecognizerInternal() {
    SpeechRecognizer r = speechRecognizer;
    speechRecognizer = null;
    if (r != null) {
      try {
        r.cancel();
      } catch (Exception ignored) {
      }
      try {
        r.destroy();
      } catch (Exception ignored) {
      }
    }
  }

  private void resolvePendingSpeechActivity(WritableMap map) {
    Promise p;
    synchronized (speechActivityLock) {
      p = pendingSpeechActivityPromise;
      pendingSpeechActivityPromise = null;
    }
    if (p != null) {
      p.resolve(map);
    }
  }

  private void rejectPendingSpeechActivity(String code, String message, Throwable err) {
    Promise p;
    synchronized (speechActivityLock) {
      p = pendingSpeechActivityPromise;
      pendingSpeechActivityPromise = null;
    }
    if (p != null) {
      if (err != null) p.reject(code, message, err);
      else p.reject(code, message);
    }
  }

  private void emitSpeechEvent(
    String type,
    String text,
    @Nullable List<String> candidates,
    double level,
    int code,
    String message
  ) {
    if (!reactContext.hasActiveReactInstance()) return;
    try {
      WritableMap params = Arguments.createMap();
      params.putString("type", type);
      params.putString("text", text != null ? text : "");
      WritableArray arr = Arguments.createArray();
      if (candidates != null) {
        for (String c : candidates) {
          if (c != null && !c.isEmpty()) arr.pushString(c);
        }
      }
      params.putArray("candidates", arr);
      params.putDouble("level", level);
      params.putInt("code", code);
      params.putString("message", message != null ? message : "");
      reactContext
        .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter.class)
        .emit(EVENT_SPEECH, params);
    } catch (Exception ignored) {
    }
  }

  @Override
  public void invalidate() {
    super.invalidate();
    speechSessionSeq.incrementAndGet();
    speechListening = false;
    mainHandler.post(() -> {
      cancelSpeechStopTimeout();
      destroySpeechRecognizerInternal();
    });
    cancelNativeFloatingSession(false);
    stopInternal();
    floatingOverlay.hide();
    InternalAudioCaptureService.setSessionListener(null);
    reactContext.removeActivityEventListener(activityEventListener);
    rejectPendingProjection("E_INVALIDATED", "模块已重载", null);
    rejectPendingSpeechActivity("E_INVALIDATED", "模块已重载", null);
  }
}
