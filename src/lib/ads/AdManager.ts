import { AdMob } from '@capacitor-community/admob';
import { Capacitor } from '@capacitor/core';
import { BillingManager } from '../BillingManager';
import { InterstitialAdController } from './InterstitialAdController';

export class AdManager {
  private static initPromise: Promise<void> | null = null;

  static canShowAds(): boolean {
    // Premium users (active subscription or daily pass) get an ad-free experience
    if (BillingManager.hasActiveSubscription() || BillingManager.hasActiveDailyPass()) {
      return false;
    }
    return true;
  }

  static async initialize(): Promise<void> {
    if (!this.canShowAds()) {
      console.log('AdManager: Premium user, skipping AdMob initialization');
      return;
    }

    if (this.initPromise) {
      return this.initPromise;
    }

    if (Capacitor.isNativePlatform()) {
      this.initPromise = (async () => {
        try {
          console.log('AdManager: Initializing Google AdMob SDK...');
          await AdMob.initialize();
          InterstitialAdController.preload();
        } catch (e) {
          this.initPromise = null;
          console.error('AdManager: AdMob initialization failed', e);
        }
      })();
      return this.initPromise;
    } else {
      console.log('AdManager: Web environment, skipping native AdMob initialization');
      InterstitialAdController.preload();
    }
  }
}
