import type { CardItem, PolicyCard } from '../src/lib/api';
import {
  isoOf, limitImpact, policySubtitle, sortWaiting, validatePolicySelection, waitingLine, waitLength,
} from '../src/lib/policyCard';

const src = { document_id: 'd', role: 'policy_wording' as const, page: 3, quote: 'q' };
const item = (o: Partial<CardItem>): CardItem => ({ id: 'X', section: 'waiting_period', kind: 'other', title: 't', source: src, ...o });

describe('validatePolicySelection', () => {
  it('needs exactly one wording and allows one schedule', () => {
    expect(validatePolicySelection({})).toMatch(/policy wording/);
    expect(validatePolicySelection({ a: 'policy_wording' })).toBeNull();
    expect(validatePolicySelection({ a: 'policy_wording', b: 'policy_schedule' })).toBeNull();
    expect(validatePolicySelection({ a: 'policy_wording', b: 'policy_wording' })).toMatch(/Only one/);
    expect(validatePolicySelection({ a: 'policy_wording', b: 'policy_schedule', c: 'policy_schedule' })).toMatch(/schedule/);
    expect(validatePolicySelection({ a: 'policy_wording', b: 'bill' })).toMatch(/only/);
  });
});

describe('waiting periods', () => {
  const running = item({ months: 36, computed: { rule: 'waiting_period', counted_from: '2024-03-14', covered_from: '2027-03-14', progress: 0.9, complete: false } });
  const done = item({ months: 24, computed: { rule: 'waiting_period', counted_from: '2024-03-14', covered_from: '2026-03-14', progress: 1, complete: true } });
  const unknown = item({ days: 30 });

  it('describes length and end date', () => {
    expect(waitLength({ months: 36 })).toBe('3 years');
    expect(waitLength({ months: 9 })).toBe('9 months');
    expect(waitLength({ days: 30 })).toBe('30 days');
    expect(waitingLine(running)).toBe('Covered from 14 Mar 2027');
    expect(waitingLine(done)).toBe('Over · covered since 14 Mar 2026');
    expect(waitingLine(unknown)).toMatch(/schedule/);
  });

  it('puts running waits first', () => {
    expect(sortWaiting([unknown, done, running]).map((i) => i.months ?? i.days)).toEqual([36, 24, 30]);
  });
});

describe('limits', () => {
  it('shows the rupee cap worked out in code', () => {
    const room = item({ section: 'limit', kind: 'room_rent', percent: 1, computed: { rule: 'room_rent', daily_cap: 5000 } });
    expect(limitImpact(room, { insured_members: [], sum_insured_amount: 500000 })).toMatch(/5,000 a day on your ₹5,00,000 cover/);
    const copay = item({ section: 'limit', kind: 'copay', percent: 20 });
    expect(limitImpact(copay, { insured_members: [] })).toBe('You pay 20% of each admissible claim');
    expect(limitImpact(item({ section: 'limit', kind: 'icu' }), { insured_members: [] })).toBeNull();
  });
});

describe('list subtitle', () => {
  it('summarises a ready card', () => {
    const p: PolicyCard = {
      id: '1', title: 'Health Guard', status: 'ready', documents: [],
      result: {
        overview: {
          insurer: { value: 'Bajaj Allianz', source: src }, sum_insured_amount: 500000,
          end_date: { value: '13/03/2027', source: src }, insured_members: [],
        },
        limits: [], waiting_periods: [], exclusions: [], notes: [], dropped_quotes: 0, as_of: '2026-12-02', disclaimer: '',
      },
    };
    expect(policySubtitle(p)).toBe('Bajaj Allianz · ₹5,00,000 · renews 13 Mar 2027');
    expect(policySubtitle({ ...p, status: 'building', result: null })).toBe('Reading your policy');
    expect(isoOf('3/7/2026')).toBe('2026-07-03');
    expect(isoOf('Mar 2026')).toBeUndefined();
  });
});
