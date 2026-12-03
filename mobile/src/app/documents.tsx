import { Ionicons } from '@expo/vector-icons';
import { router, Stack } from 'expo-router';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';

import { DocumentRow } from '../components/DocumentRow';
import { UploadList } from '../components/UploadList';
import { Button, EmptyState } from '../components/ui';
import { useDocuments } from '../hooks/useDocuments';
import { colors, font } from '../theme';

export default function Documents() {
  const { docs, error, refreshing, refresh } = useDocuments();

  return (
    <>
      <Stack.Screen
        options={{
          headerRight: () => (
            <Pressable onPress={() => router.push('/add')} hitSlop={12} style={{ paddingHorizontal: 16 }} accessibilityRole="button" accessibilityLabel="Add documents">
              <Ionicons name="add-circle" size={28} color={colors.brand} />
            </Pressable>
          ),
        }}
      />
      <FlatList
        data={docs ?? []}
        keyExtractor={(d) => d.id}
        renderItem={({ item }) => <DocumentRow doc={item} />}
        contentContainerStyle={styles.list}
        ItemSeparatorComponent={() => <View style={{ height: 10 }} />}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.brand} />}
        ListHeaderComponent={
          <View style={{ gap: 12, marginBottom: 12 }}>
            <UploadList />
            {error && <Text style={styles.error}>{error}</Text>}
          </View>
        }
        ListEmptyComponent={
          docs && !error ? (
            <EmptyState
              title="No documents yet"
              body="Policies, rejection letters, discharge summaries and bills you add appear here."
              action={<Button title="Add documents" onPress={() => router.push('/add')} />}
            />
          ) : undefined
        }
      />
    </>
  );
}

const styles = StyleSheet.create({
  list: { padding: 20, paddingTop: 8 },
  error: { color: colors.danger, fontFamily: font.regular, fontSize: 13 },
});
