// What needs the user's attention, derived from their documents and cases.
// Pure, so Home and Alerts show the same list and it can be tested.
// (Clause-derived date alerts, e.g. "waiting period ends", arrive with the
// alerts backend; they'll join this list.)

import type { Case, DocumentDetail } from './api';
import { raiseCount } from './claimCheck';

export type AlertKind = 'claim' | 'document';
export type AlertTone = 'danger' | 'warn' | 'info';

export interface AttentionItem {
  id: string;
  kind: AlertKind;
  tone: AlertTone;
  title: string;
  subtitle: string;
  /** Needs the user to do something (vs. just in progress). */
  action: boolean;
  href: { pathname: string; params: Record<string, string> };
}

export function attentionItems(docs: DocumentDetail[] | null, cases: Case[] | null): AttentionItem[] {
  const items: AttentionItem[] = [];

  for (const c of cases ?? []) {
    const href = { pathname: '/case/[id]', params: { id: c.id } };
    if (c.status === 'done') {
      const n = raiseCount(c.result?.findings ?? []);
      if (n > 0) {
        items.push({
          id: `case-raise-${c.id}`, kind: 'claim', tone: 'danger', action: true, href,
          title: `${c.title}: ${n} point${n === 1 ? '' : 's'} to raise`,
          subtitle: 'Review the report and raise them with your insurer',
        });
      }
    } else if (c.status === 'error') {
      items.push({
        id: `case-error-${c.id}`, kind: 'claim', tone: 'danger', action: true, href,
        title: `${c.title}: the check didn't finish`, subtitle: c.error_message || 'Open it to try again',
      });
    } else if (c.status === 'analysing') {
      items.push({
        id: `case-run-${c.id}`, kind: 'claim', tone: 'info', action: false, href,
        title: `${c.title}: checking`, subtitle: 'Each reason is being read against your policy',
      });
    } else if (c.status === 'draft') {
      items.push({
        id: `case-draft-${c.id}`, kind: 'claim', tone: 'warn', action: true, href,
        title: `${c.title}: not checked yet`, subtitle: 'Run Claim Check when your documents are ready',
      });
    }
  }

  for (const d of docs ?? []) {
    const name = d.original_filename || d.filename;
    const href = { pathname: '/document/[id]', params: { id: d.id } };
    if (d.status === 'error') {
      items.push({
        id: `doc-error-${d.id}`, kind: 'document', tone: 'danger', action: true, href,
        title: `${name} couldn't be read`, subtitle: 'Delete it and scan or upload a clearer copy',
      });
    } else if (d.status === 'queued' || d.status === 'processing') {
      items.push({
        id: `doc-run-${d.id}`, kind: 'document', tone: 'info', action: false, href,
        title: `Reading ${name}`, subtitle: 'Usually under a minute',
      });
    }
  }

  // Things to act on first; within that, claims before documents.
  const rank = (i: AttentionItem) => (i.action ? 0 : 2) + (i.kind === 'claim' ? 0 : 1);
  return items.sort((a, b) => rank(a) - rank(b));
}

export type AlertFilter = 'all' | 'action' | 'claims' | 'documents';

export function filterItems(items: AttentionItem[], f: AlertFilter): AttentionItem[] {
  if (f === 'action') return items.filter((i) => i.action);
  if (f === 'claims') return items.filter((i) => i.kind === 'claim');
  if (f === 'documents') return items.filter((i) => i.kind === 'document');
  return items;
}

export function openCases(cases: Case[] | null): number {
  return (cases ?? []).filter((c) => c.status !== 'done' || raiseCount(c.result?.findings ?? []) > 0).length;
}

export function totalPointsToRaise(cases: Case[] | null): number {
  return (cases ?? []).reduce((n, c) => n + (c.status === 'done' ? raiseCount(c.result?.findings ?? []) : 0), 0);
}
