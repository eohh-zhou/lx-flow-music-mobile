package com.lxnetease.music.mobile.utils;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.ActivityNotFoundException;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Matrix;
import android.graphics.Rect;
import android.media.ExifInterface;
import android.net.Uri;
import android.net.wifi.WifiInfo;
import android.net.wifi.WifiManager;
import android.app.UiModeManager;
import android.media.AudioManager;
import android.os.Build;
import android.provider.MediaStore;
import android.util.Log;
import android.view.View;
import android.view.ViewTreeObserver;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.CookieManager;

import androidx.core.app.LocaleManagerCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.FileProvider;
import androidx.core.os.LocaleListCompat;

import com.facebook.react.bridge.ActivityEventListener;
import com.facebook.react.bridge.Arguments;
import com.facebook.react.bridge.BaseActivityEventListener;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.facebook.react.bridge.ReadableArray;
import com.facebook.react.bridge.UiThreadUtil;
import com.facebook.react.bridge.WritableArray;
import com.facebook.react.bridge.WritableMap;
import com.facebook.react.bridge.WritableNativeArray;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.URI;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Objects;

public class UtilsModule extends ReactContextBaseJavaModule {
  private static final int REQUEST_PICK_GALLERY_IMAGE = 49108;

  private final ReactApplicationContext reactContext;
  private final Object imagePickLock = new Object();

  private int listenerCount = 0;
  private Promise pendingImagePickPromise = null;
  private String pendingImagePickKind = "avatar";
  private int pendingImageMaxDim = 1280;

  UtilsEvent utilsEvent;

  private final ActivityEventListener galleryPickerListener = new BaseActivityEventListener() {
    @Override
    public void onActivityResult(Activity activity, int requestCode, int resultCode, Intent data) {
      if (requestCode != REQUEST_PICK_GALLERY_IMAGE) return;
      final Promise promise;
      final String kind;
      final int maxDim;
      synchronized (imagePickLock) {
        promise = pendingImagePickPromise;
        kind = pendingImagePickKind;
        maxDim = pendingImageMaxDim;
        pendingImagePickPromise = null;
      }
      if (promise == null) return;

      if (resultCode == Activity.RESULT_CANCELED || data == null || data.getData() == null) {
        promise.resolve(null);
        return;
      }

      final Uri selectedUri = data.getData();
      new Thread(() -> {
        try {
          String savedPath = decodeAndSavePickedImage(selectedUri, kind, maxDim);
          promise.resolve(savedPath);
        } catch (Exception err) {
          Log.e("Utils", "pickGalleryImage failed", err);
          promise.reject("IMAGE_PICK_SAVE_ERROR", "保存所选图片失败：" + err.getMessage(), err);
        }
      }, "LXGalleryImageSaver").start();
    }
  };

  UtilsModule(ReactApplicationContext reactContext) {
    super(reactContext);
    this.reactContext = reactContext;
    utilsEvent = new UtilsEvent(reactContext);
    registerScreenBroadcastReceiver();
    reactContext.addActivityEventListener(galleryPickerListener);
  }

  @Override
  public String getName() {
    return "UtilsModule";
  }

  @ReactMethod
  public void addListener(String eventName) {
    if (listenerCount == 0) {
      // Set up any upstream listeners or background tasks as necessary
    }

    listenerCount += 1;
  }

  @ReactMethod
  public void removeListeners(Integer count) {
    listenerCount -= count;
    if (listenerCount == 0) {
      // Remove upstream listeners, stop unnecessary background tasks
    }
  }

