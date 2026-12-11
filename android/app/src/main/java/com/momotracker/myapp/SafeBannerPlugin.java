package com.momotracker.myapp;

import android.app.Activity;
import android.content.Context;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.ViewParent;
import android.webkit.WebView;
import android.widget.FrameLayout;
import androidx.annotation.NonNull;
import androidx.coordinatorlayout.widget.CoordinatorLayout;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.ads.AdListener;
import com.google.android.gms.ads.AdRequest;
import com.google.android.gms.ads.AdSize;
import com.google.android.gms.ads.AdView;
import com.google.android.gms.ads.LoadAdError;
import com.google.android.gms.ads.MobileAds;
import java.lang.ref.WeakReference;

@CapacitorPlugin(name = "SafeBanner")
public class SafeBannerPlugin extends Plugin {

    private static volatile boolean sImeVisible = false;
    private static WeakReference<SafeBannerPlugin> sActiveInstance = new WeakReference<>(null);

    private FrameLayout mBannerContainer;
    private AdView mAdView;
    private boolean mIsAdLoaded = false;
    private boolean mIsDestroyed = false;

    private int mAdWidthPx = 0;
    private int mAdHeightPx = 0;
    private int mLastEmittedWidthPx = -1;
    private int mLastEmittedHeightPx = -1;

    private double mSlotLeftCss = 0;
    private double mSlotTopCss = 0;
    private double mSlotWidthCss = 0;
    private double mSlotHeightCss = 0;
    private double mViewportWidthCss = 0;
    private double mViewportHeightCss = 0;
    private boolean mSlotVisible = false;

    public static void setImeVisible(boolean imeVisible) {
        if (sImeVisible == imeVisible) {
            return;
        }
        sImeVisible = imeVisible;
        SafeBannerPlugin instance = sActiveInstance.get();
        if (instance != null) {
            Activity activity = instance.getActivity();
            if (activity != null) {
                activity.runOnUiThread(instance::applyLayoutAndVisibility);
            }
        }
    }

    @Override
    public void load() {
        super.load();
        sActiveInstance = new WeakReference<>(this);
        mIsDestroyed = false;
    }

