// Pure helpers for Policy Card screens: selection rules (mirroring POST /policies),
// labels and the plain-words lines built from computed values.

import type { CardItem, DocumentRole, PolicyCard, PolicyOverview, WaitingComputed } from './api';
import { formatDate, formatRupees, type RoleSelection } from './claimCheck';

/** Same rules as the backend: exactly one wording, at most one schedule, nothing else. */
export function validatePolicySelection(sel: RoleSelection): string | null {
  const roles = Object.values(sel).filter((r): r is DocumentRole => Boolean(r));
  const wordings = roles.filter((r) => r === 'policy_wording').length;
  if (wordings === 0) return 'Add the policy wording. The card is built from its terms.';
  if (wordings > 1) return 'Only one document can be the policy wording.';
  if (roles.filter((r) => r === 'policy_schedule').length > 1) return 'Only one document can be the schedule.';
  if (roles.some((r) => r !== 'policy_wording' && r !== 'policy_schedule')) return 'Add only the wording and the schedule.';
  return null;
}

export function policyStatusLabel(status: string): string {
  return (
    { draft: 'Not read yet', building: 'Reading your policy', ready: 'Ready', error: "Couldn't read" } as Record<string, string>
  )[status] ?? status;
}

const WAIT_KIND: Record<string, string> = {
  initial: 'First days of cover',
  specific: 'Listed illnesses and surgeries',
  pre_existing: 'Pre-existing diseases',
  maternity: 'Maternity',
};

export function waitingKindLabel(kind: string): string {
  return WAIT_KIND[kind] ?? 'Waiting period';
}

/** "36 months", "30 days", or null when the length wasn't verified. */
export function waitLength(item: Pick<CardItem, 'months' | 'days'>): string | null {
  if (item.months) return item.months % 12 === 0 && item.months >= 24 ? `${item.months / 12} years` : `${item.months} months`;
  if (item.days) return `${item.days} days`;
  return null;
}

export function waitingOf(item: CardItem): WaitingComputed | null {
  const c = item.computed as WaitingComputed | null | undefined;
  return c && c.rule === 'waiting_period' ? c : null;
}

/** One line under a waiting period's progress bar. */
export function waitingLine(item: CardItem): string {
  const c = waitingOf(item);
  if (!c) return waitLength(item) ? 'Add your schedule to see when this ends' : 'See the clause for how long this lasts';
  return c.complete ? `Over · covered since ${formatDate(c.covered_from)}` : `Covered from ${formatDate(c.covered_from)}`;
}

/** What a limit means in rupees, when the code could work it out. */
export function limitImpact(item: CardItem, overview: PolicyOverview): string | null {
  const c = item.computed as { rule?: string; daily_cap?: number } | null | undefined;
  if (c?.rule === 'room_rent' && typeof c.daily_cap === 'number') {
    const si = overview.sum_insured_amount ? ` on your ${formatRupees(overview.sum_insured_amount)} cover` : '';
    return `About ${formatRupees(c.daily_cap)} a day${si}`;
  }
  if (item.kind === 'copay' && item.percent) return `You pay ${item.percent}% of each admissible claim`;
  if (item.amount) return `${formatRupees(item.amount)}`;
  return null;
}

/** Waits still running first (soonest to end first), then finished ones, then unknown. */
export function sortWaiting(items: CardItem[]): CardItem[] {
  const rank = (i: CardItem) => {
    const c = waitingOf(i);
    return c ? (c.complete ? 1 : 0) : 2;
  };
  return [...items].sort((a, b) => {
    const r = rank(a) - rank(b);
    if (r !== 0) return r;
    const ca = waitingOf(a)?.covered_from ?? '';
    const cb = waitingOf(b)?.covered_from ?? '';
    return ca.localeCompare(cb);
  });
}

/** Short subtitle for a policy in a list. */
export function policySubtitle(p: PolicyCard): string {
  if (p.status !== 'ready' || !p.result) return policyStatusLabel(p.status);
  const ov = p.result.overview;
  const parts = [ov.insurer?.value, ov.sum_insured_amount ? formatRupees(ov.sum_insured_amount) : null];
  if (ov.end_date) parts.push(`renews ${formatDate(isoOf(ov.end_date.value) ?? ov.end_date.value)}`);
  return parts.filter(Boolean).join(' · ') || 'Ready';
}

/** Best effort: "13/03/2027" → "2027-03-13" for display; undefined when unsure. */
export function isoOf(written: string): string | undefined {
  const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(written.trim());
  if (!m) return undefined;
  return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
}
