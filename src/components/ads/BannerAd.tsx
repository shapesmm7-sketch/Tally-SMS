import React, { useEffect, useRef, useState, useCallback } from 'react';
import { useAccessControl } from '../../hooks/useAccessControl';
import { BannerAdController } from '../../lib/ads/BannerAdController';
import { AdManager } from '../../lib/ads/AdManager';
import { SafeBanner } from '../../lib/ads/SafeBanner';
import { Capacitor, PluginListenerHandle } from '@capacitor/core';

export default function BannerAd() {
  const { isPremium } = useAccessControl();
  const outerRef = useRef<HTMLDivElement | null>(null);
  const slotRef = useRef<HTMLDivElement | null>(null);
  const [isLoaded, setIsLoaded] = useState(false);
  const [reservedHeightCss, setReservedHeightCss] = useState(0);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const lastLoadedWidthRef = useRef(0);
  const requestGenRef = useRef(0);

  const isNative = Capacitor.isNativePlatform();

  const syncSlotBounds = useCallback(
    (heightOverride?: number, modalOverride?: boolean) => {
      if (!isNative) return;
      const slot = slotRef.current;
      const effectiveHeight = heightOverride ?? reservedHeightCss;
      const effectiveModal = modalOverride ?? isModalOpen;

      if (!slot || effectiveHeight <= 0 || effectiveModal || isPremium) {
        SafeBanner.updateSlotBounds({
          leftCss: 0,
          topCss: 0,
          widthCss: 0,
          heightCss: 0,
          viewportWidthCss: window.innerWidth,
          viewportHeightCss: window.innerHeight,
          visible: false,
        }).catch(() => {});
        return;
      }

      const rect = slot.getBoundingClientRect();
      SafeBanner.updateSlotBounds({
        leftCss: rect.left,
        topCss: rect.top,
        widthCss: rect.width,
        heightCss: rect.height,
        viewportWidthCss: window.innerWidth,
        viewportHeightCss: window.innerHeight,
        visible: rect.width > 0 && rect.height > 0,
      }).catch(() => {});
    },
    [isNative, reservedHeightCss, isModalOpen, isPremium]
  );

  // Detect any open modal overlay so the native banner never draws over modal UI or backdrops
  useEffect(() => {
    if (!isNative) return;

    const checkModals = () => {
      const hasModal = Boolean(document.querySelector('.fixed.inset-0'));
      setIsModalOpen((prev) => (prev !== hasModal ? hasModal : prev));
    };

    checkModals();
    const rootEl = document.getElementById('root') || document.body;
    const observer = new MutationObserver(checkModals);
    observer.observe(rootEl, { childList: true, subtree: true });

    return () => observer.disconnect();
  }, [isNative]);

  // Sync slot coordinates whenever height, modal state, viewport, or orientation changes
  useEffect(() => {
    if (!isNative) return;

    const rafId = requestAnimationFrame(() => syncSlotBounds());
    const handleResize = () => {
      requestAnimationFrame(() => syncSlotBounds());
    };

    window.addEventListener('resize', handleResize);
    window.visualViewport?.addEventListener('resize', handleResize);
    window.visualViewport?.addEventListener('scroll', handleResize);

    let slotObserver: ResizeObserver | null = null;
    if (slotRef.current && typeof ResizeObserver !== 'undefined') {
      slotObserver = new ResizeObserver(handleResize);
      slotObserver.observe(slotRef.current);
    }

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', handleResize);
      window.visualViewport?.removeEventListener('resize', handleResize);
      window.visualViewport?.removeEventListener('scroll', handleResize);
      slotObserver?.disconnect();
    };
  }, [isNative, syncSlotBounds]);

  // Native AdMob banner lifecycle
  useEffect(() => {
    if (isPremium) {
      setIsLoaded(false);
      setReservedHeightCss(0);
      if (isNative) {
        SafeBanner.removeBanner().catch(() => {});
      }
      return;
    }

    if (!isNative) {
      setIsLoaded(true);
      return;
    }

    let cancelled = false;
    const gen = ++requestGenRef.current;
    const listeners: PluginListenerHandle[] = [];
    let reloadTimer: ReturnType<typeof setTimeout> | null = null;

    const loadBannerForCurrentWidth = async () => {
      if (cancelled || gen !== requestGenRef.current) return;
      const containerWidth = Math.floor(
        outerRef.current?.clientWidth || Math.min(window.innerWidth, 448)
      );
      if (containerWidth <= 0) return;

      lastLoadedWidthRef.current = containerWidth;
      await AdManager.initialize();
      if (cancelled || gen !== requestGenRef.current) return;

      try {
        await SafeBanner.loadAndShowBanner({
          adId: BannerAdController.getAdUnitId(),
          maxWidthDp: containerWidth,
          isTesting: false,
        });
      } catch (e) {
        console.error('Failed to load native banner', e);
        if (!cancelled && gen === requestGenRef.current) {
          setIsLoaded(false);
          setReservedHeightCss(0);
        }
      }
    };

    const setup = async () => {
      const sizeListener = await SafeBanner.addListener('bannerSizeChanged', (info) => {
        if (cancelled || gen !== requestGenRef.current) return;
        const dpr = window.devicePixelRatio || 1;
        const nextHeightCss =
          info.heightPx > 0
            ? Math.ceil(info.heightPx / dpr)
            : info.heightDp > 0
              ? Math.ceil(info.heightDp)
              : 0;
        setReservedHeightCss(nextHeightCss);
        requestAnimationFrame(() => syncSlotBounds(nextHeightCss));
      });
      listeners.push(sizeListener);

      const loadedListener = await SafeBanner.addListener('bannerLoaded', () => {
        if (cancelled || gen !== requestGenRef.current) return;
        setIsLoaded(true);
        requestAnimationFrame(() => syncSlotBounds());
      });
      listeners.push(loadedListener);

      const failListener = await SafeBanner.addListener('bannerFailedToLoad', () => {
        if (cancelled || gen !== requestGenRef.current) return;
        setIsLoaded(false);
        setReservedHeightCss(0);
      });
      listeners.push(failListener);

      if (!cancelled) {
        await loadBannerForCurrentWidth();
      }
    };

    setup();

    let widthObserver: ResizeObserver | null = null;
    if (outerRef.current && typeof ResizeObserver !== 'undefined') {
      widthObserver = new ResizeObserver(() => {
        if (cancelled || gen !== requestGenRef.current) return;
        const nextWidth = Math.floor(outerRef.current?.clientWidth || 0);
        if (
          nextWidth > 0 &&
          lastLoadedWidthRef.current > 0 &&
          Math.abs(nextWidth - lastLoadedWidthRef.current) >= 16
        ) {
          if (reloadTimer) clearTimeout(reloadTimer);
          reloadTimer = setTimeout(() => {
            loadBannerForCurrentWidth();
          }, 200);
        }
      });
      widthObserver.observe(outerRef.current);
    }

    return () => {
      cancelled = true;
      if (reloadTimer) clearTimeout(reloadTimer);
      widthObserver?.disconnect();
      listeners.forEach((l) => l.remove().catch(() => {}));
      SafeBanner.removeBanner().catch(() => {});
      setIsLoaded(false);
      setReservedHeightCss(0);
    };
  }, [isPremium, isNative]);

  if (isPremium) return null;

  if (isNative) {
    const isVisible = isLoaded && reservedHeightCss > 0 && !isModalOpen;
    return (
      <div
        ref={outerRef}
        className={
          isVisible
            ? 'w-full bg-white dark:bg-gray-900 border-t border-gray-200 dark:border-gray-800 flex items-center justify-center shrink-0 py-[2px] transition-colors'
            : 'w-full h-0 overflow-hidden shrink-0'
        }
        aria-hidden="true"
      >
        <div
          ref={slotRef}
          className="w-full flex items-center justify-center"
          style={{ height: isVisible ? `${reservedHeightCss}px` : '0px' }}
        />
      </div>
    );
  }

  return (
    <div className="w-full bg-gray-100 dark:bg-gray-900 border-t border-gray-200 dark:border-gray-800 flex flex-col items-center justify-center shrink-0 z-40 py-2 transition-colors">
      <span className="text-[10px] text-gray-400 dark:text-gray-500 uppercase tracking-wider mb-1">
        Advertisement
      </span>
      {isLoaded ? (
        <div className="w-[320px] max-w-full h-[50px] bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-700 flex items-center justify-center shadow-sm transition-colors">
          <span className="text-gray-500 dark:text-gray-400 font-medium text-sm">
            Google AdMob Banner
          </span>
        </div>
      ) : (
        <div className="w-[320px] max-w-full h-[50px] bg-gray-200 dark:bg-gray-800 animate-pulse flex items-center justify-center transition-colors">
          <span className="text-gray-400 dark:text-gray-500 text-sm">
            Loading Ad...
          </span>
        </div>
      )}
    </div>
  );
}
