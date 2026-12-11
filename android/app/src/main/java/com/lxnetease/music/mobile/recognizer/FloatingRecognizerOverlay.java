package com.lxnetease.music.mobile.recognizer;

import android.animation.ObjectAnimator;
import android.animation.ValueAnimator;
import android.content.Context;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.text.TextUtils;
import android.util.DisplayMetrics;
import android.util.Log;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

/**
 * Draggable system-wide floating recognizer bubble + frosted result pill,
 * inspired by NetEase Cloud Music's floating recognizer for short-video apps.
 */
public class FloatingRecognizerOverlay {
  private static final String TAG = "FloatingRecognizerUI";

  public interface ActionCallback {
    void onAction(String action);
  }

  private final Context appContext;
  private final WindowManager windowManager;
  private final Handler mainHandler = new Handler(Looper.getMainLooper());
  private final ActionCallback callback;

  private FrameLayout rootContainer = null;
  private WindowManager.LayoutParams windowParams = null;

  // Idle circular orb views
  private FrameLayout orbGroup = null;
  private View orbPulseRing = null;
  private TextView orbIcon = null;
  private TextView orbCloseBadge = null;

  // Expanded dark frosted pill views (listening / result / message)
  private LinearLayout pillGroup = null;
  private View pillBadgeDot = null;
  private TextView pillTitle = null;
  private TextView pillSubtitle = null;
  private TextView pillCloseBtn = null;

  private ObjectAnimator pulseAnimator = null;
  private String currentState = "idle";
  private volatile boolean visible = false;

  // Drag tracking
  private int touchStartX = 0;
  private int touchStartY = 0;
  private float rawStartX = 0f;
  private float rawStartY = 0f;
  private boolean moved = false;

  public FloatingRecognizerOverlay(Context context, ActionCallback callback) {
    this.appContext = context.getApplicationContext();
    this.windowManager = (WindowManager) appContext.getSystemService(Context.WINDOW_SERVICE);
    this.callback = callback;
  }

  public boolean isVisible() {
    return visible;
  }

  public void show() {
    show(null);
  }

  public void show(final Runnable onDone) {
    mainHandler.post(() -> {
      if (visible && rootContainer != null) {
        applyState("idle", "", "");
        if (onDone != null) onDone.run();
        return;
      }
      if (windowManager == null) {
        if (onDone != null) onDone.run();
        return;
      }
      try {
        buildViews();
        DisplayMetrics dm = appContext.getResources().getDisplayMetrics();
        int overlayType = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
          ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
          : WindowManager.LayoutParams.TYPE_PHONE;

        windowParams = new WindowManager.LayoutParams(
          WindowManager.LayoutParams.WRAP_CONTENT,
          WindowManager.LayoutParams.WRAP_CONTENT,
          overlayType,
          WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
            | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
          PixelFormat.TRANSLUCENT
        );
        windowParams.gravity = Gravity.TOP | Gravity.START;
        windowParams.x = Math.max(dp(12), dm.widthPixels - dp(68));
        windowParams.y = (int) (dm.heightPixels * 0.42f);

        windowManager.addView(rootContainer, windowParams);
        visible = true;
        applyState("idle", "", "");
      } catch (Exception err) {
        Log.e(TAG, "Failed to add floating recognizer overlay", err);
        visible = false;
        rootContainer = null;
      } finally {
        if (onDone != null) onDone.run();
      }
    });
  }

  public void hide() {
    mainHandler.post(() -> {
      stopPulse();
      if (rootContainer != null && windowManager != null) {
        try {
          windowManager.removeViewImmediate(rootContainer);
        } catch (Exception ignored) {
        }
      }
      rootContainer = null;
      windowParams = null;
      visible = false;
      currentState = "idle";
    });
  }

  public void updateState(final String state, final String title, final String subtitle) {
    mainHandler.post(() -> {
      if (!visible || rootContainer == null) return;
      applyState(state != null ? state : "idle", title != null ? title : "", subtitle != null ? subtitle : "");
    });
  }

