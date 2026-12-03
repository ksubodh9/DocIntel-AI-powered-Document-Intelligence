// BimaVani design tokens. Source of truth: BimaVani Brand Guidelines + brand board.
// Core palette (do not add brand colours outside this set):
//   Deep Teal #123F3A · Teal #237A68 · Mint #A8E6D1 · Warm Ivory #F7F5ED · Saffron #D99A49
export const palette = {
  deepTeal: '#123F3A',
  teal: '#237A68',
  mint: '#A8E6D1',
  ivory: '#F7F5ED',
  saffron: '#D99A49',
  white: '#FFFFFF',
};

export const colors = {
  bg: palette.ivory,
  surface: palette.white,
  border: '#E7E3D7', // ivory, one step darker
  text: '#1D2B29', // near-black with a teal undertone, for body copy
  heading: palette.deepTeal,
  muted: '#5C6B67',
  onDark: palette.white,

  brand: palette.teal, // links, icons, active states
  brandDark: palette.deepTeal, // primary buttons, headers, dark panels
  brandSoft: '#E3F4EE', // Mint at low strength on ivory/white
  brandOnDark: palette.mint, // secondary text / accents on Deep Teal
  mint: palette.mint,
  accent: palette.saffron, // the owl's star: highlights, "new", insight
  accentSoft: '#F8EBD9',
  accentText: '#8A5A1C', // saffron darkened for legible text

  // Status colours: always paired with a text label, never colour alone.
  danger: '#A3261B',
  dangerSoft: '#FBEAE8',
  warn: '#8A5A1C',
  warnSoft: '#F8EBD9',
  info: '#2E5E78',
  infoSoft: '#E6EFF3',
  // Legacy aliases kept so older screens compile; they map onto the brand set.
  blue: '#2E5E78',
  blueSoft: '#E6EFF3',
  violet: palette.deepTeal,
  violetSoft: '#E3F4EE',
};

// Inter is loaded in app/_layout.tsx. On Android a custom family ignores
// fontWeight, so each weight is its own family: use font.* instead of fontWeight.
export const font = {
  regular: 'Inter_400Regular',
  medium: 'Inter_500Medium',
  semibold: 'Inter_600SemiBold',
  bold: 'Inter_700Bold',
};

export const radius = { sm: 12, md: 16, lg: 20, pill: 999 };

export const type = {
  display: { fontSize: 28, fontFamily: font.bold, letterSpacing: -0.5, lineHeight: 34, color: colors.heading },
  h1: { fontSize: 24, fontFamily: font.bold, letterSpacing: -0.4, color: colors.heading },
  h2: { fontSize: 16, fontFamily: font.semibold, color: colors.heading },
  body: { fontSize: 14, fontFamily: font.regular },
  small: { fontSize: 12.5, fontFamily: font.regular },
};
