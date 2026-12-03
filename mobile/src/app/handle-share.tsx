import { router } from 'expo-router';
import { useIncomingShare } from 'expo-sharing';
import { useEffect, useRef } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import { UploadList } from '../components/UploadList';
import { Button } from '../components/ui';
import { useUploads } from '../context/UploadsContext';
import { sharedToUploads } from '../lib/shared';
import { colors, font } from '../theme';

export default function HandleShare() {
  const { resolvedSharedPayloads, isResolving, error, clearSharedPayloads } = useIncomingShare();
  const { queue } = useUploads();
  const handled = useRef(false);
  const skipped = useRef(0);

  useEffect(() => {
    if (handled.current || isResolving || resolvedSharedPayloads.length === 0) return;
    handled.current = true;
    const { uploads, skipped: s } = sharedToUploads(resolvedSharedPayloads);
    skipped.current = s;
    if (uploads.length) queue.add(uploads);
    // Uploads read the cached copies, so clear only after the queue is done
    // with them; expo-sharing also removes copies older than 24 hours.
  }, [isResolving, resolvedSharedPayloads, queue]);

  const busy = queue.jobs.some((j) => j.phase === 'waiting' || j.phase === 'uploading');

  function done() {
    if (!busy) clearSharedPayloads();
    router.replace('/');
  }

  return (
    <View style={styles.container}>
      {isResolving && (
        <View style={styles.center}>
          <ActivityIndicator color={colors.brand} />
          <Text style={styles.muted}>Getting the shared files…</Text>
        </View>
      )}
      {error && <Text style={styles.error}>Couldn't open what was shared: {error.message}</Text>}
      {!isResolving && handled.current && skipped.current > 0 && (
        <Text style={styles.muted}>Text and links can't be added as documents, so {skipped.current} item(s) were skipped.</Text>
      )}
      {!isResolving && !error && resolvedSharedPayloads.length === 0 && <Text style={styles.muted}>Nothing was shared.</Text>}
      <UploadList />
      <Button title="Go to home" onPress={done} style={{ marginTop: 'auto' }} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 20, gap: 12 },
  center: { alignItems: 'center', gap: 10, padding: 24 },
  muted: { fontFamily: font.regular, fontSize: 14, color: colors.muted },
  error: { fontFamily: font.regular, fontSize: 14, color: colors.danger },
});
