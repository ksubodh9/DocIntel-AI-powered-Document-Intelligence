import { Ionicons } from '@expo/vector-icons';
import { Link } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { DocumentDetail } from '../lib/api';
import { extensionOf, formatBytes } from '../lib/files';
import { colors, radius, font } from '../theme';
import { StatusPill } from './ui';

function iconFor(name: string): keyof typeof Ionicons.glyphMap {
  const ext = extensionOf(name);
  if (['.jpg', '.jpeg', '.png', '.bmp', '.tiff', '.gif'].includes(ext)) return 'image-outline';
  if (['.xlsx', '.xls', '.csv'].includes(ext)) return 'grid-outline';
  return 'document-text-outline';
}

export function DocumentRow({ doc, onPress }: { doc: DocumentDetail; onPress?: () => void }) {
  const name = doc.original_filename || doc.filename;
  const meta = [doc.document_type, doc.page_count ? `${doc.page_count} page${doc.page_count === 1 ? '' : 's'}` : null, formatBytes(doc.file_size)]
    .filter(Boolean)
    .join(' · ');
  const body = (
    <>
        <View style={styles.icon}>
          <Ionicons name={iconFor(name)} size={20} color={colors.blue} />
        </View>
        <View style={styles.text}>
          <Text style={styles.name} numberOfLines={1}>
            {name}
          </Text>
          <Text style={styles.meta} numberOfLines={1}>
            {meta}
          </Text>
        </View>
        {doc.status !== 'ready' && <StatusPill status={doc.status} />}
        <Ionicons name="chevron-forward" size={18} color={colors.muted} />
    </>
  );
  if (onPress) {
    return (
      <Pressable onPress={onPress} style={({ pressed }) => [styles.row, pressed && { opacity: 0.8 }]} accessibilityRole="button">
        {body}
      </Pressable>
    );
  }
  return (
    <Link href={{ pathname: '/document/[id]', params: { id: doc.id } }} asChild>
      <Pressable style={({ pressed }) => [styles.row, pressed && { opacity: 0.8 }]} accessibilityRole="link">
        {body}
      </Pressable>
    </Link>
  );
}

const styles = StyleSheet.create({
  row: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  icon: { width: 40, height: 40, borderRadius: radius.sm, backgroundColor: colors.blueSoft, alignItems: 'center', justifyContent: 'center' },
  text: { flex: 1, gap: 2 },
  name: { fontSize: 14, fontFamily: font.semibold, color: colors.text },
  meta: { fontFamily: font.regular, fontSize: 12.5, color: colors.muted },
});
