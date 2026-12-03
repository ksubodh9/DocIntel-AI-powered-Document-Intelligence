import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { colors, radius, font } from '../theme';
import { OwlMark } from './brand';

type Variant = 'primary' | 'secondary' | 'danger';

export function Button({
  title,
  onPress,
  variant = 'primary',
  loading = false,
  disabled = false,
  style,
}: {
  title: string;
  onPress: () => void;
  variant?: Variant;
  loading?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const v = variants[variant];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: disabled || loading, busy: loading }}
      onPress={onPress}
      disabled={disabled || loading}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: v.bg, opacity: disabled ? 0.5 : pressed ? 0.85 : 1 },
        style,
      ]}
    >
      {loading ? <ActivityIndicator color={v.fg} /> : <Text style={[styles.buttonText, { color: v.fg }]}>{title}</Text>}
    </Pressable>
  );
}

const variants: Record<Variant, { bg: string; fg: string }> = {
  primary: { bg: colors.brandDark, fg: colors.onDark },
  secondary: { bg: colors.brandSoft, fg: colors.brandDark },
  danger: { bg: colors.dangerSoft, fg: colors.danger },
};

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.card, style]}>{children}</View>;
}

const STATUS: Record<string, { label: string; bg: string; fg: string }> = {
  queued: { label: 'Waiting', bg: colors.blueSoft, fg: colors.blue },
  processing: { label: 'Reading', bg: colors.blueSoft, fg: colors.blue },
  waiting: { label: 'Waiting', bg: colors.blueSoft, fg: colors.blue },
  uploading: { label: 'Uploading', bg: colors.blueSoft, fg: colors.blue },
  ready: { label: 'Ready', bg: colors.mint, fg: colors.brandDark },
  error: { label: 'Failed', bg: colors.dangerSoft, fg: colors.danger },
};

export function StatusPill({ status }: { status: string }) {
  const s = STATUS[status] ?? { label: status, bg: colors.border, fg: colors.muted };
  return (
    <View style={[styles.pill, { backgroundColor: s.bg }]}>
      <Text style={[styles.pillText, { color: s.fg }]}>{s.label}</Text>
    </View>
  );
}

/** Empty states are one of the few places the owl appears (brand guidelines). */
export function EmptyState({ title, body, action, owl = true }: { title: string; body: string; action?: ReactNode; owl?: boolean }) {
  return (
    <View style={styles.empty}>
      {owl && <OwlMark size={88} style={{ marginBottom: 4 }} />}
      <Text style={styles.emptyTitle}>{title}</Text>
      <Text style={styles.emptyBody}>{body}</Text>
      {action}
    </View>
  );
}

export function ProgressBar({ value }: { value: number }) {
  return (
    <View style={styles.track} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.round(value * 100) }}>
      <View style={[styles.fill, { width: `${Math.round(Math.max(0, Math.min(1, value)) * 100)}%` }]} />
    </View>
  );
}

/** Two or three side-by-side choices (language, tone...). */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <View style={styles.segment} accessibilityRole="radiogroup" accessibilityLabel={label}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={o.value}
            onPress={() => onChange(o.value)}
            style={[styles.segmentItem, on && styles.segmentOn]}
            accessibilityRole="radio"
            accessibilityState={{ selected: on }}
          >
            <Text style={[styles.segmentText, on && styles.segmentTextOn]}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  segment: { flexDirection: 'row', backgroundColor: colors.border, borderRadius: radius.sm, padding: 3, gap: 3 },
  segmentItem: { flex: 1, height: 38, borderRadius: radius.sm - 3, alignItems: 'center', justifyContent: 'center' },
  segmentOn: { backgroundColor: colors.surface, shadowColor: '#000', shadowOpacity: 0.06, shadowRadius: 3, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
  segmentText: { fontFamily: font.medium, fontSize: 14, color: colors.muted },
  segmentTextOn: { fontFamily: font.semibold, color: colors.brandDark },
  button: { height: 50, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 20 },
  buttonText: { fontSize: 15, fontFamily: font.bold },
  card: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: 14 },
  pill: { borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 3, alignSelf: 'flex-start' },
  pillText: { fontSize: 12, fontFamily: font.semibold },
  empty: { alignItems: 'center', padding: 24, gap: 8 },
  emptyTitle: { fontSize: 16, fontFamily: font.semibold, color: colors.heading, textAlign: 'center' },
  emptyBody: { fontFamily: font.regular, fontSize: 14, color: colors.muted, textAlign: 'center', lineHeight: 20, marginBottom: 8 },
  track: { height: 4, borderRadius: 2, backgroundColor: colors.border, overflow: 'hidden' },
  fill: { height: 4, backgroundColor: colors.brand },
});
