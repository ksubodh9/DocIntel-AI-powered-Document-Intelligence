import { createApi, type Finding } from '../src/lib/api';
import {
  formatComputed,
  formatDate,
  raiseCount,
  reportHeadline,
  selectionToDocuments,
  sortFindings,
  validateSelection,
} from '../src/lib/claimCheck';

const f = (assertion_id: string, verdict: Finding['verdict']): Finding => ({
  assertion_id,
  verdict,
  title: assertion_id,
  explanation: '',
  evidence: [],
  decided_by: 'llm',
});

describe('role selection mirrors POST /cases', () => {
  it('needs exactly one letter and a policy wording', () => {
    expect(validateSelection({})).toMatch(/Choose/);
    expect(validateSelection({ a: 'policy_wording' })).toMatch(/rejection letter/);
    expect(validateSelection({ a: 'decision_letter', b: 'decision_letter', c: 'policy_wording' })).toMatch(/Only one/);
    expect(validateSelection({ a: 'decision_letter', b: 'medical_record' })).toMatch(/policy wording/);
    expect(validateSelection({ a: 'decision_letter', b: 'policy_wording', c: undefined })).toBeNull();
  });

  it('caps a case at 12 documents', () => {
    const sel: Record<string, any> = { l: 'decision_letter', p: 'policy_wording' };
    for (let i = 0; i < 11; i++) sel[`o${i}`] = 'other';
    expect(validateSelection(sel)).toMatch(/12/);
  });

  it('drops unselected documents', () => {
    expect(selectionToDocuments({ a: 'decision_letter', b: undefined, c: 'policy_wording' })).toEqual([
      { document_id: 'a', role: 'decision_letter' },
      { document_id: 'c', role: 'policy_wording' },
    ]);
  });
});

describe('report helpers', () => {
  const findings = [f('s', 'supported'), f('n', 'needs_info'), f('c', 'contradicted'), f('x', 'not_in_policy')];

  it('puts points to raise first', () => {
    expect(sortFindings(findings).map((x) => x.assertion_id)).toEqual(['c', 'x', 'n', 's']);
  });

  it('counts contradicted and not-in-policy as points to raise', () => {
    expect(raiseCount(findings)).toBe(2);
    expect(reportHeadline(findings)).toBe('2 points to raise with your insurer');
    expect(reportHeadline([f('s', 'supported')])).toMatch(/don't contradict/);
    expect(reportHeadline([f('c', 'contradicted')])).toBe('1 point to raise with your insurer');
    expect(reportHeadline([])).toMatch(/No reasons/);
  });

  it('explains computed checks in plain words', () => {
    expect(formatDate('2024-03-12')).toBe('12 Mar 2024');
    expect(
      formatComputed({
        rule: 'waiting_period',
        policy_start: '2024-03-12',
        event_date: '2026-01-05',
        waiting_months: 24,
        covered_from: '2026-03-12',
        event_within_waiting_period: true,
      }),
    ).toEqual([
      'Policy started 12 Mar 2024',
      'Waiting period 24 months, so covered from 12 Mar 2026',
      'Treatment on 5 Jan 2026: inside the waiting period',
    ]);
    const room = formatComputed({ rule: 'room_rent', daily_cap: 5000, room_rate: 8000, exceeds_cap: true, payable_ratio: 0.625 });
    expect(room[0]).toContain('₹5,000');
    expect(room[1]).toContain('63%');
    expect(formatComputed(null)).toEqual([]);
  });
});

describe('api: chat and cases', () => {
  const ok = (body: unknown) => ({ ok: true, status: 200, text: async () => JSON.stringify(body) }) as Response;

  it('asks a document a question', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(ok({ document_id: 'd', message_id: 'm', answer: 'Yes', citations: [], sources_found: true }));
    const api = createApi({ baseUrl: 'http://x', getToken: async () => 't', fetchImpl });
    await api.ask('d', 'Is cataract covered?');
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('http://x/chat');
    expect(init.method).toBe('POST');
    expect(init.headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(init.body)).toEqual({ document_id: 'd', message: 'Is cataract covered?', include_history: true });
  });

  it('starts analysis in the background', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(ok({ id: 'c1', status: 'analysing', documents: [] }));
    const api = createApi({ baseUrl: 'http://x', getToken: async () => null, fetchImpl });
    await api.analyseCase('c1');
    expect(fetchImpl.mock.calls[0][0]).toBe('http://x/cases/c1/analyse?background=true');
  });

  it('records finding feedback in a form the gold set can use', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(ok({ id: 'fb' }));
    const api = createApi({ baseUrl: 'http://x', getToken: async () => null, fetchImpl });
    await api.rateFinding('c1', { assertion_id: 'a2', verdict: 'contradicted' }, false, ' clause is about maternity ');
    const body = JSON.parse(fetchImpl.mock.calls[0][1].body);
    expect(body).toEqual({
      category: 'claim_finding',
      rating: 1,
      comment: 'verdict=contradicted; user=wrong; clause is about maternity',
      route: 'cases/c1/findings/a2',
      last_feature_used: 'claim_check',
    });
    expect(body.category.length).toBeLessThanOrEqual(20); // feedback.category is VARCHAR(20)
  });
});

describe('report presentation', () => {
  const { citedByInsurer, summaryLines, strongestPoint } = require('../src/lib/claimCheck');
  const mk = (id: string, verdict: Finding['verdict'], extra: Partial<Finding> = {}): Finding => ({ ...f(id, verdict), ...extra });

  it('knows which clause the insurer cited', () => {
    const letter = { letter_quote: 'repudiated under Clause 4.2 of the policy' };
    expect(citedByInsurer(letter, { section_ref: '4.2' })).toBe(true);
    expect(citedByInsurer(letter, { section_ref: '4.1(b)' })).toBe(false);
    expect(citedByInsurer({ letter_quote: 'see clause 4.21' }, { section_ref: '4.2' })).toBe(false);
    expect(citedByInsurer({ letter_quote: 'as per Annexure II' }, { section_ref: 'Annexure II' })).toBe(true);
    expect(citedByInsurer({ letter_quote: null }, { section_ref: '4.2' })).toBe(false);
  });

  it('summarises in plain words, problems first', () => {
    const lines = summaryLines([mk('a', 'supported'), mk('b', 'contradicted'), mk('c', 'contradicted'), mk('d', 'needs_info')]);
    expect(lines.map((l: { text: string }) => l.text)).toEqual([
      '2 points contradict the letter',
      '1 point needs more information',
      '1 reason is backed by your policy',
    ]);
  });

  it('leads with a point that has both sides quoted', () => {
    const ev = [{ document_id: 'p', role: 'policy_wording', page: 11, quote: 'Maternity' }] as Finding['evidence'];
    const best = strongestPoint([
      mk('rule', 'not_in_policy'),
      mk('weak', 'contradicted'),
      mk('strong', 'contradicted', { letter_quote: 'Clause 4.2', evidence: ev }),
    ]);
    expect(best.assertion_id).toBe('strong');
    expect(strongestPoint([mk('s', 'supported')])).toBeNull();
  });
});