  private void buildViews() {
    rootContainer = new FrameLayout(appContext);

    // 1. Collapsed Orb + Tiny Corner Close Button
    orbGroup = new FrameLayout(appContext);
    int orbSize = dp(52);
    int wrapSize = dp(60);
    FrameLayout.LayoutParams orbGroupLp = new FrameLayout.LayoutParams(wrapSize, wrapSize);

    // Subtle halo ring behind orb
    orbPulseRing = new View(appContext);
    GradientDrawable haloBg = new GradientDrawable();
    haloBg.setShape(GradientDrawable.OVAL);
    haloBg.setColor(Color.parseColor("#55E11D48"));
    orbPulseRing.setBackground(haloBg);
    FrameLayout.LayoutParams haloLp = new FrameLayout.LayoutParams(orbSize, orbSize);
    haloLp.gravity = Gravity.BOTTOM | Gravity.START;
    orbGroup.addView(orbPulseRing, haloLp);

    // Core rose circle button
    orbIcon = new TextView(appContext);
    GradientDrawable orbBg = new GradientDrawable(
      GradientDrawable.Orientation.TL_BR,
      new int[]{Color.parseColor("#F43F5E"), Color.parseColor("#BE123C")}
    );
    orbBg.setShape(GradientDrawable.OVAL);
    orbBg.setStroke(dp(2), Color.parseColor("#CCFFFFFF"));
    orbIcon.setBackground(orbBg);
    orbIcon.setText("♪");
    orbIcon.setTextColor(Color.WHITE);
    orbIcon.setTextSize(TypedValue.COMPLEX_UNIT_SP, 22);
    orbIcon.setTypeface(Typeface.DEFAULT_BOLD);
    orbIcon.setGravity(Gravity.CENTER);
    orbIcon.setElevation(dp(6));
    FrameLayout.LayoutParams iconLp = new FrameLayout.LayoutParams(orbSize, orbSize);
    iconLp.gravity = Gravity.BOTTOM | Gravity.START;
    orbGroup.addView(orbIcon, iconLp);

    // Tiny close badge in top-right corner of the orb wrapper
    orbCloseBadge = new TextView(appContext);
    GradientDrawable closeBg = new GradientDrawable();
    closeBg.setShape(GradientDrawable.OVAL);
    closeBg.setColor(Color.parseColor("#CC181B2A"));
    closeBg.setStroke(dp(1), Color.parseColor("#55FFFFFF"));
    orbCloseBadge.setBackground(closeBg);
    orbCloseBadge.setText("×");
    orbCloseBadge.setTextColor(Color.WHITE);
    orbCloseBadge.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
    orbCloseBadge.setGravity(Gravity.CENTER);
    orbCloseBadge.setElevation(dp(8));
    FrameLayout.LayoutParams closeLp = new FrameLayout.LayoutParams(dp(20), dp(20));
    closeLp.gravity = Gravity.TOP | Gravity.END;
    orbCloseBadge.setOnClickListener(v -> callback.onAction("close"));
    orbGroup.addView(orbCloseBadge, closeLp);

    attachDragAndTap(orbIcon, () -> callback.onAction("start"));
    rootContainer.addView(orbGroup, orbGroupLp);

    // 2. Expanded Frosted Dark Pill (listening / result / message)
    pillGroup = new LinearLayout(appContext);
    pillGroup.setOrientation(LinearLayout.HORIZONTAL);
    pillGroup.setGravity(Gravity.CENTER_VERTICAL);
    pillGroup.setPadding(dp(12), dp(9), dp(10), dp(9));
    pillGroup.setElevation(dp(8));

    GradientDrawable pillBg = new GradientDrawable();
    pillBg.setCornerRadius(dp(22));
    pillBg.setColor(Color.parseColor("#EB161826"));
    pillBg.setStroke(dp(1), Color.parseColor("#38FFFFFF"));
    pillGroup.setBackground(pillBg);

    pillBadgeDot = new View(appContext);
    GradientDrawable dotBg = new GradientDrawable();
    dotBg.setShape(GradientDrawable.OVAL);
    dotBg.setColor(Color.parseColor("#F43F5E"));
    pillBadgeDot.setBackground(dotBg);
    LinearLayout.LayoutParams dotLp = new LinearLayout.LayoutParams(dp(10), dp(10));
    dotLp.setMarginEnd(dp(9));
    pillGroup.addView(pillBadgeDot, dotLp);

    LinearLayout textCol = new LinearLayout(appContext);
    textCol.setOrientation(LinearLayout.VERTICAL);
    LinearLayout.LayoutParams textColLp = new LinearLayout.LayoutParams(
      LinearLayout.LayoutParams.WRAP_CONTENT,
      LinearLayout.LayoutParams.WRAP_CONTENT
    );
    textColLp.setMarginEnd(dp(10));

    pillTitle = new TextView(appContext);
    pillTitle.setTextColor(Color.WHITE);
    pillTitle.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
    pillTitle.setTypeface(Typeface.DEFAULT_BOLD);
    pillTitle.setSingleLine(true);
    pillTitle.setEllipsize(TextUtils.TruncateAt.END);
    pillTitle.setMaxWidth(dp(210));
    textCol.addView(pillTitle);

    pillSubtitle = new TextView(appContext);
    pillSubtitle.setTextColor(Color.parseColor("#B8FFFFFF"));
    pillSubtitle.setTextSize(TypedValue.COMPLEX_UNIT_SP, 10.5f);
    pillSubtitle.setSingleLine(true);
    pillSubtitle.setEllipsize(TextUtils.TruncateAt.END);
    pillSubtitle.setMaxWidth(dp(210));
    textCol.addView(pillSubtitle);

    pillGroup.addView(textCol, textColLp);

    pillCloseBtn = new TextView(appContext);
    GradientDrawable pillCloseBg = new GradientDrawable();
    pillCloseBg.setShape(GradientDrawable.OVAL);
    pillCloseBg.setColor(Color.parseColor("#26FFFFFF"));
    pillCloseBtn.setBackground(pillCloseBg);
    pillCloseBtn.setText("×");
    pillCloseBtn.setTextColor(Color.WHITE);
    pillCloseBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
    pillCloseBtn.setGravity(Gravity.CENTER);
    LinearLayout.LayoutParams pillCloseLp = new LinearLayout.LayoutParams(dp(26), dp(26));
    pillCloseBtn.setOnClickListener(v -> {
      if ("listening".equals(currentState)) {
        callback.onAction("stop");
      } else {
        callback.onAction("dismissPill");
      }
    });
    pillGroup.addView(pillCloseBtn, pillCloseLp);

    attachDragAndTap(pillGroup, () -> {
      if ("listening".equals(currentState)) {
        callback.onAction("stop");
      } else if ("result".equals(currentState)) {
        callback.onAction("openResult");
      } else {
        callback.onAction("start");
      }
    });

    pillGroup.setVisibility(View.GONE);
    rootContainer.addView(pillGroup);
  }

