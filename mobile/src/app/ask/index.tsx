import { router } from 'expo-router';
import { ScrollView, StyleSheet, Text } from 'react-native';

import { DocumentRow } from '../../components/DocumentRow';
import { Button, EmptyState } from '../../components/ui';
import { useDocuments } from '../../hooks/useDocuments';
import type { DocumentDetail } from '../../lib/api';
import { colors, font } from '../../theme';

const looksLikePolicy = (d: DocumentDetail) =>
  /polic|wording|insur|schedule|mediclaim|health/i.test(`${d.original_filename ?? d.filename} ${d.document_type ?? ''}`);

/** "Am I covered?" starts by choosing which policy to ask. */
export default function AskPicker() {
  const { docs, error } = useDocuments();
  const ready = (docs ?? []).filter((d) => d.status === 'ready');
  const policies = ready.filter(looksLikePolicy);
  const others = ready.filter((d) => !looksLikePolicy(d));

  const open = (d: DocumentDetail) =>
    router.replace({ pathname: '/ask/[id]', params: { id: d.id, name: d.original_filename || d.filename } });

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.lead}>Choose the policy to ask about. Answers come only from that document, with the page they're on.</Text>
      {error && <Text style={styles.error}>{error}</Text>}
      {docs && ready.length === 0 && (
        <EmptyState
          title="Add your policy first"
          body="Scan or upload the policy wording (the full terms and conditions), then ask in your own words."
          action={<Button title="Add documents" onPress={() => router.push('/add')} />}
        />
      )}
      {policies.length > 0 && <Text style={styles.h2}>Looks like a policy</Text>}
      {policies.map((d) => (
        <PickRow key={d.id} d={d} onPress={() => open(d)} />
      ))}
      {others.length > 0 && <Text style={styles.h2}>{policies.length ? 'Other documents' : 'Your documents'}</Text>}
      {others.map((d) => (
        <PickRow key={d.id} d={d} onPress={() => open(d)} />
      ))}
    </ScrollView>
  );
}

function PickRow({ d, onPress }: { d: DocumentDetail; onPress: () => void }) {
  return <DocumentRow doc={d} onPress={onPress} />;
}

const styles = StyleSheet.create({
  container: { padding: 20, gap: 10 },
  lead: { fontFamily: font.regular, fontSize: 14, color: colors.muted, lineHeight: 20, marginBottom: 4 },
  h2: { fontSize: 13, fontFamily: font.bold, color: colors.muted, textTransform: 'uppercase', letterSpacing: 0.5, marginTop: 8 },
  error: { color: colors.danger, fontFamily: font.regular, fontSize: 13 },
});
