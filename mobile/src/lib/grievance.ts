// Pure helpers for the grievance letter screen.

import type { TimelineStep } from './api';

const BLANK = /\[(?:FILL IN|भरें):[^\]]*\]/g;

/** Blanks the user still has to fill, in order, without repeats. */
export function remainingBlanks(text: string): string[] {
  return [...new Set(text.match(BLANK) ?? [])];
}

/** Local date as YYYY-MM-DD (not UTC: a letter sent at 1 a.m. IST is sent today). */
export function localIso(d: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** "20/11/2026" or "2026-11-20" → "2026-11-20"; null when it isn't a real date. */
export function parseUserDate(input: string): string | null {
  const t = input.trim();
  let y: number, m: number, d: number;
  let match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  if (match) [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  else if ((match = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(t))) [d, m, y] = [Number(match[1]), Number(match[2]), Number(match[3])];
  else return null;
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d ? localIso(dt) : null;
}

/** What to send through the share sheet (email, WhatsApp...). */
export function shareMessage(subject: string, body: string): string {
  return `Subject: ${subject}\n\n${body}`;
}

export const STATE_LABEL: Record<string, string> = {
  done: 'Done',
  due: 'Due soon',
  upcoming: 'Upcoming',
  overdue: 'Overdue',
};

/** The step to act on: the first that isn't done. */
export function nextStep(steps: TimelineStep[]): TimelineStep | null {
  return steps.find((s) => s.state !== 'done') ?? null;
}
