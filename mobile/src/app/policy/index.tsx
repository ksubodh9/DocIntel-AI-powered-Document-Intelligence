import { Ionicons } from '@expo/vector-icons';
import { router, Stack } from 'expo-router';
import { useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';

import { IconTile } from '../../components/brand';
import { Button, EmptyState, StatusPill } from '../../components/ui';
import { usePolicies } from '../../hooks/usePolicies';
import { policySubtitle } from '../../lib/policyCard';
import { colors, font, radius } from '../../theme';

const PILL: Record<string, string> = { building: 'processing', draft: 'waiting', error: 'error' };

/** My policies: one Policy Card per policy the user has added. */
export default function Policies() {
  const { policies, error, reload } = usePolicies();
  const [refreshing, setRefreshing] = useState(false);

  return (
    <>
      <Stack.Screen
        options={{
          headerRight: () => (
            <Pressable onPress={() => router.push('/policy/new')} hitSlop={12} style={{ paddingHorizontal: 16 }} accessibilityRole="button" accessibilityLabel="Add a policy">
              <Ionicons name="add-circle" size={28} color={colors.brand} />
            </Pressable>
          ),
        }}
      />
      <FlatList
        data={policies ?? []}
        keyExtractor={(p) => p.id}
        contentContainerStyle={styles.list}
        ItemSeparatorComponent={() => <View style={{ height: 10 }} />}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={async () => {
              setRefreshing(true);
              await reload();
              setRefreshing(false);
            }}
            tintColor={colors.brand}
          />
        }
        ListHeaderComponent={error ? <Text style={styles.error}>{error}</Text> : undefined}
        ListEmptyComponent={
          policies ? (
            <EmptyState
              title="Add your policy"
              body="See your limits, waiting periods and exclusions in plain words, each with the page it comes from."
              action={<Button title="Add a policy" onPress={() => router.push('/policy/new')} style={{ alignSelf: 'stretch' }} />}
            />
          ) : undefined
        }
        renderItem={({ item }) => (
          <Pressable
            onPress={() => router.push({ pathname: '/policy/[id]', params: { id: item.id } })}
            style={({ pressed }) => [styles.row, pressed && { opacity: 0.85 }]}
            accessibilityRole="button"
          >
            <IconTile name="coverage" />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={styles.title} numberOfLines={1}>
                {item.title}
              </Text>
              <Text style={styles.sub} numberOfLines={1}>
                {policySubtitle(item)}
              </Text>
            </View>
            {PILL[item.status] ? <StatusPill status={PILL[item.status]} /> : <Ionicons name="chevron-forward" size={18} color={colors.muted} />}
          </Pressable>
        )}
      />
    </>
  );
}

const styles = StyleSheet.create({
  list: { padding: 20, paddingBottom: 40, flexGrow: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: 14 },
  title: { fontFamily: font.semibold, fontSize: 15, color: colors.heading },
  sub: { fontFamily: font.regular, fontSize: 12.5, color: colors.muted },
  error: { fontFamily: font.regular, fontSize: 13, color: colors.danger, marginBottom: 10 },
});
