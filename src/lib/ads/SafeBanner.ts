import { registerPlugin } from '@capacitor/core';
import type { PluginListenerHandle } from '@capacitor/core';

export interface BannerSizeInfo {
  widthDp: number;
  heightDp: number;
  widthPx: number;
  heightPx: number;
}

export interface SlotBoundsOptions {
  leftCss: number;
  topCss: number;
  widthCss: number;
  heightCss: number;
  viewportWidthCss: number;
  viewportHeightCss: number;
  visible: boolean;
}

export interface SafeBannerPlugin {
  loadAndShowBanner(options: {
    adId: string;
    maxWidthDp?: number;
    isTesting?: boolean;
  }): Promise<BannerSizeInfo>;
  updateSlotBounds(options: SlotBoundsOptions): Promise<void>;
  hideBanner(): Promise<void>;
  removeBanner(): Promise<void>;
  addListener(
    eventName: 'bannerSizeChanged',
    listenerFunc: (info: BannerSizeInfo) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'bannerLoaded',
    listenerFunc: () => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'bannerFailedToLoad',
    listenerFunc: (err: { code: number; message: string }) => void
  ): Promise<PluginListenerHandle>;
}

export const SafeBanner = registerPlugin<SafeBannerPlugin>('SafeBanner');
