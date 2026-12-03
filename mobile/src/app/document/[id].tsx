import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Button, Card, StatusPill } from '../../components/ui';
import type { DocumentDetail, StatusResponse } from '../../lib/api';
import { api } from '../../lib/client';
import { formatBytes } from '../../lib/files';
import { colors, font } from '../../theme';

export default function DocumentScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [doc, setDoc] = useState<DocumentDetail | null>(null);
  const [status, setStatus] = useState<StatusResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    try {
      const [d, s] = await Promise.all([api.getDocument(id), api.getStatus(id)]);
      setDoc(d);
      setStatus(s);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load this document.');
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  // Keep checking while the server is still reading the document.
  const pending = status?.status === 'queued' || status?.status === 'processing';
  useEffect(() => {
    if (!pending) return;
    const t = setInterval(() => void load(), 3000);
    return () => clearInterval(t);
  }, [pending, load]);

  function confirmDelete() {
    Alert.alert('Delete this document?', 'The file and everything read from it are removed from BimaVani.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          setDeleting(true);
          try {
            await api.deleteDocument(id);
            router.back();
          } catch (e) {
            setDeleting(false);
            Alert.alert('Could not delete', e instanceof Error ? e.message : 'Please try again.');
          }
        },
      },
    ]);
  }

  if (!doc) {
    return (
      <View style={styles.center}>
        {error ? <Text style={styles.error}>{error}</Text> : <ActivityIndicator color={colors.brand} />}
      </View>
    );
  }

  const name = doc.original_filename || doc.filename;
  return (
    <>
      <Stack.Screen options={{ title: name }} />
      <ScrollView contentContainerStyle={styles.container}>
        <Card style={{ gap: 10 }}>
          <View style={styles.row}>
            <Text style={styles.name}>{name}</Text>
            <StatusPill status={status?.status ?? doc.status} />
          </View>
          <Text style={styles.meta}>
            {[doc.page_count ? `${doc.page_count} page${doc.page_count === 1 ? '' : 's'}` : null, formatBytes(doc.file_size), doc.created_at ? new Date(doc.created_at).toLocaleDateString() : null]
              .filter(Boolean)
              .join(' · ')}
          </Text>
          {pending && <Text style={styles.note}>Reading the document. This usually takes under a minute.</Text>}
          {status?.status === 'error' && <Text style={styles.error}>{status.error_message || 'This document could not be read.'}</Text>}
        </Card>

        {doc.document_type && (
          <Card style={{ gap: 4 }}>
            <Text style={styles.label}>Type</Text>
            <Text style={styles.value}>{doc.document_type}</Text>
          </Card>
        )}

        {doc.short_summary && (
          <Card style={{ gap: 4 }}>
            <Text style={styles.label}>Summary</Text>
            <Text style={styles.value}>{doc.short_summary}</Text>
          </Card>
        )}

        {status?.status === 'ready' && (
          <Button title="Ask about this document" onPress={() => router.push({ pathname: '/ask/[id]', params: { id: doc.id, name } })} />
        )}

        <Button title="Delete document" variant="danger" onPress={confirmDelete} loading={deleting} style={{ marginTop: 12 }} />
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  container: { padding: 20, gap: 12 },
  row: { flexDirection: 'row', gap: 8, alignItems: 'flex-start' },
  name: { flex: 1, fontSize: 16, fontFamily: font.semibold, color: colors.text },
  meta: { fontFamily: font.regular, fontSize: 13, color: colors.muted },
  note: { fontFamily: font.regular, fontSize: 13, color: colors.blue },
  label: { fontSize: 12, fontFamily: font.semibold, color: colors.muted, textTransform: 'uppercase', letterSpacing: 0.5 },
  value: { fontFamily: font.regular, fontSize: 14, color: colors.text, lineHeight: 20 },
  error: { color: colors.danger, fontFamily: font.regular, fontSize: 13 },
});
