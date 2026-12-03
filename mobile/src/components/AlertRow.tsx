import { Ionicons } from '@expo/vector-icons';
import { Link } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { AttentionItem } from '../lib/attention';
import { colors, radius, font } from '../theme';

const TONE = {
  danger: { fg: colors.danger, bg: colors.dangerSoft },
  warn: { fg: colors.warn, bg: colors.warnSoft },
  info: { fg: colors.blue, bg: colors.blueSoft },
};

export function AlertRow({ item }: { item: AttentionItem }) {
  const t = TONE[item.tone];
  const icon: keyof typeof Ionicons.glyphMap =
    item.kind === 'claim' ? 'folder-open-outline' : item.kind === 'policy' ? 'calendar-outline' : item.tone === 'info' ? 'time-outline' : 'document-text-outline';
  return (
    <Link href={item.href as never} asChild>
      <Pressable style={({ pressed }) => [styles.row, pressed && { opacity: 0.85 }]} accessibilityRole="link">
        <View style={[styles.icon, { backgroundColor: t.bg }]}>
          <Ionicons name={icon} size={20} color={t.fg} />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={styles.title} numberOfLines={2}>
            {item.title}
          </Text>
          <Text style={[styles.sub, item.action && item.tone === 'danger' ? { color: colors.danger } : null]} numberOfLines={2}>
            {item.subtitle}
          </Text>
        </View>
        <Ionicons name="chevron-forward" size={18} color={colors.muted} />
      </Pressable>
    </Link>
  );
}

const styles = StyleSheet.create({
  row: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: 14, flexDirection: 'row', gap: 12, alignItems: 'center' },
  icon: { width: 40, height: 40, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 14, fontFamily: font.semibold, color: colors.text },
  sub: { fontFamily: font.regular, fontSize: 12.5, color: colors.muted },
});
