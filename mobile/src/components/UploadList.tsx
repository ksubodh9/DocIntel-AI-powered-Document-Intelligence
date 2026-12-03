import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useUploads } from '../context/UploadsContext';
import { colors, font } from '../theme';
import { Card, ProgressBar, StatusPill } from './ui';

/** Uploads in flight or just finished. Renders nothing when the queue is empty. */
export function UploadList() {
  const { jobs, queue } = useUploads();
  if (jobs.length === 0) return null;
  const anyFinished = jobs.some((j) => j.phase === 'ready' || j.phase === 'error');

  return (
    <View style={styles.wrap}>
      <View style={styles.head}>
        <Text style={styles.title}>Uploads</Text>
        {anyFinished && (
          <Pressable onPress={() => queue.clearFinished()} hitSlop={12} accessibilityRole="button">
            <Text style={styles.link}>Clear finished</Text>
          </Pressable>
        )}
      </View>
      {jobs.map((j) => (
        <Card key={j.id} style={styles.card}>
          <View style={styles.row}>
            <Text style={styles.name} numberOfLines={1}>
              {j.name}
            </Text>
            <StatusPill status={j.phase} />
          </View>
          {j.phase === 'uploading' && <ProgressBar value={j.progress} />}
          {j.phase === 'processing' && <Text style={styles.note}>Reading the document. You can leave this screen.</Text>}
          {j.phase === 'error' && <Text style={styles.error}>{j.error}</Text>}
        </Card>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 8 },
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  title: { fontSize: 16, fontFamily: font.semibold, color: colors.text },
  link: { fontSize: 13, fontFamily: font.semibold, color: colors.brand },
  card: { gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  name: { flex: 1, fontSize: 14, fontFamily: font.semibold, color: colors.text },
  note: { fontFamily: font.regular, fontSize: 12.5, color: colors.muted },
  error: { fontFamily: font.regular, fontSize: 12.5, color: colors.danger },
});