  private void applyState(String state, String title, String subtitle) {
    currentState = state;
    if ("idle".equals(state)) {
      stopPulse();
      if (orbGroup != null) orbGroup.setVisibility(View.VISIBLE);
      if (pillGroup != null) pillGroup.setVisibility(View.GONE);
      snapToEdge();
      return;
    }

    if (orbGroup != null) orbGroup.setVisibility(View.GONE);
    if (pillGroup != null) pillGroup.setVisibility(View.VISIBLE);

    if (pillTitle != null) {
      pillTitle.setText(title.isEmpty() ? "正在内录识曲…" : title);
    }
    if (pillSubtitle != null) {
      if (subtitle.isEmpty()) {
        pillSubtitle.setVisibility(View.GONE);
      } else {
        pillSubtitle.setVisibility(View.VISIBLE);
        pillSubtitle.setText(subtitle);
      }
    }

    if (pillBadgeDot != null) {
      GradientDrawable dotBg = new GradientDrawable();
      dotBg.setShape(GradientDrawable.OVAL);
      if ("result".equals(state)) {
        dotBg.setColor(Color.parseColor("#34D399"));
        stopPulse();
      } else if ("listening".equals(state)) {
        dotBg.setColor(Color.parseColor("#F43F5E"));
        startPulse(pillBadgeDot);
      } else {
        dotBg.setColor(Color.parseColor("#F59E0B"));
        stopPulse();
      }
      pillBadgeDot.setBackground(dotBg);
    }

    keepInsideScreenBounds();
  }

