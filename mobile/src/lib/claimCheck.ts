// Pure helpers for Claim Check screens: role rules (mirroring POST /cases),
// labels, and report ordering.

import type { DocumentRole, Finding, Verdict } from './api';

export const ROLES: { role: DocumentRole; label: string; hint: string }[] = [
  { role: 'decision_letter', label: 'Rejection letter', hint: "The insurer's rejection or short-settlement letter" },
  { role: 'policy_wording', label: 'Policy wording', hint: 'The full terms and conditions, not just the schedule' },
  { role: 'policy_schedule', label: 'Policy schedule', hint: 'The page with your sum insured, dates and insured members' },
  { role: 'medical_record', label: 'Medical record', hint: 'Discharge summary, doctor notes, test reports' },
  { role: 'proposal_form', label: 'Proposal form', hint: 'What was declared when the policy was bought' },
  { role: 'bill', label: 'Hospital bill', hint: 'Final bill or itemised breakdown' },
  { role: 'other', label: 'Other', hint: 'Anything else relevant' },
];

export function roleLabel(role: DocumentRole | string): string {
  return ROLES.find((r) => r.role === role)?.label ?? role;
}

export type RoleSelection = Record<string, DocumentRole | undefined>;

/** Same rules as the backend: exactly one letter, at least one policy wording, ≤ 12 documents. */
export function validateSelection(sel: RoleSelection): string | null {
  const roles = Object.values(sel).filter((r): r is DocumentRole => Boolean(r));
  if (roles.length === 0) return 'Choose the documents for this check.';
  const letters = roles.filter((r) => r === 'decision_letter').length;
  if (letters === 0) return 'Mark one document as the rejection letter.';
  if (letters > 1) return 'Only one document can be the rejection letter.';
  if (!roles.includes('policy_wording')) return 'Add the policy wording. The check compares the letter against it.';
  if (roles.length > 12) return 'A check can include up to 12 documents.';
  return null;
}

export function selectionToDocuments(sel: RoleSelection): { document_id: string; role: DocumentRole }[] {
  return Object.entries(sel)
    .filter((e): e is [string, DocumentRole] => Boolean(e[1]))
    .map(([document_id, role]) => ({ document_id, role }));
}

export const VERDICTS: Record<Verdict, { label: string; tone: 'raise' | 'ok' | 'unknown'; blurb: string }> = {
  contradicted: { label: 'Point to raise', tone: 'raise', blurb: 'Your documents contradict this reason.' },
  not_in_policy: { label: 'Not in policy', tone: 'raise', blurb: "The clause or rule cited isn't in your policy wording." },
  needs_info: { label: 'Needs information', tone: 'unknown', blurb: "These documents aren't enough to decide." },
  supported: { label: 'Backed by policy', tone: 'ok', blurb: "Your documents support the insurer's reason." },
};

const ORDER: Verdict[] = ['contradicted', 'not_in_policy', 'needs_info', 'supported'];

/** Points to raise first, then open questions, then reasons that stand. */
export function sortFindings(findings: Finding[]): Finding[] {
  return [...findings].sort((a, b) => ORDER.indexOf(a.verdict) - ORDER.indexOf(b.verdict));
}

export function raiseCount(findings: Finding[]): number {
  return findings.filter((f) => VERDICTS[f.verdict]?.tone === 'raise').length;
}

/** Headline for a finished report. Wording is deliberately "points to raise", never "you will win". */
export function reportHeadline(findings: Finding[]): string {
  const n = raiseCount(findings);
  if (findings.length === 0) return 'No reasons were found in the letter.';
  if (n === 0) return "Your documents don't contradict the insurer's reasons.";
  return `${n} point${n === 1 ? '' : 's'} to raise with your insurer`;
}

export function caseStatusLabel(status: string): string {
  return { draft: 'Not checked yet', analysing: 'Checking…', done: 'Checked', error: 'Check failed' }[status] ?? status;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatDate(iso: unknown): string {
  const m = typeof iso === 'string' ? /^(\d{4})-(\d{2})-(\d{2})/.exec(iso) : null;
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : String(iso);
}

export function formatRupees(n: unknown): string {
  const v = Number(n);
  return Number.isFinite(v) ? `₹${Math.round(v).toLocaleString('en-IN')}` : String(n);
}

/**
 * Plain-words lines for a deterministic check from the rules layer. These are
 * computed in code, not by the model, so the screen can say so.
 */
export function formatComputed(computed: Record<string, unknown> | null | undefined): string[] {
  if (!computed) return [];
  if (computed.rule === 'waiting_period') {
    const inside = computed.event_within_waiting_period === true;
    return [
      `Policy started ${formatDate(computed.policy_start)}`,
      `Waiting period ${computed.waiting_months} months, so covered from ${formatDate(computed.covered_from)}`,
      `Treatment on ${formatDate(computed.event_date)}: ${inside ? 'inside' : 'after'} the waiting period`,
    ];
  }
  if (computed.rule === 'room_rent') {
    const ratio = Number(computed.payable_ratio);
    return [
      `Room-rent limit ${formatRupees(computed.daily_cap)} a day; room charged ${formatRupees(computed.room_rate)} a day`,
      computed.exceeds_cap === true
        ? `Above the limit, so about ${Math.round(ratio * 100)}% of linked charges are payable`
        : 'Within the limit, so no proportionate deduction applies',
    ];
  }
  return Object.entries(computed)
    .filter(([k, v]) => k !== 'rule' && v !== null && v !== undefined && typeof v !== 'object')
    .map(([k, v]) => `${k.replace(/_/g, ' ')}: ${String(v)}`);
}

/** Does the insurer's letter cite this evidence's clause? (e.g. letter says "Clause 4.2", evidence is 4.2) */
export function citedByInsurer(f: Pick<Finding, 'letter_quote'>, e: { section_ref?: string | null }): boolean {
  if (!f.letter_quote || !e.section_ref) return false;
  const ref = e.section_ref.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^\\w.])${ref}(?![\\w]|\\.\\d)`, 'i').test(f.letter_quote);
}

/** Plain-words summary lines, in the order they matter to the user. */
export function summaryLines(findings: Finding[]): { tone: 'raise' | 'unknown' | 'ok'; text: string }[] {
  const n = (v: Verdict) => findings.filter((f) => f.verdict === v).length;
  const s = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;
  const lines: { tone: 'raise' | 'unknown' | 'ok'; text: string }[] = [];
  if (n('contradicted')) lines.push({ tone: 'raise', text: s(n('contradicted'), 'point contradicts the letter', 'points contradict the letter') });
  if (n('not_in_policy')) lines.push({ tone: 'raise', text: s(n('not_in_policy'), "reason relies on something not in your policy", "reasons rely on things not in your policy") });
  if (n('needs_info')) lines.push({ tone: 'unknown', text: s(n('needs_info'), 'point needs more information', 'points need more information') });
  if (n('supported')) lines.push({ tone: 'ok', text: s(n('supported'), 'reason is backed by your policy', 'reasons are backed by your policy') });
  return lines;
}

/** The point most worth leading with: a raise-worthy finding with both the letter's words and policy evidence. */
export function strongestPoint(findings: Finding[]): Finding | null {
  const raise = sortFindings(findings).filter((f) => VERDICTS[f.verdict]?.tone === 'raise');
  return raise.find((f) => f.letter_quote && f.evidence.length > 0) ?? raise[0] ?? null;
}