  private void registerScreenBroadcastReceiver() {
    final IntentFilter theFilter = new IntentFilter();
    /** System Defined Broadcast */
    theFilter.addAction(Intent.ACTION_SCREEN_ON);
    theFilter.addAction(Intent.ACTION_SCREEN_OFF);

    BroadcastReceiver screenOnOffReceiver = new BroadcastReceiver() {
      @Override
      public void onReceive(Context context, Intent intent) {
        String strAction = intent.getAction();

        WritableMap params = Arguments.createMap();

        switch (Objects.requireNonNull(strAction)) {
          case Intent.ACTION_SCREEN_OFF:

            params.putString("state", "OFF");
            utilsEvent.sendEvent(utilsEvent.SCREEN_STATE, params);
            break;
          case Intent.ACTION_SCREEN_ON:
            params.putString("state", "ON");
            utilsEvent.sendEvent(utilsEvent.SCREEN_STATE, params);
            break;
        }
      }
    };

    reactContext.registerReceiver(screenOnOffReceiver, theFilter);
  }

  @ReactMethod
  public void exitApp() {
    // https://github.com/wumke/react-native-exit-app/blob/master/android/src/main/java/com/github/wumke/RNExitApp/RNExitAppModule.java
    // android.os.Process.killProcess(android.os.Process.myPid());

    // https://stackoverflow.com/questions/6330200/how-to-quit-android-application-programmatically
    Activity currentActivity = reactContext.getCurrentActivity();
    Log.d("Utils", "Exit app...");
    if (currentActivity == null) {
      Log.d("Utils", "killProcess");
      android.os.Process.killProcess(android.os.Process.myPid());
    } else {
      currentActivity.finishAndRemoveTask();
      System.exit(0);
    }
  }

  @ReactMethod
  public void getSupportedAbis(Promise promise) {
    // https://github.com/react-native-device-info/react-native-device-info/blob/ff8f672cb08fa39a887567d6e23e2f08778e8340/android/src/main/java/com/learnium/RNDeviceInfo/RNDeviceModule.java#L877
    WritableArray array = new WritableNativeArray();
    for (String abi : Build.SUPPORTED_ABIS) {
      array.pushString(abi);
    }
    promise.resolve(array);
  }

  @ReactMethod
  public void installApk(String filePath, String fileProviderAuthority, Promise promise) {
    // https://github.com/mikehardy/react-native-update-apk/blob/master/android/src/main/java/net/mikehardy/rnupdateapk/RNUpdateAPK.java
    File file = new File(filePath);
    if (!file.exists()) {
      Log.e("Utils", "installApk: file doe snot exist '" + filePath + "'");
      // FIXME this should take a promise and fail it
      promise.reject("Utils", "installApk: file doe snot exist '" + filePath + "'");
      return;
    }

    if (Build.VERSION.SDK_INT >= 24) {
      // API24 and up has a package installer that can handle FileProvider content:// URIs
      Uri contentUri;
      try {
        contentUri = FileProvider.getUriForFile(getReactApplicationContext(), fileProviderAuthority, file);
      } catch (Exception e) {
        // FIXME should be a Promise.reject really
        Log.e("Utils", "installApk exception with authority name '" + fileProviderAuthority + "'", e);
        promise.reject("Utils", "installApk exception with authority name '" + fileProviderAuthority + "'");
        return;
        // throw e;
      }
      Intent installApp = new Intent(Intent.ACTION_INSTALL_PACKAGE);
      installApp.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
      installApp.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
      installApp.setData(contentUri);
      installApp.putExtra(Intent.EXTRA_INSTALLER_PACKAGE_NAME, reactContext.getApplicationInfo().packageName);
      reactContext.startActivity(installApp);
      promise.resolve(null);
    } else {
      // Old APIs do not handle content:// URIs, so use an old file:// style
      String cmd = "chmod 777 " + file;
      try {
        Runtime.getRuntime().exec(cmd);
      } catch (Exception e) {
        // e.printStackTrace();
        Log.e("Utils", "installApk exception : " + e.getMessage(), e);
        promise.reject("Utils", e.getMessage());
      }
      Intent intent = new Intent(Intent.ACTION_VIEW);
      intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
      intent.setDataAndType(Uri.parse("file://" + file), "application/vnd.android.package-archive");
      reactContext.startActivity(intent);
      promise.resolve(null);
    }
  }

