import { localIso, nextStep, parseUserDate, remainingBlanks, shareMessage } from '../src/lib/grievance';

describe('grievance helpers', () => {
  it('finds blanks in English and Hindi letters', () => {
    const t = 'To [FILL IN: insurance company], policy [FILL IN: policy number] ... [FILL IN: policy number] [भरें: आपका नाम]';
    expect(remainingBlanks(t)).toEqual(['[FILL IN: insurance company]', '[FILL IN: policy number]', '[भरें: आपका नाम]']);
    expect(remainingBlanks('All filled.')).toEqual([]);
  });

  it('reads dates the way people type them', () => {
    expect(parseUserDate('20/11/2026')).toBe('2026-11-20');
    expect(parseUserDate('5-1-2027')).toBe('2027-01-05');
    expect(parseUserDate('2026-11-20')).toBe('2026-11-20');
    expect(parseUserDate('31/02/2026')).toBeNull();
    expect(parseUserDate('yesterday')).toBeNull();
    expect(localIso(new Date(2026, 11, 3, 0, 30))).toBe('2026-12-03');
  });

  it('builds the share text and picks the next step', () => {
    expect(shareMessage('S', 'B')).toBe('Subject: S\n\nB');
    const steps = [
      { key: 'sent', title: 'Sent', date: '2026-11-20', state: 'done' },
      { key: 'insurer_reply', title: 'Reply', date: '2026-12-04', state: 'due' },
    ];
    expect(nextStep(steps)?.key).toBe('insurer_reply');
    expect(nextStep([steps[0]])).toBeNull();
  });
});
