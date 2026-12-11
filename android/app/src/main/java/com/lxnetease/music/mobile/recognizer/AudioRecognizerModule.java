package com.lxnetease.music.mobile.recognizer;

import android.Manifest;
import android.content.pm.PackageManager;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.os.Process;
import android.util.Base64;
import android.util.Log;

import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;

import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.WritableMap;
import com.facebook.react.modules.core.DeviceEventManagerModule;

import java.io.ByteArrayOutputStream;

public class AudioRecognizerModule extends ReactContextBaseJavaModule {
  private static final String TAG = "AudioRecognizerModule";
  private static final String EVENT_LEVEL = "audioRecognizerLevel";
  private static final int SAMPLE_RATE = 16000;
  private static final int MAX_DURATION_SECONDS = 20;
  private static final int MAX_BUFFER_BYTES = SAMPLE_RATE * 2 * MAX_DURATION_SECONDS;

  private final ReactApplicationContext reactContext;
  private final Object bufferLock = new Object();

  private volatile boolean isRecording = false;
  private AudioRecord audioRecord = null;
  private Thread recordingThread = null;
  private ByteArrayOutputStream pcmBuffer = null;
  private long startTimeMs = 0L;

  public AudioRecognizerModule(ReactApplicationContext context) {
    super(context);
    this.reactContext = context;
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
  public void startRecording(Promise promise) {
    try {
      int perm = ContextCompat.checkSelfPermission(reactContext, Manifest.permission.RECORD_AUDIO);
      if (perm != PackageManager.PERMISSION_GRANTED) {
        promise.reject("E_PERMISSION", "未授予麦克风录音权限，请在系统权限弹窗中允许访问麦克风");
        return;
      }

      stopInternal();

      int minBufferSize = AudioRecord.getMinBufferSize(
        SAMPLE_RATE,
        AudioFormat.CHANNEL_IN_MONO,
        AudioFormat.ENCODING_PCM_16BIT
      );
      if (minBufferSize == AudioRecord.ERROR || minBufferSize == AudioRecord.ERROR_BAD_VALUE) {
        minBufferSize = SAMPLE_RATE * 2;
      }
      int bufferSize = Math.max(minBufferSize * 2, 4096);

      AudioRecord recorder = createRecorder(MediaRecorder.AudioSource.MIC, bufferSize);
      if (recorder == null) {
        recorder = createRecorder(MediaRecorder.AudioSource.VOICE_RECOGNITION, bufferSize);
      }
      if (recorder == null) {
        promise.reject("E_INIT_FAILED", "无法初始化手机麦克风，请检查是否有其他应用正在占用录音");
        return;
      }

      synchronized (bufferLock) {
        pcmBuffer = new ByteArrayOutputStream(SAMPLE_RATE * 2 * 6);
      }
      audioRecord = recorder;
      isRecording = true;
      startTimeMs = System.currentTimeMillis();

      try {
        audioRecord.startRecording();
      } catch (Exception err) {
        stopInternal();
        promise.reject("E_START_FAILED", "启动麦克风录音失败：" + err.getMessage(), err);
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
              // Keep 2-byte PCM sample alignment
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
            // Perceptual loudness mapping to [0, 1] for responsive radar UI
            double db = rms > 1e-6 ? 20.0 * Math.log10(rms) : -60.0;
            double level = Math.max(0.0, Math.min(1.0, (db + 52.0) / 44.0));
            double peak = Math.min(1.0, maxAbs / 32768.0);
            emitLevel(level, peak, now - startTimeMs, sampleCount);
          }
        }
      }, "LXAudioRecognizerThread");
      recordingThread.start();

      WritableMap result = Arguments.createMap();
      result.putInt("sampleRate", SAMPLE_RATE);
      result.putBoolean("recording", true);
      promise.resolve(result);
    } catch (Exception err) {
      stopInternal();
      promise.reject("E_RECORD_ERROR", err.getMessage(), err);
    }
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

  private void emitLevel(double level, double peak, long elapsedMs, int sampleCount) {
    if (!reactContext.hasActiveReactInstance()) return;
    try {
      WritableMap params = Arguments.createMap();
      params.putDouble("level", level);
      params.putDouble("peak", peak);
      params.putDouble("elapsedMs", (double) elapsedMs);
      params.putInt("sampleCount", sampleCount);
      reactContext
        .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter.class)
        .emit(EVENT_LEVEL, params);
    } catch (Exception ignored) {
      // Ignore transient JS bridge teardown errors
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
  }
}
