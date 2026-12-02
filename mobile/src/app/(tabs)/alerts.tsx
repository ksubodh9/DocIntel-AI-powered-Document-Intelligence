import { useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';

import { AlertRow } from '../../components/AlertRow';
import { useCases } from '../../hooks/useCases';
import { useDocuments } from '../../hooks/useDocuments';
import { attentionItems, filterItems, type AlertFilter } from '../../lib/attention';
import { colors, radius } from '../../theme';

const FILTERS: { key: AlertFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'action', label: 'Action' },
  { key: 'claims', label: 'Claims' },
  { key: 'documents', label: 'Documents' },
];

export default function Alerts() {
  const { docs, refreshing, refresh } = useDocuments();
  const { cases, reload } = useCases();
  const [filter, setFilter] = useState<AlertFilter>('all');
  const all = attentionItems(docs, cases);
  const items = filterItems(all, filter);

  return (
    <ScrollView
      contentContainerStyle={styles.container}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => {
            void refresh();
            void reload();
          }}
          tintColor={colors.brand}
        />
      }
    >
      <Text style={styles.lead}>Each one comes from your documents or a check you ran.</Text>
      <View style={styles.chips} accessibilityRole="tablist">
        {FILTERS.map((f) => {
          const on = f.key === filter;
          const n = filterItems(all, f.key).length;
          return (
            <Pressable key={f.key} onPress={() => setFilter(f.key)} style={[styles.chip, on && styles.chipOn]} accessibilityRole="tab" accessibilityState={{ selected: on }}>
              <Text style={[styles.chipText, on && { color: '#FFFFFF' }]}>
                {f.label}
                {n > 0 ? ` ${n}` : ''}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {items.length === 0 && docs && cases && (
        <View style={styles.empty}>
          <Text style={styles.emptyTitle}>{filter === 'all' ? 'All clear' : 'Nothing here'}</Text>
          <Text style={styles.emptyBody}>
            Points to raise from Claim Check and documents that need attention show here. Dates from your policy, like when a
            waiting period ends, are coming next.
          </Text>
        </View>
      )}
      <View style={{ gap: 10 }}>
        {items.map((i) => (
          <AlertRow key={i.id} item={i} />
        ))}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 20, paddingTop: 8, gap: 14 },
  lead: { fontSize: 13.5, color: colors.muted },
  chips: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  chip: { borderRadius: radius.pill, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, paddingHorizontal: 14, paddingVertical: 8 },
  chipOn: { backgroundColor: colors.brand, borderColor: colors.brand },
  chipText: { fontSize: 13, fontWeight: '600', color: colors.text },
  empty: { alignItems: 'center', padding: 24, gap: 8 },
  emptyTitle: { fontSize: 16, fontWeight: '600', color: colors.text },
  emptyBody: { fontSize: 13.5, color: colors.muted, textAlign: 'center', lineHeight: 20 },
});
