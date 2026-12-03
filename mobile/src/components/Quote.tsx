import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { colors, radius, font } from '../theme';

/**
 * A verbatim excerpt from a document with where it came from. Long quotes
 * start collapsed; tap to expand.
 */
export function Quote({ text, source, verified = false, onOpen }: { text: string; source: string; verified?: boolean; onOpen?: () => void }) {
  const long = text.length > 220;
  const [open, setOpen] = useState(!long);
  return (
    <Pressable
      onPress={() => long && setOpen(!open)}
      disabled={!long}
      style={styles.wrap}
      accessibilityRole={long ? 'button' : undefined}
      accessibilityHint={long ? (open ? 'Collapse quote' : 'Show full quote') : undefined}
    >
      <View style={styles.head}>
        <Text style={styles.source}>{source}</Text>
        {verified && <Text style={styles.verified}>✓ Exact words</Text>}
      </View>
      <Text style={styles.text} numberOfLines={open ? undefined : 4}>
        “{text.trim()}”
      </Text>
      {long && <Text style={styles.more}>{open ? 'Show less' : 'Show more'}</Text>}
      {onOpen && (
        <Text onPress={onOpen} style={styles.more} accessibilityRole="link">
          Open page
        </Text>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: { borderLeftWidth: 3, borderLeftColor: colors.brand, backgroundColor: colors.brandSoft, borderRadius: radius.sm, padding: 10, gap: 4 },
  head: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  source: { fontSize: 12, fontFamily: font.semibold, color: colors.brandDark, flexShrink: 1 },
  verified: { fontSize: 11, fontFamily: font.semibold, color: colors.brand },
  text: { fontFamily: font.regular, fontSize: 13.5, color: colors.text, lineHeight: 19 },
  more: { fontSize: 12, fontFamily: font.semibold, color: colors.brand },
});

export function citationSource(c: { page: number; section?: string | null; document_name?: string | null }): string {
  return [c.document_name, c.section ? `Clause ${c.section}` : null, `Page ${c.page}`].filter(Boolean).join(' · ');
}