  private void startPulse(View target) {
    stopPulse();
    pulseAnimator = ObjectAnimator.ofFloat(target, View.ALPHA, 1f, 0.25f, 1f);
    pulseAnimator.setDuration(900);
    pulseAnimator.setRepeatCount(ValueAnimator.INFINITE);
    pulseAnimator.start();
  }

  private void stopPulse() {
    if (pulseAnimator != null) {
      pulseAnimator.cancel();
      pulseAnimator = null;
    }
    if (pillBadgeDot != null) {
      pillBadgeDot.setAlpha(1f);
    }
  }

  private void attachDragAndTap(View target, Runnable onTap) {
    final int slop = dp(8);
    target.setOnTouchListener((v, event) -> {
      if (windowParams == null || windowManager == null || rootContainer == null) return false;
      switch (event.getAction()) {
        case MotionEvent.ACTION_DOWN:
          touchStartX = windowParams.x;
          touchStartY = windowParams.y;
          rawStartX = event.getRawX();
          rawStartY = event.getRawY();
          moved = false;
          return true;
        case MotionEvent.ACTION_MOVE: {
          float dx = event.getRawX() - rawStartX;
          float dy = event.getRawY() - rawStartY;
          if (!moved && (Math.abs(dx) > slop || Math.abs(dy) > slop)) {
            moved = true;
          }
          if (moved) {
            DisplayMetrics dm = appContext.getResources().getDisplayMetrics();
            int nextX = Math.max(0, Math.min(dm.widthPixels - dp(56), touchStartX + (int) dx));
            int nextY = Math.max(dp(40), Math.min(dm.heightPixels - dp(120), touchStartY + (int) dy));
            windowParams.x = nextX;
            windowParams.y = nextY;
            try {
              windowManager.updateViewLayout(rootContainer, windowParams);
            } catch (Exception ignored) {
            }
          }
          return true;
        }
        case MotionEvent.ACTION_UP:
          if (!moved) {
            onTap.run();
          } else if ("idle".equals(currentState)) {
            snapToEdge();
          }
          return true;
        default:
          return false;
      }
    });
  }

  private void snapToEdge() {
    if (windowParams == null || windowManager == null || rootContainer == null) return;
    DisplayMetrics dm = appContext.getResources().getDisplayMetrics();
    int margin = dp(10);
    int mid = dm.widthPixels / 2;
    windowParams.x = (windowParams.x + dp(30) < mid) ? margin : Math.max(margin, dm.widthPixels - dp(66));
    try {
      windowManager.updateViewLayout(rootContainer, windowParams);
    } catch (Exception ignored) {
    }
  }

  private void keepInsideScreenBounds() {
    if (windowParams == null || windowManager == null || rootContainer == null) return;
    DisplayMetrics dm = appContext.getResources().getDisplayMetrics();
    int pillEstimatedW = dp(286);
    if (windowParams.x + pillEstimatedW > dm.widthPixels - dp(10)) {
      windowParams.x = Math.max(dp(10), dm.widthPixels - pillEstimatedW - dp(10));
    }
    try {
      windowManager.updateViewLayout(rootContainer, windowParams);
    } catch (Exception ignored) {
    }
  }

  private int dp(int value) {
    return Math.round(TypedValue.applyDimension(
      TypedValue.COMPLEX_UNIT_DIP,
      value,
      appContext.getResources().getDisplayMetrics()
    ));
  }
}
