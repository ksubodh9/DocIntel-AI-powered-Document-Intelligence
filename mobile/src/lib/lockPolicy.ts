// Pure rules for when the app lock should engage. Kept separate from the
// React context so they can be tested directly.

export interface LockState {
  enabled: boolean;          // user setting
  canAuthenticate: boolean;  // device has biometrics or a screen lock enrolled
  backgroundedAt: number | null;
}

/** Lock on cold start whenever the lock is usable. */
export function lockOnLaunch(s: Pick<LockState, 'enabled' | 'canAuthenticate'>): boolean {
  return s.enabled && s.canAuthenticate;
}

/** Lock on return to the foreground after a long enough absence. */
export function lockOnResume(s: LockState, now: number, lockAfterMs: number): boolean {
  if (!s.enabled || !s.canAuthenticate || s.backgroundedAt === null) return false;
  return now - s.backgroundedAt >= lockAfterMs;
}
