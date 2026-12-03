import type { GrievanceSummary, PolicyCard } from '../src/lib/api';
import { attentionItems } from '../src/lib/attention';
import { addDays, allReminders, daysBetween, grievanceAlerts, policyAlerts, visible } from '../src/lib/dateAlerts';
import { letterHtml } from '../src/lib/letterPdf';
import { fireDate } from '../src/lib/reminders';

const TODAY = '2026-12-03';
const src = { document_id: 'd', role: 'policy_wording' as const, page: 1, quote: 'q' };

function policy(end: string, coveredFrom = '2027-01-10', complete = false): PolicyCard {
  return {
    id: 'p1', title: 'Health Guard', status: 'ready', documents: [],
    result: {
      overview: { end_date: { value: end, source: src }, insured_members: [] },
      limits: [], exclusions: [], notes: [], dropped_quotes: 0, as_of: TODAY, disclaimer: '',
      waiting_periods: [{
        id: 'W1', section: 'waiting_period', kind: 'pre_existing', title: 'PED', months: 36, source: src,
        computed: { rule: 'waiting_period', counted_from: '2024-01-10', covered_from: coveredFrom, progress: 0.97, complete },
      }],
    },
  };
}

describe('date helpers', () => {
  it('adds days and counts them across months', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
    expect(addDays('2027-01-02', -3)).toBe('2026-12-30');
    expect(daysBetween('2026-12-03', '2027-01-02')).toBe(30);
  });
});

describe('policy alerts', () => {
  it('warns about renewal and schedules reminders before it', () => {
    const a = visible(policyAlerts([policy('20/12/2026')], TODAY));
    const renew = a.find((x) => x.id === 'renew-p1')!;
    expect(renew.title).toBe('Health Guard renews in 17 days');
    expect(renew.action).toBe(true);
    expect(renew.reminders.map((r) => r.on)).toEqual(['2026-12-13', '2026-12-19']); // 30 days before is past
  });

  it('says when cover starts, and stays quiet about far-off dates but still reminds', () => {
    const soon = visible(policyAlerts([policy('13/03/2027')], TODAY));
    expect(soon.map((x) => x.title)).toEqual(['Pre-existing diseases: covered in 38 days']);
    const far = policyAlerts([policy('13/03/2027', '2027-09-01')], TODAY);
    expect(visible(far)).toEqual([]);
    expect(allReminders(far).map((r) => r.id)).toContain('wait-p1-W1');
  });

  it('flags a policy period that has ended', () => {
    const a = visible(policyAlerts([policy('20/11/2026', '2026-01-01', true)], TODAY));
    expect(a[0].title).toMatch(/ended on 20 Nov 2026/);
  });
});

describe('grievance alerts', () => {
  const g = (sent: string | null, reply: string | null, steps: [string, string, string][]): GrievanceSummary => ({
    case_id: 'c1', case_title: "Papa's claim", sent_on: sent, reply_on: reply,
    timeline: steps.map(([key, date, state]) => ({ key, title: key, date, state })),
  });

  it('nudges to send a saved letter', () => {
    expect(grievanceAlerts([g(null, null, [])], TODAY)[0].title).toBe("Papa's claim: letter ready to send");
  });

  it('counts down to the insurer reply, then opens the Ombudsman route', () => {
    const waiting = g('2026-11-25', null, [['sent', '2026-11-25', 'done'], ['insurer_reply', '2026-12-09', 'upcoming'], ['ombudsman_open', '2026-12-25', 'upcoming'], ['ombudsman_deadline', '2027-12-25', 'upcoming']]);
    const [a] = grievanceAlerts([waiting], TODAY);
    expect(a.title).toBe("Papa's claim: insurer's reply due in 6 days");
    expect(a.reminders.map((r) => r.on)).toEqual(['2026-12-09', '2026-12-25', '2027-11-25', '2027-12-18']);

    const silent = g('2026-10-20', null, [['sent', '2026-10-20', 'done'], ['insurer_reply', '2026-11-03', 'overdue'], ['ombudsman_open', '2026-11-20', 'done'], ['ombudsman_deadline', '2027-11-20', 'upcoming']]);
    expect(grievanceAlerts([silent], TODAY)[0].title).toBe("Papa's claim: no reply after a month");
  });

  it('warns as the Ombudsman deadline nears, and replaces the points-to-raise nudge', () => {
    const late = g('2025-12-01', '2025-12-10', [['sent', '2025-12-01', 'done'], ['insurer_reply', '2025-12-15', 'done'], ['ombudsman_open', '2025-12-10', 'done'], ['ombudsman_deadline', '2026-12-10', 'due']]);
    const dated = grievanceAlerts([late], TODAY);
    expect(dated[0].title).toBe("Papa's claim: Ombudsman deadline in 7 days");
    const cases = [{ id: 'c1', title: "Papa's claim", kind: 'claim_check', status: 'done', documents: [],
      result: { findings: [{ assertion_id: 'A1', verdict: 'contradicted' as const, title: 't', explanation: 'e', evidence: [], decided_by: 'llm' }], counts: {}, points_to_raise: [], facts: {}, dropped_quotes: 0, disclaimer: '' } }];
    const items = attentionItems([], cases, dated);
    expect(items.map((i) => i.id)).toEqual(['griev-c1']);
  });
});

describe('reminder timing and PDF', () => {
  it('fires at 9:30 local on the day, never in the past', () => {
    const at = fireDate('2026-12-10', new Date(2026, 11, 3, 12, 0))!;
    expect([at.getFullYear(), at.getMonth(), at.getDate(), at.getHours(), at.getMinutes()]).toEqual([2026, 11, 10, 9, 30]);
    expect(fireDate('2026-12-03', new Date(2026, 11, 3, 12, 0))).toBeNull();
  });

  it('escapes the letter into simple HTML paragraphs', () => {
    const html = letterHtml('S <1>', 'To,\nThe Officer\n\nPoint & clause');
    expect(html).toContain('Subject: S &lt;1&gt;');
    expect(html).toContain('<p>To,<br>The Officer</p>');
    expect(html).toContain('<p>Point &amp; clause</p>');
  });
});
