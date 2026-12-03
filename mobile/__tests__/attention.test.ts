import type { Case, DocumentDetail, Finding } from '../src/lib/api';
import { attentionItems, filterItems, openCases, totalPointsToRaise } from '../src/lib/attention';
import { boxesParam, pageImagePath } from '../src/lib/api';

const doc = (id: string, status: string): DocumentDetail => ({ id, filename: `${id}.pdf`, original_filename: `${id}.pdf`, status } as DocumentDetail);
const finding = (verdict: Finding['verdict']): Finding => ({ assertion_id: verdict, verdict, title: '', explanation: '', evidence: [], decided_by: 'llm' });
const kase = (id: string, status: string, verdicts: Finding['verdict'][] = []): Case => ({
  id, title: id, kind: 'claim_check', status, documents: [],
  result: status === 'done' ? { findings: verdicts.map(finding), counts: {}, points_to_raise: [], facts: {}, dropped_quotes: 0, disclaimer: '' } : null,
});

describe('attention items', () => {
  const docs = [doc('ok', 'ready'), doc('bad', 'error'), doc('busy', 'processing')];
  const cases = [kase('clean', 'done', ['supported']), kase('papa', 'done', ['contradicted', 'not_in_policy', 'needs_info']), kase('run', 'analysing'), kase('new', 'draft')];
  const items = attentionItems(docs, cases);

  it('lists what needs action first, claims before documents', () => {
    expect(items.map((i) => i.id)).toEqual(['case-raise-papa', 'case-draft-new', 'doc-error-bad', 'case-run-run', 'doc-run-busy']);
    expect(items[0].title).toBe('papa: 2 points to raise');
  });

  it('leaves out finished, clean cases and ready documents', () => {
    expect(items.some((i) => i.id.includes('clean') || i.id.includes('-ok'))).toBe(false);
  });

  it('filters', () => {
    expect(filterItems(items, 'action').every((i) => i.action)).toBe(true);
    expect(filterItems(items, 'documents').map((i) => i.kind)).toEqual(['document', 'document']);
    expect(filterItems(items, 'claims')).toHaveLength(3);
  });

  it('counts open cases and points to raise', () => {
    expect(openCases(cases)).toBe(3); // papa (points), run, new
    expect(totalPointsToRaise(cases)).toBe(2);
    expect(attentionItems(null, null)).toEqual([]);
  });
});

describe('page images', () => {
  it('builds the highlight parameter from chunk boxes', () => {
    expect(boxesParam({ page_width: 595, page_height: 842, boxes: [[72.04, 90.5, 400.123, 110], [72, 120, 300, 140]] })).toBe('72,90.5,400.1,110;72,120,300,140');
    expect(boxesParam(null)).toBeUndefined();
  });
  it('builds the page path', () => {
    expect(pageImagePath('a/b', 3, '1,2,3,4')).toBe('/document/a%2Fb/page/3.png?zoom=2&boxes=1%2C2%2C3%2C4');
  });
});
