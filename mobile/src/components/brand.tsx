// BimaVani brand primitives. Artwork lives in assets/brand and is generated from
// the brand kit (see assets/brand/README.md); never redraw the owl in code.
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { Image, StyleSheet, Text, View, type ImageStyle, type StyleProp, type ViewStyle } from 'react-native';

import { colors, font, radius } from '../theme';

const OWL = require('../../assets/brand/owl.png');
const OWL_REVERSED = require('../../assets/brand/owl-reversed.png');
const LOGO = require('../../assets/brand/logo-horizontal.png');
const LOGO_TAGLINE = require('../../assets/brand/logo-horizontal-tagline.png');
const LOGO_REVERSED = require('../../assets/brand/logo-horizontal-reversed.png');
const WAVES_LIGHT = require('../../assets/brand/waves-light.png');
const WAVES_DARK = require('../../assets/brand/waves-dark.png');

const LOGO_RATIO = 1225 / 384;
const LOGO_TAGLINE_RATIO = 1532 / 480;
const WAVES_RATIO = 1200 / 260;

/** The owl mark. Use sparingly: onboarding, empty states, explanations. */
export function OwlMark({ size = 96, reversed = false, style }: { size?: number; reversed?: boolean; style?: StyleProp<ImageStyle> }) {
  return (
    <Image
      source={reversed ? OWL_REVERSED : OWL}
      style={[{ width: size, height: size }, style]}
      resizeMode="contain"
      accessibilityIgnoresInvertColors
      accessible={false}
    />
  );
}

/**
 * Horizontal logo (owl + wordmark), rendered from the traced vector kit.
 * `height` is the owl height in dp; `tagline` adds "Insurance, made understandable."
 */
export function Logo({
  height = 32,
  reversed = false,
  tagline = false,
  style,
}: {
  height?: number;
  reversed?: boolean;
  tagline?: boolean;
  style?: StyleProp<ImageStyle>;
}) {
  const withTagline = tagline && !reversed;
  return (
    <Image
      source={withTagline ? LOGO_TAGLINE : reversed ? LOGO_REVERSED : LOGO}
      style={[{ height, width: height * (withTagline ? LOGO_TAGLINE_RATIO : LOGO_RATIO) }, style]}
      resizeMode="contain"
      accessibilityRole="image"
      accessibilityLabel={withTagline ? 'BimaVani. Insurance, made understandable.' : 'BimaVani'}
    />
  );
}

/** Layered hills from the brand elements; sits at the bottom of a surface. */
export function Waves({ width, dark = false, style }: { width: number; dark?: boolean; style?: StyleProp<ImageStyle> }) {
  return (
    <Image
      source={dark ? WAVES_DARK : WAVES_LIGHT}
      style={[{ width, height: width / WAVES_RATIO }, style]}
      resizeMode="stretch"
      accessible={false}
    />
  );
}

/**
 * The product icon set from the brand board: rounded line icons that describe
 * actions. One family (Material Community, outline) keeps stroke weight consistent.
 */
export const BRAND_ICONS = {
  policy: 'file-document-outline',
  claim: 'file-document-plus-outline',
  coverage: 'shield-check-outline',
  decision: 'scale-balance',
  deadline: 'calendar-clock-outline',
  action: 'bullseye-arrow',
  family: 'account-group-outline',
  insight: 'star-four-points',
  evidence: 'text-box-search-outline',
  review: 'file-search-outline',
  lock: 'lock-outline',
  changes: 'compare-horizontal',
} as const;

export type BrandIconName = keyof typeof BRAND_ICONS;

export function BrandIcon({ name, size = 24, color = colors.brand }: { name: BrandIconName; size?: number; color?: string }) {
  return <MaterialCommunityIcons name={BRAND_ICONS[name]} size={size} color={color} />;
}

/** Rounded tile holding a brand icon, as on the board's dashboard cards. */
export function IconTile({
  name,
  tone = 'mint',
  size = 44,
  style,
}: {
  name: BrandIconName;
  tone?: 'mint' | 'saffron' | 'dark';
  size?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const t = TONES[tone];
  return (
    <View style={[{ width: size, height: size, borderRadius: size * 0.3, backgroundColor: t.bg, alignItems: 'center', justifyContent: 'center' }, style]}>
      <BrandIcon name={name} size={size * 0.52} color={t.fg} />
    </View>
  );
}

const TONES = {
  mint: { bg: colors.brandSoft, fg: colors.brand },
  saffron: { bg: colors.accentSoft, fg: colors.accentText },
  dark: { bg: colors.brandDark, fg: colors.mint },
};

/**
 * Labels that separate what the documents say from what the app concludes.
 * Every AI finding must carry one of these plus a source reference.
 */
export type EvidenceKind = 'confirmed' | 'interpretation' | 'action';

const EVIDENCE: Record<EvidenceKind, { label: string; icon: keyof typeof MaterialCommunityIcons.glyphMap; bg: string; fg: string }> = {
  confirmed: { label: 'Confirmed wording', icon: 'format-quote-open', bg: colors.brandSoft, fg: colors.brandDark },
  interpretation: { label: 'Interpretation', icon: 'lightbulb-on-outline', bg: colors.infoSoft, fg: colors.info },
  action: { label: 'Suggested action', icon: 'bullseye-arrow', bg: colors.accentSoft, fg: colors.accentText },
};

export function EvidenceLabel({ kind }: { kind: EvidenceKind }) {
  const e = EVIDENCE[kind];
  return (
    <View style={[styles.label, { backgroundColor: e.bg }]}>
      <MaterialCommunityIcons name={e.icon} size={13} color={e.fg} />
      <Text style={[styles.labelText, { color: e.fg }]}>{e.label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  label: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', borderRadius: radius.pill, paddingHorizontal: 8, paddingVertical: 3 },
  labelText: { fontFamily: font.semibold, fontSize: 11.5, letterSpacing: 0.1 },
});
