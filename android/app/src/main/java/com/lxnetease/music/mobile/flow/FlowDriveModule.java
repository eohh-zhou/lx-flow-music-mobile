package com.lxnetease.music.mobile.flow;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.os.Handler;
import android.os.Looper;
import com.facebook.react.bridge.*;
import com.google.android.gms.auth.api.identity.AuthorizationRequest;
import com.google.android.gms.auth.api.identity.AuthorizationResult;
import com.google.android.gms.auth.api.identity.ClearTokenRequest;
import com.google.android.gms.auth.api.identity.Identity;
import com.google.android.gms.common.GoogleApiAvailability;
import com.google.android.gms.common.ConnectionResult;
import com.google.android.gms.common.api.Scope;
import java.security.MessageDigest;
import java.util.*;

/** Drive authorization is owned by Google Play services. Tokens are never
 * included in app settings, backups, logs, or synchronized snapshots. */
public class FlowDriveModule extends ReactContextBaseJavaModule {
  private static final int REQUEST = 49431;
  private Promise pending;
  private final Handler handler = new Handler(Looper.getMainLooper());
  private final Runnable timeout = () -> fail("authorization_timeout");

  FlowDriveModule(ReactApplicationContext context) {
    super(context);
    context.addActivityEventListener(new BaseActivityEventListener() {
      @Override public void onActivityResult(Activity activity, int request, int result, Intent data) {
        if (request != REQUEST || pending == null) return;
        if (result != Activity.RESULT_OK || data == null) { fail("authorization_cancelled"); return; }
        try { finish(Identity.getAuthorizationClient(context).getAuthorizationResultFromIntent(data)); }
        catch (Exception error) { fail("authorization_failed"); }
      }
    });
  }
  @Override public String getName() { return "FlowDrive"; }
  @Override public Map<String, Object> getConstants() {
    Map<String, Object> result = new HashMap<>();
    result.put("packageName", getReactApplicationContext().getPackageName());
    try {
      PackageInfo info = getReactApplicationContext().getPackageManager().getPackageInfo(getReactApplicationContext().getPackageName(), 64);
      byte[] digest = MessageDigest.getInstance("SHA-1").digest(info.signatures[0].toByteArray());
      StringBuilder fingerprint = new StringBuilder();
      for (byte b : digest) { if (fingerprint.length() > 0) fingerprint.append(':'); fingerprint.append(String.format(Locale.ROOT, "%02X", b & 255)); }
      result.put("certificateSHA1", fingerprint.toString());
    } catch (Exception ignored) { result.put("certificateSHA1", ""); }
    return result;
  }
  @ReactMethod(isBlockingSynchronousMethod = true) public String uuid() { return UUID.randomUUID().toString(); }
  private void fail(String code) {
    handler.removeCallbacks(timeout);
    Promise promise = pending; pending = null;
    if (promise != null) promise.reject(code, code);
  }
  private void finish(AuthorizationResult result) {
    String token = result.getAccessToken();
    if (token == null || token.isEmpty()) { fail("auth_required"); return; }
    handler.removeCallbacks(timeout);
    Promise promise = pending; pending = null;
    if (promise != null) promise.resolve(token);
  }
  @ReactMethod public void authorize(boolean interactive, Promise promise) {
    handler.post(() -> {
      if (pending != null) { promise.reject("busy", "busy"); return; }
      if (GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(getReactApplicationContext()) != ConnectionResult.SUCCESS) {
        promise.reject("play_services_required", "play_services_required"); return;
      }
      pending = promise;
      handler.postDelayed(timeout, 180000);
      AuthorizationRequest request = AuthorizationRequest.builder()
        .setRequestedScopes(Collections.singletonList(new Scope("https://www.googleapis.com/auth/drive.appdata"))).build();
      Identity.getAuthorizationClient(getReactApplicationContext()).authorize(request)
        .addOnSuccessListener(result -> {
          if (pending != promise) return;
          if (!result.hasResolution()) { finish(result); return; }
          Activity activity = getCurrentActivity();
          if (!interactive || activity == null) { fail("auth_required"); return; }
          try { activity.startIntentSenderForResult(result.getPendingIntent().getIntentSender(), REQUEST, null, 0, 0, 0); }
          catch (Exception error) { fail("authorization_failed"); }
        }).addOnFailureListener(error -> { if (pending == promise) fail("authorization_failed"); });
    });
  }
  @ReactMethod public void clearToken(String token, Promise promise) {
    Identity.getAuthorizationClient(getReactApplicationContext())
      .clearToken(ClearTokenRequest.builder().setToken(token).build())
      .addOnSuccessListener(unused -> promise.resolve(null))
      .addOnFailureListener(error -> promise.reject("auth_required", "auth_required"));
  }
  @ReactMethod public void cancel(Promise promise) {
    handler.post(() -> { fail("authorization_cancelled"); promise.resolve(null); });
  }
  @Override public void invalidate() { handler.post(() -> fail("authorization_cancelled")); super.invalidate(); }
}
