// Colours and type from the MVP design canvas.
export const colors = {
  bg: '#F6F6F2',
  surface: '#FFFFFF',
  border: '#E8E8E2',
  text: '#15191E',
  muted: '#5B6470',
  brand: '#0F5E4E',
  brandDark: '#0A4539',
  brandSoft: '#E3F4EF',
  brandOnDark: '#CDE5DE',
  danger: '#A3261B',
  dangerSoft: '#FBEAE8',
  warn: '#B5571A',
  warnSoft: '#FDEEE3',
  blue: '#2F5FC4',
  blueSoft: '#E6EEFB',
  violet: '#6A4BC9',
  violetSoft: '#F1EEFB',
};

export const radius = { sm: 12, md: 16, lg: 18, pill: 999 };

export const type = {
  h1: { fontSize: 24, fontWeight: '700' as const, letterSpacing: -0.4 },
  h2: { fontSize: 16, fontWeight: '600' as const },
  body: { fontSize: 14 },
  small: { fontSize: 12.5 },
};
