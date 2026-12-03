// Local reminders for dated alerts (renewals, cover starting, grievance deadlines).
// They are scheduled on the phone itself: no server push is needed for dates we
// already know, and nothing about the user's documents leaves the device for it.
//
// expo-notifications is a native module, so it exists only in builds that include
// it. It is loaded lazily: on an older development build reminders are simply off.

import { requireOptionalNativeModule } from 'expo';
import * as SecureStore from 'expo-secure-store';

import type { Reminder } from './dateAlerts';

const PREF_KEY = 'bimavani.reminders';
const ID_PREFIX = 'bv-';
const HOUR = 9; // delivered at 9:30 local time
const MINUTE = 30;

type NotificationsModule = typeof import('expo-notifications');
let cached: NotificationsModule | null | undefined;

function notifications(): NotificationsModule | null {
  if (cached === undefined) {
    try {
      // Check the native side first so an older build doesn't even evaluate the JS module.
      if (!requireOptionalNativeModule('ExpoNotificationPresenter')) throw new Error('not in this build');
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      cached = require('expo-notifications') as NotificationsModule;
    } catch {
      cached = null;
    }
  }
  return cached;
}

export function remindersSupported(): boolean {
  return notifications() !== null;
}

export async function remindersEnabled(): Promise<boolean> {
  try {
    return (await SecureStore.getItemAsync(PREF_KEY)) !== 'off';
  } catch {
    return true;
  }
}

/** Turn reminders on (asks for permission) or off (cancels every scheduled one). */
export async function setRemindersEnabled(on: boolean): Promise<boolean> {
  const N = notifications();
  if (on) {
    if (!N) return false;
    const current = await N.getPermissionsAsync();
    const granted = current.granted || (await N.requestPermissionsAsync()).granted;
    if (!granted) return false;
  } else {
    await cancelAll();
  }
  await SecureStore.setItemAsync(PREF_KEY, on ? 'on' : 'off').catch(() => undefined);
  return on;
}

async function cancelAll() {
  const N = notifications();
  if (!N) return;
  const scheduled = await N.getAllScheduledNotificationsAsync();
  await Promise.all(scheduled.filter((s) => s.identifier.startsWith(ID_PREFIX)).map((s) => N.cancelScheduledNotificationAsync(s.identifier)));
}

/** When a reminder for `on` should fire; null if that moment has passed. */
export function fireDate(on: string, now: Date = new Date()): Date | null {
  const [y, m, d] = on.split('-').map(Number);
  const at = new Date(y, m - 1, d, HOUR, MINUTE);
  return at.getTime() > now.getTime() ? at : null;
}

/**
 * Make the phone's schedule match `reminders` exactly: replaces ours, leaves
 * anything else alone. Safe to call often (on every data refresh).
 */
export async function syncReminders(reminders: Reminder[]): Promise<number> {
  const N = notifications();
  if (!N || !(await remindersEnabled())) return 0;
  const perm = await N.getPermissionsAsync();
  if (!perm.granted) return 0;

  await N.setNotificationChannelAsync('reminders', {
    name: 'Reminders',
    importance: N.AndroidImportance.DEFAULT,
    lightColor: '#237A68',
  }).catch(() => undefined);

  await cancelAll();
  let n = 0;
  for (const r of reminders) {
    const at = fireDate(r.on);
    if (!at) continue;
    await N.scheduleNotificationAsync({
      identifier: ID_PREFIX + r.id,
      content: { title: r.title, body: r.body, data: { reminder: r.id } },
      trigger: { type: N.SchedulableTriggerInputTypes.DATE, date: at, channelId: 'reminders' },
    });
    n++;
  }
  return n;
}

/** Show reminders while the app is open too, and open Alerts when one is tapped. */
export function listenForReminderTaps(onOpen: () => void): () => void {
  const N = notifications();
  if (!N) return () => undefined;
  N.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
  });
  const sub = N.addNotificationResponseReceivedListener((r) => {
    if (r.notification.request.identifier.startsWith(ID_PREFIX)) onOpen();
  });
  return () => sub.remove();
}
