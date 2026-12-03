import { Ionicons } from '@expo/vector-icons';
import { Link, router, Stack, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';

import { Button, EmptyState } from '../../components/ui';
import type { Case } from '../../lib/api';
import { caseStatusLabel, raiseCount } from '../../lib/claimCheck';
import { api } from '../../lib/client';
import { colors, radius, font } from '../../theme';

export default function Cases() {
  const [cases, setCases] = useState<Case[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      setCases(await api.listCases());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load your checks.');
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  return (
    <>
      <Stack.Screen
        options={{
          headerRight: () => (
            <Pressable onPress={() => router.push('/case/new')} hitSlop={12} style={{ paddingHorizontal: 16 }} accessibilityRole="button" accessibilityLabel="New Claim Check">
              <Ionicons name="add-circle" size={28} color={colors.brand} />
            </Pressable>
          ),
        }}
      />
      <FlatList
        data={cases ?? []}
        keyExtractor={(c) => c.id}
        contentContainerStyle={styles.list}
        ItemSeparatorComponent={() => <View style={{ height: 10 }} />}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={async () => {
              setRefreshing(true);
              await load();
              setRefreshing(false);
            }}
            tintColor={colors.brand}
          />
        }
        ListHeaderComponent={error ? <Text style={styles.error}>{error}</Text> : undefined}
        ListEmptyComponent={
          cases && !error ? (
            <EmptyState
              title="Claim rejected or cut short?"
              body="Add the insurer's letter and your policy wording. Claim Check reads each reason against the exact clause and shows what to raise."
              action={<Button title="Start a Claim Check" onPress={() => router.push('/case/new')} />}
            />
          ) : undefined
        }
        renderItem={({ item }) => <CaseRow c={item} />}
      />
    </>
  );
}

function CaseRow({ c }: { c: Case }) {
  const findings = c.result?.findings ?? [];
  const raise = raiseCount(findings);
  const sub =
    c.status === 'done'
      ? raise > 0
        ? `${raise} point${raise === 1 ? '' : 's'} to raise`
        : 'No points to raise'
      : c.status === 'error'
        ? c.error_message || 'Check failed'
        : caseStatusLabel(c.status);
  const tone = c.status === 'done' && raise > 0 ? colors.danger : c.status === 'error' ? colors.danger : colors.muted;
  return (
    <Link href={{ pathname: '/case/[id]', params: { id: c.id } }} asChild>
      <Pressable style={({ pressed }) => [styles.row, pressed && { opacity: 0.8 }]} accessibilityRole="link">
        <View style={[styles.icon, { backgroundColor: raise > 0 ? colors.dangerSoft : colors.violetSoft }]}>
          <Ionicons name="folder-open-outline" size={20} color={raise > 0 ? colors.danger : colors.violet} />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={styles.title} numberOfLines={1}>
            {c.title}
          </Text>
          <Text style={[styles.sub, { color: tone }]} numberOfLines={1}>
            {sub} · {c.documents.length} document{c.documents.length === 1 ? '' : 's'}
          </Text>
        </View>
        <Ionicons name="chevron-forward" size={18} color={colors.muted} />
      </Pressable>
    </Link>
  );
}

const styles = StyleSheet.create({
  list: { padding: 20, paddingTop: 8 },
  row: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: 14, flexDirection: 'row', alignItems: 'center', gap: 12 },
  icon: { width: 40, height: 40, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 14, fontFamily: font.semibold, color: colors.text },
  sub: { fontFamily: font.regular, fontSize: 12.5 },
  error: { color: colors.danger, fontFamily: font.regular, fontSize: 13, marginBottom: 10 },
});