  @ReactMethod
  public void screenkeepAwake() {
    // https://github.com/corbt/react-native-keep-awake/blob/master/android/src/main/java/com/corbt/keepawake/KCKeepAwake.java
    final Activity activity = getCurrentActivity();

    if (activity != null) {
      activity.runOnUiThread(() -> {
        activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
      });
    }
  }

  @ReactMethod
  public void screenUnkeepAwake() {
    // https://github.com/corbt/react-native-keep-awake/blob/master/android/src/main/java/com/corbt/keepawake/KCKeepAwake.java
    final Activity activity = getCurrentActivity();

    if (activity != null) {
      activity.runOnUiThread(() -> {
        activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
      });
    }
  }

  /**
   Gets the device's WiFi interface IP address
   @return device's WiFi IP if connected to WiFi, else '0.0.0.0'
   */
  @ReactMethod
  public void getWIFIIPV4Address(final Promise promise) throws Exception {
    // https://github.com/pusherman/react-native-network-info/blob/master/android/src/main/java/com/pusherman/networkinfo/RNNetworkInfo.java
    WifiManager wifi = (WifiManager) reactContext.getApplicationContext().getSystemService(Context.WIFI_SERVICE);
    new Thread(new Runnable() {
      public void run() {
        try {
          WifiInfo info = wifi.getConnectionInfo();
          int ipAddress = info.getIpAddress();
          @SuppressLint("DefaultLocale") String stringip = String.format("%d.%d.%d.%d", (ipAddress & 0xff), (ipAddress >> 8 & 0xff),
            (ipAddress >> 16 & 0xff), (ipAddress >> 24 & 0xff));
          promise.resolve(stringip);
        }catch (Exception e) {
          promise.resolve(null);
        }
      }
    }).start();
  }

  // https://stackoverflow.com/a/26117646
  @ReactMethod
  public void getDeviceName(final Promise promise) {
    String manufacturer = Build.MANUFACTURER;
    String model = Build.MODEL;
    if (model.startsWith(manufacturer)) {
      promise.resolve(capitalize(model));
    } else {
      promise.resolve(capitalize(manufacturer) + " " + model);
    }
  }
  private String capitalize(String s) {
    if (s == null || s.length() == 0) {
      return "";
    }
    char first = s.charAt(0);
    if (Character.isUpperCase(first)) {
      return s;
    } else {
      return Character.toUpperCase(first) + s.substring(1);
    }
  }