    @PluginMethod
    public void loadAndShowBanner(final PluginCall call) {
        final String adId = call.getString("adId");
        if (adId == null || adId.trim().isEmpty()) {
            call.reject("adId is required");
            return;
        }

        final int requestedMaxWidthDp = call.getInt("maxWidthDp", 0);
        final boolean isTesting = call.getBoolean("isTesting", false);
        final String unitId = isTesting ? "ca-app-pub-3940256099942544/6300978111" : adId;

        final Activity activity = getActivity();
        final WebView webView = getBridge() != null ? getBridge().getWebView() : null;
        if (activity == null || webView == null) {
            call.reject("Activity or WebView unavailable");
            return;
        }

        activity.runOnUiThread(() -> {
            try {
                MobileAds.initialize(getContext());
                destroyAdViewInternal();

                Context context = getContext();
                float density = context.getResources().getDisplayMetrics().density;
                int containerWidthPx = webView.getWidth() > 0
                    ? webView.getWidth()
                    : context.getResources().getDisplayMetrics().widthPixels;
                int maxContainerWidthDp = Math.max(200, (int) Math.floor(containerWidthPx / density));
                int targetWidthDp = requestedMaxWidthDp > 0
                    ? Math.min(requestedMaxWidthDp, maxContainerWidthDp)
                    : maxContainerWidthDp;
                targetWidthDp = Math.max(200, targetWidthDp);

                AdSize adSize = AdSize.getCurrentOrientationAnchoredAdaptiveBannerAdSize(context, targetWidthDp);
                if (adSize.getWidth() <= 0 || adSize.getHeight() <= 0) {
                    adSize = AdSize.BANNER;
                }

                ensureContainerAttached(webView);

                final AdView currentAdView = new AdView(context);
                mAdView = currentAdView;
                currentAdView.setAdUnitId(unitId);
                currentAdView.setAdSize(adSize);
                mAdWidthPx = adSize.getWidthInPixels(context);
                mAdHeightPx = adSize.getHeightInPixels(context);
                mIsAdLoaded = false;
                mLastEmittedWidthPx = -1;
                mLastEmittedHeightPx = -1;

                mBannerContainer.setVisibility(View.GONE);
                FrameLayout.LayoutParams adParams = new FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.WRAP_CONTENT,
                    FrameLayout.LayoutParams.WRAP_CONTENT,
                    Gravity.CENTER
                );
                mBannerContainer.addView(currentAdView, adParams);

                currentAdView.addOnLayoutChangeListener((v, left, top, right, bottom, oldLeft, oldTop, oldRight, oldBottom) -> {
                    if (!mIsAdLoaded || mAdView != currentAdView) return;
                    int measuredW = right - left;
                    int measuredH = bottom - top;
                    if (measuredW > 0 && measuredH > 0) {
                        AdSize currentSize = currentAdView.getAdSize();
                        int targetW = currentSize != null ? Math.max(measuredW, currentSize.getWidthInPixels(context)) : measuredW;
                        int targetH = currentSize != null ? Math.max(measuredH, currentSize.getHeightInPixels(context)) : measuredH;
                        if (targetW != mAdWidthPx || targetH != mAdHeightPx) {
                            mAdWidthPx = targetW;
                            mAdHeightPx = targetH;
                            emitSizeChanged(
                                currentSize != null ? currentSize.getWidth() : Math.round(targetW / density),
                                currentSize != null ? currentSize.getHeight() : Math.round(targetH / density),
                                targetW,
                                targetH
                            );
                            applyLayoutAndVisibility();
                        }
                    }
                });

                currentAdView.setAdListener(new AdListener() {
                    @Override
                    public void onAdLoaded() {
                        if (mIsDestroyed || mAdView != currentAdView) return;
                        mIsAdLoaded = true;
                        AdSize loadedSize = currentAdView.getAdSize();
                        int wDp = loadedSize != null ? loadedSize.getWidth() : targetWidthDp;
                        int hDp = loadedSize != null ? loadedSize.getHeight() : 50;
                        mAdWidthPx = loadedSize != null ? loadedSize.getWidthInPixels(context) : Math.round(wDp * density);
                        mAdHeightPx = loadedSize != null ? loadedSize.getHeightInPixels(context) : Math.round(hDp * density);

                        emitSizeChanged(wDp, hDp, mAdWidthPx, mAdHeightPx);
                        notifyListeners("bannerLoaded", new JSObject());
                        applyLayoutAndVisibility();
                    }

                    @Override
                    public void onAdFailedToLoad(@NonNull LoadAdError adError) {
                        if (mAdView != currentAdView) return;
                        mIsAdLoaded = false;
                        destroyAdViewInternal();
                        emitSizeChanged(0, 0, 0, 0);
                        JSObject errorObj = new JSObject();
                        errorObj.put("code", adError.getCode());
                        errorObj.put("message", adError.getMessage());
                        notifyListeners("bannerFailedToLoad", errorObj);
                    }

                    @Override
                    public void onAdOpened() {
                        if (mAdView != currentAdView) return;
                        notifyListeners("bannerOpened", new JSObject());
                    }

                    @Override
                    public void onAdClosed() {
                        if (mAdView != currentAdView) return;
                        notifyListeners("bannerClosed", new JSObject());
                    }

                    @Override
                    public void onAdImpression() {
                        if (mAdView != currentAdView) return;
                        notifyListeners("bannerImpression", new JSObject());
                    }
                });

                AdRequest adRequest = new AdRequest.Builder().build();
                currentAdView.loadAd(adRequest);

                JSObject initial = new JSObject();
                initial.put("widthDp", adSize.getWidth());
                initial.put("heightDp", adSize.getHeight());
                initial.put("widthPx", mAdWidthPx);
                initial.put("heightPx", mAdHeightPx);
                call.resolve(initial);
            } catch (Exception ex) {
                call.reject("Failed to load banner: " + ex.getLocalizedMessage(), ex);
            }
        });
    }

    @PluginMethod
    public void updateSlotBounds(final PluginCall call) {
        mSlotLeftCss = call.getDouble("leftCss", 0.0);
        mSlotTopCss = call.getDouble("topCss", 0.0);
        mSlotWidthCss = call.getDouble("widthCss", 0.0);
        mSlotHeightCss = call.getDouble("heightCss", 0.0);
        mViewportWidthCss = call.getDouble("viewportWidthCss", 0.0);
        mViewportHeightCss = call.getDouble("viewportHeightCss", 0.0);
        mSlotVisible = call.getBoolean("visible", false);

        Activity activity = getActivity();
        if (activity != null) {
            activity.runOnUiThread(() -> {
                applyLayoutAndVisibility();
                call.resolve();
            });
        } else {
            call.resolve();
        }
    }

    @PluginMethod
    public void hideBanner(final PluginCall call) {
        mSlotVisible = false;
        Activity activity = getActivity();
        if (activity != null) {
            activity.runOnUiThread(() -> {
                if (mBannerContainer != null) {
                    mBannerContainer.setVisibility(View.GONE);
                }
                if (mAdView != null) {
                    mAdView.pause();
                }
                call.resolve();
            });
        } else {
            call.resolve();
        }
    }

    @PluginMethod
    public void removeBanner(final PluginCall call) {
        mSlotVisible = false;
        Activity activity = getActivity();
        if (activity != null) {
            activity.runOnUiThread(() -> {
                destroyAdViewInternal();
                emitSizeChanged(0, 0, 0, 0);
                call.resolve();
            });
        } else {
            call.resolve();
        }
    }

    @Override
    protected void handleOnPause() {
        super.handleOnPause();
        if (mAdView != null) {
            mAdView.pause();
        }
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        if (mAdView != null) {
            mAdView.resume();
        }
        applyLayoutAndVisibility();
    }

    @Override
    protected void handleOnDestroy() {
        mIsDestroyed = true;
        destroyAdViewInternal();
        super.handleOnDestroy();
    }

    private void ensureContainerAttached(WebView webView) {
        ViewParent parent = webView.getParent();
        if (!(parent instanceof ViewGroup)) {
            return;
        }
        ViewGroup rootContainer = (ViewGroup) parent;

        if (mBannerContainer == null) {
            mBannerContainer = new FrameLayout(getContext());
            mBannerContainer.setClipChildren(true);
            mBannerContainer.setClipToPadding(true);
            mBannerContainer.setLayoutDirection(View.LAYOUT_DIRECTION_LTR);
            mBannerContainer.setVisibility(View.GONE);
        }

        if (mBannerContainer.getParent() != rootContainer) {
            if (mBannerContainer.getParent() instanceof ViewGroup) {
                ((ViewGroup) mBannerContainer.getParent()).removeView(mBannerContainer);
            }
            CoordinatorLayout.LayoutParams params = new CoordinatorLayout.LayoutParams(0, 0);
            params.gravity = Gravity.TOP | Gravity.LEFT;
            rootContainer.addView(mBannerContainer, params);
        }
    }

    private void destroyAdViewInternal() {
        mIsAdLoaded = false;
        mAdWidthPx = 0;
        mAdHeightPx = 0;
        if (mBannerContainer != null) {
            mBannerContainer.setVisibility(View.GONE);
            mBannerContainer.removeAllViews();
        }
        if (mAdView != null) {
            try {
                mAdView.destroy();
            } catch (Exception ignored) {}
            mAdView = null;
        }
    }

    private void emitSizeChanged(int widthDp, int heightDp, int widthPx, int heightPx) {
        if (widthPx == mLastEmittedWidthPx && heightPx == mLastEmittedHeightPx) {
            return;
        }
        mLastEmittedWidthPx = widthPx;
        mLastEmittedHeightPx = heightPx;
        JSObject sizeInfo = new JSObject();
        sizeInfo.put("widthDp", widthDp);
        sizeInfo.put("heightDp", heightDp);
        sizeInfo.put("widthPx", widthPx);
        sizeInfo.put("heightPx", heightPx);
        notifyListeners("bannerSizeChanged", sizeInfo);
    }

    private void applyLayoutAndVisibility() {
        if (mBannerContainer == null) return;

        WebView webView = getBridge() != null ? getBridge().getWebView() : null;
        if (
            mIsDestroyed ||
            !mIsAdLoaded ||
            mAdView == null ||
            !mSlotVisible ||
            sImeVisible ||
            webView == null ||
            mSlotWidthCss <= 0 ||
            mSlotHeightCss <= 0 ||
            mViewportWidthCss <= 0 ||
            mViewportHeightCss <= 0 ||
            webView.getWidth() <= 0 ||
            webView.getHeight() <= 0
        ) {
            mBannerContainer.setVisibility(View.GONE);
            if (mAdView != null) {
                mAdView.pause();
            }
            return;
        }

        float scaleX = webView.getWidth() / (float) mViewportWidthCss;
        float scaleY = webView.getHeight() / (float) mViewportHeightCss;

        int leftPx = Math.max(0, Math.round((float) (mSlotLeftCss * scaleX)));
        int topPx = Math.max(0, Math.round((float) (mSlotTopCss * scaleY)));
        int boxWidthPx = Math.round((float) (mSlotWidthCss * scaleX));
        int boxHeightPx = Math.round((float) (mSlotHeightCss * scaleY));

        if (leftPx + boxWidthPx > webView.getWidth()) {
            boxWidthPx = Math.max(0, webView.getWidth() - leftPx);
        }
        if (topPx + boxHeightPx > webView.getHeight()) {
            boxHeightPx = Math.max(0, webView.getHeight() - topPx);
        }

        // Only display when the reserved container strictly fits the loaded banner height
        if (mAdHeightPx <= 0 || boxWidthPx < mAdWidthPx - 2 || boxHeightPx < mAdHeightPx - 2) {
            mBannerContainer.setVisibility(View.GONE);
            return;
        }

        ViewGroup.LayoutParams rawParams = mBannerContainer.getLayoutParams();
        CoordinatorLayout.LayoutParams params;
        if (rawParams instanceof CoordinatorLayout.LayoutParams) {
            params = (CoordinatorLayout.LayoutParams) rawParams;
        } else {
            params = new CoordinatorLayout.LayoutParams(boxWidthPx, boxHeightPx);
        }

        params.width = boxWidthPx;
        params.height = boxHeightPx;
        params.gravity = Gravity.TOP | Gravity.LEFT;
        params.leftMargin = leftPx;
        params.topMargin = topPx;

        mBannerContainer.setLayoutParams(params);
        mBannerContainer.setVisibility(View.VISIBLE);
        mAdView.resume();
    }
}
