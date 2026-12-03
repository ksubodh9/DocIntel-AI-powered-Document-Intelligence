import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { UploadList } from '../components/UploadList';
import { useUploads } from '../context/UploadsContext';
import { pickFiles, scanDocument, scannerAvailable } from '../lib/intake';
import { colors, radius, font } from '../theme';

export default function AddDocuments() {
  const { queue } = useUploads();
  const [busy, setBusy] = useState(false);
  const canScan = scannerAvailable();

  async function run(source: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    try {
      await source();
    } catch (e) {
      Alert.alert('Something went wrong', e instanceof Error ? e.message : 'Please try again.');
    } finally {
      setBusy(false);
    }
  }

  const scan = () =>
    run(async () => {
      const file = await scanDocument();
      if (file) queue.add([file]);
    });

  const pick = () =>
    run(async () => {
      const files = await pickFiles();
      if (files.length) queue.add(files);
    });

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.lead}>Policy wording, schedule, rejection letter, discharge summary or bills.</Text>

      <Option
        icon="scan-outline"
        title="Scan paper documents"
        body={canScan ? 'Edges are found and cropped for you. Scan every page, then tap Save.' : "This phone can't run the scanner. Take photos and use Choose files instead."}
        onPress={scan}
        disabled={!canScan || busy}
        tint={colors.blue}
        bg={colors.blueSoft}
      />
      <Option
        icon="folder-open-outline"
        title="Choose files"
        body="PDFs, photos, Word or Excel files from your phone. Up to 50 MB each."
        onPress={pick}
        disabled={busy}
        tint={colors.brand}
        bg={colors.brandSoft}
      />
      <View style={styles.hint}>
        <Ionicons name="logo-whatsapp" size={20} color={colors.brand} />
        <Text style={styles.hintText}>
          Got it on WhatsApp or email? Open the file there, tap Share, and choose BimaVani.
        </Text>
      </View>

      <UploadList />

      <Pressable onPress={() => router.back()} style={styles.done} accessibilityRole="button">
        <Text style={styles.doneText}>Done</Text>
      </Pressable>
    </ScrollView>
  );
}

function Option(props: {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  body: string;
  onPress: () => void;
  disabled?: boolean;
  tint: string;
  bg: string;
}) {
  return (
    <Pressable
      onPress={props.onPress}
      disabled={props.disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled: props.disabled }}
      style={({ pressed }) => [styles.option, { opacity: props.disabled ? 0.5 : pressed ? 0.85 : 1 }]}
    >
      <View style={[styles.optionIcon, { backgroundColor: props.bg }]}>
        <Ionicons name={props.icon} size={26} color={props.tint} />
      </View>
      <View style={{ flex: 1, gap: 3 }}>
        <Text style={styles.optionTitle}>{props.title}</Text>
        <Text style={styles.optionBody}>{props.body}</Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: { padding: 20, gap: 12 },
  lead: { fontFamily: font.regular, fontSize: 14, color: colors.muted, marginBottom: 4 },
  option: { flexDirection: 'row', gap: 14, alignItems: 'center', backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: 16 },
  optionIcon: { width: 52, height: 52, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  optionTitle: { fontSize: 15, fontFamily: font.semibold, color: colors.text },
  optionBody: { fontFamily: font.regular, fontSize: 13, color: colors.muted, lineHeight: 18 },
  hint: { flexDirection: 'row', gap: 10, padding: 14, borderRadius: radius.md, backgroundColor: colors.brandSoft, marginBottom: 8 },
  hintText: { flex: 1, fontFamily: font.regular, fontSize: 13, color: colors.brandDark, lineHeight: 18 },
  done: { alignItems: 'center', padding: 16 },
  doneText: { fontSize: 15, fontFamily: font.bold, color: colors.brand },
});
