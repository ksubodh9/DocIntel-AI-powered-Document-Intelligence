import * as LocalAuthentication from 'expo-local-authentication';
import * as SecureStore from 'expo-secure-store';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';

import { config } from '../lib/config';
import { lockOnLaunch, lockOnResume } from '../lib/lockPolicy';

const SETTING_KEY = 'app_lock_enabled';

interface AppLockValue {
  ready: boolean;
  locked: boolean;
  enabled: boolean;
  canAuthenticate: boolean;
  unlock: () => Promise<boolean>;
  setEnabled: (on: boolean) => Promise<void>;
}

const AppLockContext = createContext<AppLockValue | null>(null);

// Health and identity documents: the lock is on by default whenever the
// device has a fingerprint, face or screen lock set up.
export function AppLockProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [locked, setLocked] = useState(false);
  const [enabled, setEnabledState] = useState(true);
  const [canAuthenticate, setCanAuthenticate] = useState(false);
  const backgroundedAt = useRef<number | null>(null);
  const authenticating = useRef(false);

  useEffect(() => {
    (async () => {
      const [stored, enrolled] = await Promise.all([
        SecureStore.getItemAsync(SETTING_KEY).catch(() => null),
        LocalAuthentication.isEnrolledAsync().catch(() => false),
      ]);
      const on = stored !== 'false';
      setEnabledState(on);
      setCanAuthenticate(enrolled);
      setLocked(lockOnLaunch({ enabled: on, canAuthenticate: enrolled }));
      setReady(true);
    })();
  }, []);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      // The system auth prompt itself backgrounds the app on some devices.
      if (authenticating.current) return;
      if (state === 'background') {
        backgroundedAt.current = Date.now();
      } else if (state === 'active') {
        if (lockOnResume({ enabled, canAuthenticate, backgroundedAt: backgroundedAt.current }, Date.now(), config.lockAfterMs)) {
          setLocked(true);
        }
        backgroundedAt.current = null;
      }
    });
    return () => sub.remove();
  }, [enabled, canAuthenticate]);

  const unlock = useCallback(async () => {
    if (authenticating.current) return false;
    authenticating.current = true;
    try {
      const result = await LocalAuthentication.authenticateAsync({
        promptMessage: 'Unlock DocIntel',
        cancelLabel: 'Cancel',
        disableDeviceFallback: false, // allow PIN/pattern when biometrics fail
      });
      if (result.success) setLocked(false);
      return result.success;
    } finally {
      authenticating.current = false;
    }
  }, []);

  const setEnabled = useCallback(async (on: boolean) => {
    if (!on) {
      // Turning protection off needs the owner's confirmation.
      const result = await LocalAuthentication.authenticateAsync({ promptMessage: 'Confirm to turn off app lock' });
      if (!result.success) return;
    }
    await SecureStore.setItemAsync(SETTING_KEY, on ? 'true' : 'false');
    setEnabledState(on);
  }, []);

  const value = useMemo(
    () => ({ ready, locked, enabled, canAuthenticate, unlock, setEnabled }),
    [ready, locked, enabled, canAuthenticate, unlock, setEnabled],
  );
  return <AppLockContext.Provider value={value}>{children}</AppLockContext.Provider>;
}

export function useAppLock(): AppLockValue {
  const v = useContext(AppLockContext);
  if (!v) throw new Error('useAppLock must be used inside AppLockProvider');
  return v;
}