  // https://stackoverflow.com/a/57769424
  @ReactMethod
  public void isNotificationsEnabled(final Promise promise) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      NotificationManager manager = (NotificationManager) reactContext.getSystemService(Context.NOTIFICATION_SERVICE);
      if (!manager.areNotificationsEnabled()) {
        promise.resolve(false);
        return;
      }
      List<NotificationChannel> channels = manager.getNotificationChannels();
      for (NotificationChannel channel : channels) {
        if (channel.getImportance() == NotificationManager.IMPORTANCE_NONE) {
          promise.resolve(false);
          return;
        }
      }
      promise.resolve(true);
    } else {
      promise.resolve(NotificationManagerCompat.from(reactContext).areNotificationsEnabled());
    }
  }

  // https://blog.51cto.com/u_15298568/3121162
  @ReactMethod
  public void openNotificationPermissionActivity(Promise promise) {
    Intent intent = new Intent();
    String packageName = reactContext.getApplicationContext().getPackageName();

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) { // 8.0及以上
      intent.setAction("android.settings.APP_NOTIFICATION_SETTINGS");
      intent.putExtra("android.provider.extra.APP_PACKAGE", packageName);
    } else { // android 5.0-7.0
      intent.setAction("android.settings.APP_NOTIFICATION_SETTINGS");
      intent.putExtra("app_package", packageName);
      intent.putExtra("app_uid", reactContext.getApplicationContext().getApplicationInfo().uid);
    }
    intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
    try {
      reactContext.startActivity(intent);
      promise.resolve(true);
    } catch (Exception ignore) {
      promise.resolve(false);
    }
  }

  @ReactMethod
  public void shareText(String shareTitle, String title, String text) {
    Intent shareIntent = new Intent(Intent.ACTION_SEND);
    shareIntent.setType("text/plain");
    shareIntent.putExtra(Intent.EXTRA_TEXT,text);
    shareIntent.putExtra(Intent.EXTRA_SUBJECT, title);
    Objects.requireNonNull(reactContext.getCurrentActivity()).startActivity(Intent.createChooser(shareIntent, shareTitle));
  }

  // https://stackoverflow.com/questions/73463341/in-per-app-language-how-to-get-app-locale-in-api-33-if-system-locale-is-diffe
  @ReactMethod
  public void getSystemLocales(Promise promise) {
    Locale locale = null;
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      LocaleListCompat list = LocaleManagerCompat.getSystemLocales(reactContext);
      if (list.size() > 0) {
        locale = list.get(0);

      } else promise.resolve(null);
    } else {
      locale = Locale.getDefault();
    }
    if (locale == null) {
      promise.resolve("");
    } else {
      promise.resolve(locale.toString());
    }
  }

  // https://github.com/Anthonyzou/react-native-full-screen/blob/master/android/src/main/java/com/rn/full/screen/FullScreen.java
  //  @ReactMethod
  //  public void onFullScreen() {
  //    UiThreadUtil.runOnUiThread(() -> {
  //      Activity currentActivity = reactContext.getCurrentActivity();
  //      if (currentActivity == null) return;
  //      currentActivity.getWindow().getDecorView().setSystemUiVisibility(
  //        View.SYSTEM_UI_FLAG_LAYOUT_STABLE
  //          | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
  //          | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
  //          | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION // hide nav bar
  //          | View.SYSTEM_UI_FLAG_FULLSCREEN // hide status bar
  //          | View.SYSTEM_UI_FLAG_IMMERSIVE
  //      );
  //    });
  //  }
  //  @ReactMethod
  //  public void offFullScreen() {
  //    UiThreadUtil.runOnUiThread(() -> {
  //      Activity currentActivity = reactContext.getCurrentActivity();
  //      if (currentActivity == null) return;
  //      currentActivity.getWindow().getDecorView().setSystemUiVisibility(
  //        View.SYSTEM_UI_FLAG_LAYOUT_STABLE
  //          | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
  //          | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
  //      );
  //    });
  //  }

  @ReactMethod
  public void getWindowSize(Promise promise) {
    WritableMap params = Arguments.createMap();

    Activity currentActivity = reactContext.getCurrentActivity();
    if (currentActivity == null) {
      params.putInt("width", 0);
      params.putInt("height", 0);
      promise.resolve(params);
      return;
    }
    // 获取当前应用可用区域大小
    Window window = currentActivity.getWindow();
    Rect rect = new Rect();
    window.getDecorView().getWindowVisibleDisplayFrame(rect);
    // View decorView = window.getDecorView();
    // int width = decorView.getMeasuredWidth();
    // int height = decorView.getMeasuredHeight();
    params.putInt("width", rect.width());
    params.putInt("height", rect.height());
    promise.resolve(params);
  }

  @ReactMethod
  public void isIgnoringBatteryOptimization(Promise promise) {
    promise.resolve(BatteryOptimizationUtil.isIgnoringBatteryOptimization(reactContext.getApplicationContext(), reactContext.getPackageName()));
  }

  @ReactMethod
  public void requestIgnoreBatteryOptimization(Promise promise) {
    promise.resolve(BatteryOptimizationUtil.requestIgnoreBatteryOptimization(reactContext.getApplicationContext(), reactContext.getPackageName()));
  }

  @ReactMethod
  public void getUiMode(Promise promise) {
    UiModeManager uiModeManager = (UiModeManager) reactContext.getSystemService(Context.UI_MODE_SERVICE);
    if (uiModeManager != null) {
      promise.resolve(uiModeManager.getCurrentModeType());
    } else {
      promise.resolve(1); // Configuration.UI_MODE_TYPE_NORMAL
    }
  }

  @ReactMethod
  public void adjustSystemMediaVolume(String direction, Promise promise) {
    AudioManager audioManager = (AudioManager) reactContext.getSystemService(Context.AUDIO_SERVICE);
    if (audioManager == null) {
      promise.reject("Utils", "AudioManager unavailable");
      return;
    }

    int adjustDirection;
    switch (direction) {
      case "up":
        adjustDirection = AudioManager.ADJUST_RAISE;
        break;
      case "down":
        adjustDirection = AudioManager.ADJUST_LOWER;
        break;
      default:
        promise.reject("Utils", "Invalid media volume direction: " + direction);
        return;
    }

    audioManager.adjustStreamVolume(
      AudioManager.STREAM_MUSIC,
      adjustDirection,
      AudioManager.FLAG_SHOW_UI
    );
    promise.resolve(null);
  }

  /**
   * Read raw Cookie strings directly from Android WebView's CookieManager without
   * passing them through java.net.HttpCookie.parse(), which throws on commas or
   * non-RFC cookie values frequently present on qq.com domains.
   */
  @ReactMethod
  public void getWebViewCookies(ReadableArray urls, Promise promise) {
    try {
      CookieManager cookieManager = CookieManager.getInstance();
      cookieManager.setAcceptCookie(true);
      cookieManager.flush();
      WritableMap result = Arguments.createMap();
      if (urls != null) {
        for (int i = 0; i < urls.size(); i++) {
          String url = urls.getString(i);
          if (url == null || url.isEmpty()) continue;
          String raw = cookieManager.getCookie(url);
          result.putString(url, raw != null ? raw : "");
        }
      }
      promise.resolve(result);
    } catch (Exception e) {
      promise.reject("COOKIE_READ_ERROR", e.getMessage(), e);
    }
  }

  /**
   * Expire cookies only for the specified URLs/domains so clearing QQ login state
   * does not wipe unrelated WebView logins such as NetEase Cloud Music.
   */
  @ReactMethod
  public void clearWebViewCookiesForUrls(ReadableArray urls, Promise promise) {
    try {
      CookieManager cookieManager = CookieManager.getInstance();
      cookieManager.setAcceptCookie(true);
      if (urls != null) {
        for (int i = 0; i < urls.size(); i++) {
          String url = urls.getString(i);
          if (url == null || url.isEmpty()) continue;
          String raw = cookieManager.getCookie(url);
          if (raw == null || raw.isEmpty()) continue;
          String host = null;
          try {
            host = URI.create(url).getHost();
          } catch (Exception ignored) {}
          String[] parts = raw.split(";");
          for (String part : parts) {
            int eq = part.indexOf('=');
            if (eq <= 0) continue;
            String name = part.substring(0, eq).trim();
            if (name.isEmpty()) continue;
            cookieManager.setCookie(url, name + "=; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0; Path=/");
            if (host != null && !host.isEmpty()) {
              cookieManager.setCookie(url, name + "=; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0; Path=/; Domain=" + host);
              cookieManager.setCookie(url, name + "=; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0; Path=/; Domain=." + host);
              String[] labels = host.split("\\.");
              if (labels.length >= 2) {
                String rootDomain = labels[labels.length - 2] + "." + labels[labels.length - 1];
                cookieManager.setCookie(url, name + "=; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0; Path=/; Domain=" + rootDomain);
                cookieManager.setCookie(url, name + "=; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0; Path=/; Domain=." + rootDomain);
              }
            }
          }
        }
      }
      cookieManager.flush();
      promise.resolve(true);
    } catch (Exception e) {
      promise.reject("COOKIE_CLEAR_ERROR", e.getMessage(), e);
    }
  }

  /**
   * Open the system Gallery / Photo Picker directly (instead of a generic document browser),
   * safely downsample + apply EXIF rotation on a background thread, and save as JPEG inside
   * app private files storage so React Native <Image> can render it reliably forever.
   */
  @ReactMethod
  public void pickGalleryImage(String kind, int maxDimension, Promise promise) {
    Activity activity = getCurrentActivity();
    if (activity == null) {
      promise.reject("NO_ACTIVITY", "当前界面不可用，请重试");
      return;
    }

    String safeKind = ("bg".equals(kind) || "theme_bg".equals(kind)) ? kind : "avatar";
    int clampedDim = Math.max(256, Math.min(2400, maxDimension > 0 ? maxDimension : 1280));

    synchronized (imagePickLock) {
      if (pendingImagePickPromise != null) {
        pendingImagePickPromise.resolve(null);
      }
      pendingImagePickPromise = promise;
      pendingImagePickKind = safeKind;
      pendingImageMaxDim = clampedDim;
    }

    try {
      launchGalleryPicker(activity);
    } catch (Exception err) {
      synchronized (imagePickLock) {
        pendingImagePickPromise = null;
      }
      promise.reject("IMAGE_PICK_OPEN_ERROR", "无法打开手机相册：" + err.getMessage(), err);
    }
  }

  private void launchGalleryPicker(Activity activity) {
    // 1. Prefer system Gallery via ACTION_PICK on MediaStore Images (opens native Gallery directly)
    Intent galleryIntent = new Intent(Intent.ACTION_PICK, MediaStore.Images.Media.EXTERNAL_CONTENT_URI);
    galleryIntent.setDataAndType(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, "image/*");
    galleryIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
    try {
      activity.startActivityForResult(galleryIntent, REQUEST_PICK_GALLERY_IMAGE);
      return;
    } catch (ActivityNotFoundException ignored) {
      // Fall through to Photo Picker / GET_CONTENT
    }

    // 2. Fallback to Android 13+ Photo Picker
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      Intent photoPicker = new Intent(MediaStore.ACTION_PICK_IMAGES);
      photoPicker.setType("image/*");
      photoPicker.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
      try {
        activity.startActivityForResult(photoPicker, REQUEST_PICK_GALLERY_IMAGE);
        return;
      } catch (ActivityNotFoundException ignored) {
        // Fall through
      }
    }

    // 3. Final fallback to ACTION_GET_CONTENT filtered to images
    Intent getContent = new Intent(Intent.ACTION_GET_CONTENT);
    getContent.setType("image/*");
    getContent.addCategory(Intent.CATEGORY_OPENABLE);
    getContent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
    activity.startActivityForResult(Intent.createChooser(getContent, "选择相册图片"), REQUEST_PICK_GALLERY_IMAGE);
  }

  private String decodeAndSavePickedImage(Uri uri, String kind, int maxDimension) throws Exception {
    BitmapFactory.Options bounds = new BitmapFactory.Options();
    bounds.inJustDecodeBounds = true;
    try (InputStream is = reactContext.getContentResolver().openInputStream(uri)) {
      if (is == null) throw new IllegalStateException("无法读取所选图片内容");
      BitmapFactory.decodeStream(is, null, bounds);
    }

    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) {
      throw new IllegalStateException("所选文件不是有效的图片格式");
    }

    int sampleSize = 1;
    int maxSide = Math.max(bounds.outWidth, bounds.outHeight);
    while ((maxSide / sampleSize) > maxDimension * 2) {
      sampleSize *= 2;
    }

    BitmapFactory.Options decodeOpts = new BitmapFactory.Options();
    decodeOpts.inSampleSize = sampleSize;
    decodeOpts.inPreferredConfig = Bitmap.Config.ARGB_8888;
    Bitmap bitmap;
    try (InputStream is = reactContext.getContentResolver().openInputStream(uri)) {
      if (is == null) throw new IllegalStateException("无法解码所选图片");
      bitmap = BitmapFactory.decodeStream(is, null, decodeOpts);
    }
    if (bitmap == null) {
      throw new IllegalStateException("图片解码失败，请换一张图片重试");
    }

    // Apply EXIF rotation / flip if present
    bitmap = applyExifOrientation(uri, bitmap);

    // Final exact scale down so large gallery images never cause UI lag or OOM
    int w = bitmap.getWidth();
    int h = bitmap.getHeight();
    int longest = Math.max(w, h);
    if (longest > maxDimension) {
      float scale = (float) maxDimension / (float) longest;
      int dstW = Math.max(1, Math.round(w * scale));
      int dstH = Math.max(1, Math.round(h * scale));
      Bitmap scaled = Bitmap.createScaledBitmap(bitmap, dstW, dstH, true);
      if (scaled != bitmap) {
        bitmap.recycle();
        bitmap = scaled;
      }
    }

    String subDir = "theme_bg".equals(kind) ? "backgrounds" : "flow_profile";
    File targetDir = new File(reactContext.getFilesDir(), subDir);
    if (!targetDir.exists() && !targetDir.mkdirs()) {
      bitmap.recycle();
      throw new IllegalStateException("无法创建图片保存目录");
    }

    String filePrefix = "theme_bg".equals(kind) ? "bg" : kind;
    File outFile = new File(targetDir, filePrefix + "_" + System.currentTimeMillis() + ".jpg");
    try (FileOutputStream fos = new FileOutputStream(outFile)) {
      boolean ok = bitmap.compress(Bitmap.CompressFormat.JPEG, 90, fos);
      fos.flush();
      if (!ok) {
        throw new IllegalStateException("写入图片失败");
      }
    } finally {
      bitmap.recycle();
    }

    if (!outFile.exists() || outFile.length() == 0) {
      throw new IllegalStateException("图片文件保存校验失败");
    }
    return outFile.getAbsolutePath();
  }

  private Bitmap applyExifOrientation(Uri uri, Bitmap source) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) return source;
    try (InputStream is = reactContext.getContentResolver().openInputStream(uri)) {
      if (is == null) return source;
      ExifInterface exif = new ExifInterface(is);
      int orientation = exif.getAttributeInt(
        ExifInterface.TAG_ORIENTATION,
        ExifInterface.ORIENTATION_NORMAL
      );
      Matrix matrix = new Matrix();
      switch (orientation) {
        case ExifInterface.ORIENTATION_ROTATE_90:
          matrix.postRotate(90);
          break;
        case ExifInterface.ORIENTATION_ROTATE_180:
          matrix.postRotate(180);
          break;
        case ExifInterface.ORIENTATION_ROTATE_270:
          matrix.postRotate(270);
          break;
        case ExifInterface.ORIENTATION_FLIP_HORIZONTAL:
          matrix.preScale(-1f, 1f);
          break;
        case ExifInterface.ORIENTATION_FLIP_VERTICAL:
          matrix.preScale(1f, -1f);
          break;
        case ExifInterface.ORIENTATION_TRANSPOSE:
          matrix.postRotate(90);
          matrix.preScale(-1f, 1f);
          break;
        case ExifInterface.ORIENTATION_TRANSVERSE:
          matrix.postRotate(270);
          matrix.preScale(-1f, 1f);
          break;
        default:
          return source;
      }
      Bitmap rotated = Bitmap.createBitmap(
        source,
        0,
        0,
        source.getWidth(),
        source.getHeight(),
        matrix,
        true
      );
      if (rotated != source) {
        source.recycle();
      }
      return rotated;
    } catch (Exception ignored) {
      return source;
    }
  }

  @Override
  public void invalidate() {
    super.invalidate();
    reactContext.removeActivityEventListener(galleryPickerListener);
    synchronized (imagePickLock) {
      if (pendingImagePickPromise != null) {
        pendingImagePickPromise.resolve(null);
        pendingImagePickPromise = null;
      }
    }
  }
}

