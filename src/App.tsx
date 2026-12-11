import React, { useState, useEffect } from 'react';
import { BrowserRouter, Routes, Route, useNavigate, useLocation } from 'react-router-dom';
import { App as CapacitorApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import Layout from './components/Layout';
import PinScreen from './pages/PinScreen';
import Dashboard from './pages/Dashboard';
import AddTransaction from './pages/AddTransaction';
import Transactions from './pages/Transactions';
import Reports from './pages/Reports';
import Settings from './pages/Settings';
import Help from './pages/Help';
import SyncSmallPhone from './pages/SyncSmallPhone';
import TransactionDetail from './pages/TransactionDetail';
import Subscription from './pages/Subscription';
import PrivacyPolicy from './pages/PrivacyPolicy';
import TermsAndConditions from './pages/TermsAndConditions';
import { InterstitialAdController } from './lib/ads/InterstitialAdController';
import { ThemeProvider } from './context/ThemeContext';
import { AdProvider } from './context/AdContext';
import InterstitialAdModal from './components/ads/InterstitialAdModal';
import LimitModal from './components/LimitModal';
import { useInterstitialAd } from './hooks/useInterstitialAd';
import { useAccessControl } from './hooks/useAccessControl';
import { syncPendingSMS } from './lib/smsDetector';
import { db } from './lib/db';
import { AdManager } from './lib/ads/AdManager';

import { useAppUpdate } from './hooks/useAppUpdate';

function NativeBackButtonHandler() {
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    let backButtonHandle: any;

    const setup = async () => {
      if (!Capacitor.isNativePlatform()) return;

      backButtonHandle = await CapacitorApp.addListener('backButton', () => {
        if (location.pathname === '/' || location.pathname === '/dashboard') {
          CapacitorApp.exitApp();
        } else {
          navigate(-1);
        }
      });
    };

    setup();

    return () => {
      if (backButtonHandle) {
        backButtonHandle.remove();
      }
    };
  }, [location.pathname, navigate]);

  return null;
}

function AppContent() {
  const [isUnlocked, setIsUnlocked] = useState(false);
  const [showGlobalLimitModal, setShowGlobalLimitModal] = useState(false);
  const { showInterstitialModal, handleAdClosed } = useInterstitialAd();
  const { getAutoDetectAllowance, recordAutoDetectUsage, refresh } = useAccessControl();
  const accessRef = React.useRef({ getAutoDetectAllowance, recordAutoDetectUsage, refresh });
  accessRef.current = { getAutoDetectAllowance, recordAutoDetectUsage, refresh };

  useAppUpdate();

  useEffect(() => {
    let active = true;
    let pinBackHandle: any;
    let listenerHandle: any;

    const setupPinBack = async () => {
      if (!Capacitor.isNativePlatform() || isUnlocked) return;
      pinBackHandle = await CapacitorApp.addListener('backButton', () => {
        CapacitorApp.exitApp();
      });
      if (!active && pinBackHandle) pinBackHandle.remove();
    };
    setupPinBack();

    const runSync = async () => {
      if (!active || !isUnlocked) return;
      accessRef.current.refresh();
      try {
        await db.removeDuplicates();
      } catch (e) {
        console.error("Failed to remove duplicates:", e);
      }
      if (Capacitor.isNativePlatform()) {
        // Initialize ads if not already done
        AdManager.initialize();

        if (!active) return;
        const allowance = accessRef.current.getAutoDetectAllowance();
        const { count, limitReached } = await syncPendingSMS(allowance);
        if (active && count > 0) accessRef.current.recordAutoDetectUsage(count);
        if (active && limitReached) {
          setShowGlobalLimitModal(true);
        }
      }
    };

    // Sync any pending SMS once the user unlocks the app
    if (isUnlocked) {
      runSync();
    }

    // Listen for app foregrounding to sync again
    const setup = async () => {
      if (!Capacitor.isNativePlatform() || !active) return;
      
      listenerHandle = await CapacitorApp.addListener('appStateChange', ({ isActive }) => {
        if (isActive && isUnlocked) {
          runSync();
        }
      });
      if (!active && listenerHandle) listenerHandle.remove();
    };

    setup();

    return () => {
      active = false;
      if (listenerHandle) {
        listenerHandle.remove();
      }
      if (pinBackHandle) {
        pinBackHandle.remove();
      }
    };
  }, [isUnlocked]);

  return (
    <>
      <InterstitialAdModal isOpen={showInterstitialModal} onClose={handleAdClosed} />
      {!isUnlocked ? (
        <PinScreen onUnlock={() => setIsUnlocked(true)} />
      ) : (
        <BrowserRouter>
          <NativeBackButtonHandler />
          <Routes>
            <Route path="/" element={<Layout />}>
              <Route index element={<Dashboard />} />
              <Route path="transactions" element={<Transactions />} />
              <Route path="reports" element={<Reports />} />
              <Route path="settings" element={<Settings />} />
            </Route>
            <Route path="/add" element={<AddTransaction />} />
            <Route path="/help" element={<Help />} />
            <Route path="/sync-small-phone" element={<SyncSmallPhone />} />
            <Route path="/transaction/:id" element={<TransactionDetail />} />
            <Route path="/subscription" element={<Subscription />} />
            <Route path="/privacy" element={<PrivacyPolicy />} />
            <Route path="/terms" element={<TermsAndConditions />} />
          </Routes>
          {showGlobalLimitModal && (
            <LimitModal onClose={() => setShowGlobalLimitModal(false)} />
          )}
        </BrowserRouter>
      )}
    </>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <AdProvider>
        <AppContent />
      </AdProvider>
    </ThemeProvider>
  );
}
