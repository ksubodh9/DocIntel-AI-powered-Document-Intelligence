// Dated alerts from Policy Cards and grievance letters: cover starting after a
// waiting period, renewals, and grievance deadlines. Each alert can carry
// reminders (local notifications) for the days that matter. Pure and tested;
// dates are compared as YYYY-MM-DD strings in the user's local calendar.

import type { GrievanceSummary, PolicyCard } from './api';
import { formatDate } from './claimCheck';
import { isoOf, waitingKindLabel, waitingOf } from './policyCard';

export type DateAlertKind = 'policy' | 'claim';

export interface Reminder {
  id: string; // stable, so rescheduling replaces rather than duplicates
  on: string; // YYYY-MM-DD, delivered in the morning
  title: string;
  body: string;
}

export interface DateAlert {
  id: string;
  kind: DateAlertKind;
  tone: 'danger' | 'warn' | 'info';
  action: boolean;
  date: string;
  title: string;
  subtitle: string;
  href: { pathname: string; params: Record<string, string> };
  reminders: Reminder[];
}

const DAY = 86_400_000;

export function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, m - 1, d + days);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${p(dt.getMonth() + 1)}-${p(dt.getDate())}`;
}

export function daysBetween(fromIso: string, toIso: string): number {
  const a = fromIso.split('-').map(Number);
  const b = toIso.split('-').map(Number);
  return Math.round((new Date(b[0], b[1] - 1, b[2]).getTime() - new Date(a[0], a[1] - 1, a[2]).getTime()) / DAY);
}

function inDays(n: number): string {
  if (n === 0) return 'today';
  if (n === 1) return 'tomorrow';
  return n > 0 ? `in ${n} days` : `${-n} days ago`;
}

/** Reminders on or after today only. */
function future(today: string, list: Reminder[]): Reminder[] {
  return list.filter((r) => r.on >= today);
}

export function policyAlerts(policies: PolicyCard[] | null, today: string): DateAlert[] {
  const out: DateAlert[] = [];
  for (const p of policies ?? []) {
    if (p.status !== 'ready' || !p.result) continue;
    const href = { pathname: '/policy/[id]', params: { id: p.id } };
    const name = p.title;

    // Renewal: the cover must continue without a break.
    const end = isoOf(p.result.overview.end_date?.value ?? '');
    if (end) {
      const n = daysBetween(today, end);
      const reminders = future(today, [30, 7, 1].map((before) => ({
        id: `renew-${p.id}-${before}`, on: addDays(end, -before),
        title: `${name} renews ${inDays(before)}`,
        body: `Renew by ${formatDate(end)} so your cover continues without a break.`,
      })));
      if (n >= 0 && n <= 45) {
        out.push({
          id: `renew-${p.id}`, kind: 'policy', tone: n <= 7 ? 'danger' : 'warn', action: true, date: end, href, reminders,
          title: `${name} renews ${inDays(n)}`,
          subtitle: `Renew by ${formatDate(end)} so your cover and waiting-period credit continue.`,
        });
      } else if (n < 0 && n >= -30) {
        out.push({
          id: `renew-${p.id}`, kind: 'policy', tone: 'danger', action: true, date: end, href, reminders: [],
          title: `${name}: the policy period ended on ${formatDate(end)}`,
          subtitle: 'If you have renewed, add the new schedule to update this card.',
        });
      } else {
        out.push({ id: `renew-${p.id}`, kind: 'policy', tone: 'info', action: false, date: end, href, reminders, title: '', subtitle: '' });
      }
    }

    // Waiting periods: good news when cover begins.
    for (const w of p.result.waiting_periods) {
      const c = waitingOf(w);
      if (!c) continue;
      const label = waitingKindLabel(w.kind);
      const n = daysBetween(today, c.covered_from);
      const reminders = future(today, [{
        id: `wait-${p.id}-${w.id}`, on: c.covered_from,
        title: `${label}: covered from today`,
        body: `The waiting period in ${name} ends today, per your policy wording.`,
      }]);
      const alert = { id: `wait-${p.id}-${w.id}`, kind: 'policy' as const, date: c.covered_from, href, reminders };
      if (n > 0 && n <= 60) {
        out.push({ ...alert, tone: 'info', action: false, title: `${label}: covered ${inDays(n)}`, subtitle: `${name} · waiting period ends ${formatDate(c.covered_from)}` });
      } else if (n <= 0 && n >= -14) {
        out.push({ ...alert, tone: 'info', action: false, title: `${label}: now covered`, subtitle: `${name} · waiting period ended ${formatDate(c.covered_from)}` });
      } else if (n > 60) {
        out.push({ ...alert, tone: 'info', action: false, title: '', subtitle: '' }); // reminder only, not listed
      }
    }
  }
  return out;
}

export function grievanceAlerts(grievances: GrievanceSummary[] | null, today: string): DateAlert[] {
  const out: DateAlert[] = [];
  for (const g of grievances ?? []) {
    const href = { pathname: '/grievance/[caseId]', params: { caseId: g.case_id } };
    const name = g.case_title;
    if (!g.sent_on) {
      out.push({
        id: `griev-draft-${g.case_id}`, kind: 'claim', tone: 'warn', action: true, date: today, href, reminders: [],
        title: `${name}: letter ready to send`, subtitle: 'Send it to the insurer, then mark it sent to track the dates.',
      });
      continue;
    }
    const step = Object.fromEntries(g.timeline.map((s) => [s.key, s]));
    const reply = step.insurer_reply;
    const open = step.ombudsman_open;
    const deadline = step.ombudsman_deadline;
    const reminders = future(today, [
      ...(reply && !g.reply_on ? [{ id: `griev-reply-${g.case_id}`, on: reply.date, title: `${name}: insurer's reply due today`, body: 'IRDAI gives insurers 14 days to resolve a grievance. Mark it in BimaVani when they reply.' }] : []),
      ...(open && !g.reply_on ? [{ id: `griev-open-${g.case_id}`, on: open.date, title: `${name}: you can now go to the Ombudsman`, body: "A month has passed without a reply. Filing with the Insurance Ombudsman is free." }] : []),
      ...(deadline ? [30, 7].map((before) => ({ id: `griev-deadline-${g.case_id}-${before}`, on: addDays(deadline.date, -before), title: `${name}: Ombudsman deadline ${inDays(before)}`, body: `Complaints must reach the Ombudsman by ${formatDate(deadline.date)}.` })) : []),
    ]);
    const base = { kind: 'claim' as const, href, reminders };

    if (deadline && daysBetween(today, deadline.date) <= 60 && today <= deadline.date) {
      out.push({ ...base, id: `griev-${g.case_id}`, tone: 'danger', action: true, date: deadline.date,
        title: `${name}: Ombudsman deadline ${inDays(daysBetween(today, deadline.date))}`,
        subtitle: `File with the Insurance Ombudsman by ${formatDate(deadline.date)} if the grievance isn't resolved.` });
    } else if (open && open.state === 'done' && today <= (deadline?.date ?? today)) {
      out.push({ ...base, id: `griev-${g.case_id}`, tone: 'warn', action: true, date: open.date,
        title: g.reply_on ? `${name}: not satisfied with the reply?` : `${name}: no reply after a month`,
        subtitle: `You can take this to the Insurance Ombudsman until ${formatDate(deadline?.date ?? '')}.` });
    } else if (reply && !g.reply_on) {
      const n = daysBetween(today, reply.date);
      out.push({ ...base, id: `griev-${g.case_id}`, tone: n < 0 ? 'warn' : 'info', action: n < 0, date: reply.date,
        title: n < 0 ? `${name}: insurer's reply is overdue` : `${name}: insurer's reply due ${inDays(n)}`,
        subtitle: n < 0 ? `It was due on ${formatDate(reply.date)}. You can go to the Ombudsman from ${formatDate(open?.date ?? '')}.` : `Sent ${formatDate(g.sent_on)} · IRDAI gives insurers 14 days.` });
    }
  }
  return out;
}

/** Alerts to list (some exist only to carry reminders). */
export function visible(alerts: DateAlert[]): DateAlert[] {
  return alerts.filter((a) => a.title);
}

/** All reminders, soonest first, capped so the phone's schedule stays small. */
export function allReminders(alerts: DateAlert[], max = 40): Reminder[] {
  const seen = new Set<string>();
  return alerts
    .flatMap((a) => a.reminders)
    .filter((r) => (seen.has(r.id) ? false : (seen.add(r.id), true)))
    .sort((a, b) => a.on.localeCompare(b.on))
    .slice(0, max);
}
