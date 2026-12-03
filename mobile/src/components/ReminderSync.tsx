import { router } from 'expo-router';
import { useEffect } from 'react';

import { useDateAlerts } from '../hooks/useDateAlerts';
import { allReminders } from '../lib/dateAlerts';
import { listenForReminderTaps, syncReminders } from '../lib/reminders';

/** Keeps the phone's scheduled reminders in step with the user's dates. Renders nothing. */
export function ReminderSync() {
  const { alerts } = useDateAlerts();
  const reminders = allReminders(alerts);
  const key = reminders.map((r) => `${r.id}@${r.on}`).join('|');

  useEffect(() => listenForReminderTaps(() => router.push('/alerts')), []);

  useEffect(() => {
    void syncReminders(reminders).catch(() => undefined);
    // key captures every change to the reminders list
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return null;
}
