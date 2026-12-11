import { useState, useEffect, useCallback } from 'react';
import { UsageLimiter } from '../lib/UsageLimiter';
import { BillingManager } from '../lib/BillingManager';

function readAccessSnapshot() {
  UsageLimiter.initializeTrial();
  const isTrial = UsageLimiter.isTrialActive();
  const daysLeft = UsageLimiter.getDaysUntilTrialEnds();
  const isPremium = BillingManager.hasActiveSubscription() || BillingManager.hasActiveDailyPass();
  const autoDetectUsage = UsageLimiter.getDailyUsage('autodetect');
  const manualScanUsage = UsageLimiter.getDailyUsage('manualscan');
  return { isTrial, daysLeft, isPremium, autoDetectUsage, manualScanUsage };
}

export function useAccessControl() {
  const [snapshot, setSnapshot] = useState(() => readAccessSnapshot());

  const refresh = useCallback(() => {
    setSnapshot(readAccessSnapshot());
  }, []);

  useEffect(() => {
    refresh();

    // Refresh access control state periodically (e.g., midnight rollover or daily pass expiry)
    const interval = setInterval(refresh, 60000);
    return () => clearInterval(interval);
  }, [refresh]);

  const canProcessAutoDetectSms = useCallback(() => {
    const live = readAccessSnapshot();
    if (live.isPremium || live.isTrial) return true;
    return live.autoDetectUsage < UsageLimiter.DAILY_LIMIT;
  }, []);

  const getAutoDetectAllowance = useCallback(() => {
    const live = readAccessSnapshot();
    if (live.isPremium || live.isTrial) return Infinity;
    return Math.max(0, UsageLimiter.DAILY_LIMIT - live.autoDetectUsage);
  }, []);

  const canProcessManualScan = useCallback(() => {
    const live = readAccessSnapshot();
    if (live.isPremium || live.isTrial) return true;
    return live.manualScanUsage < UsageLimiter.DAILY_LIMIT;
  }, []);

  const getManualScanAllowance = useCallback(() => {
    const live = readAccessSnapshot();
    if (live.isPremium || live.isTrial) return Infinity;
    return Math.max(0, UsageLimiter.DAILY_LIMIT - live.manualScanUsage);
  }, []);

  const recordAutoDetectUsage = useCallback(
    (count: number = 1) => {
      const live = readAccessSnapshot();
      if (!live.isPremium && !live.isTrial && count > 0) {
        UsageLimiter.incrementUsage('autodetect', count);
      }
      refresh();
    },
    [refresh]
  );

  const recordManualScanUsage = useCallback(
    (count: number = 1) => {
      const live = readAccessSnapshot();
      if (!live.isPremium && !live.isTrial && count > 0) {
        UsageLimiter.incrementUsage('manualscan', count);
      }
      refresh();
    },
    [refresh]
  );

  return {
    isTrial: snapshot.isTrial,
    daysLeft: snapshot.daysLeft,
    isPremium: snapshot.isPremium,
    autoDetectUsage: snapshot.autoDetectUsage,
    manualScanUsage: snapshot.manualScanUsage,
    dailyLimit: UsageLimiter.DAILY_LIMIT,
    canProcessAutoDetectSms,
    getAutoDetectAllowance,
    canProcessManualScan,
    getManualScanAllowance,
    recordAutoDetectUsage,
    recordManualScanUsage,
    needsAdForPdf: !snapshot.isPremium && !snapshot.isTrial,
    refresh,
  };
}
