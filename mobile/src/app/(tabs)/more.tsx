import { Ionicons } from '@expo/vector-icons';
import Constants from 'expo-constants';
import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';

import { useAppLock } from '../../context/AppLockContext';
import { useAuth } from '../../context/AuthContext';
import { useCases } from '../../hooks/useCases';
import { useDocuments } from '../../hooks/useDocuments';
import { openCases } from '../../lib/attention';
import { config } from '../../lib/config';
import { colors, radius } from '../../theme';

const soon = (what: string) => () => Alert.alert(what, 'Coming in a later update.');

export default function More() {
  const { session, signOut } = useAuth();
  const lock = useAppLock();
  const { docs } = useDocuments();
  const { cases } = useCases();
  const email = session?.user.email ?? '';
  const open = cases ? openCases(cases) : null;

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <View style={styles.profile}>
        <View style={styles.avatar}>
          <Text style={styles.avatarText}>{(email[0] ?? '?').toUpperCase()}</Text>
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.name} numberOfLines={1}>
            {email || 'Signed in'}
          </Text>
          <Text style={styles.muted}>Free plan</Text>
        </View>
      </View>

      <Group>
        <Row icon="card-outline" label="My policies" value="Soon" onPress={soon('Policy Cards')} />
        <Row icon="folder-open-outline" label="My cases" value={open === null ? '' : open > 0 ? `${open} open` : String(cases?.length ?? 0)} onPress={() => router.push('/cases')} />
        <Row icon="people-outline" label="Family members" value="Soon" onPress={soon('Family members')} />
        <Row icon="documents-outline" label="All documents" value={docs ? String(docs.length) : ''} onPress={() => router.push('/documents')} last />
      </Group>

      <Group>
        <Row icon="language-outline" label="Answer language" value="English" onPress={soon('Hindi answers')} />
        <View style={[styles.row, styles.rowBorder]}>
          <Ionicons name="lock-closed-outline" size={20} color={colors.muted} />
          <View style={{ flex: 1 }}>
            <Text style={styles.rowLabel}>App lock</Text>
            {!lock.canAuthenticate && <Text style={styles.help}>Set up a screen lock or fingerprint on your phone first.</Text>}
          </View>
          <Switch
            value={lock.enabled && lock.canAuthenticate}
            disabled={!lock.canAuthenticate}
            onValueChange={(on) => void lock.setEnabled(on)}
            trackColor={{ true: colors.brand, false: colors.border }}
            accessibilityLabel="App lock"
          />
        </View>
        <Row icon="shield-outline" label="Privacy: export or delete my data" onPress={soon('Export and delete')} />
        <Row icon="help-circle-outline" label="Help & support" onPress={soon('Help')} last />
      </Group>

      <Text style={styles.footer}>We never sell insurance or share your documents. Findings are points to raise, not legal advice.</Text>

      <Pressable
        onPress={() =>
          Alert.alert('Sign out?', undefined, [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Sign out', style: 'destructive', onPress: () => void signOut() },
          ])
        }
        style={styles.signOut}
        accessibilityRole="button"
      >
        <Text style={styles.signOutText}>Sign out</Text>
      </Pressable>
      <Text style={styles.version} selectable>
        Version {Constants.expoConfig?.version ?? '—'} · {config.apiBase}
      </Text>
    </ScrollView>
  );
}

function Group({ children }: { children: ReactNode }) {
  return <View style={styles.group}>{children}</View>;
}

function Row({ icon, label, value, onPress, last }: { icon: keyof typeof Ionicons.glyphMap; label: string; value?: string; onPress: () => void; last?: boolean }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.row, !last && styles.rowBorder, pressed && { backgroundColor: colors.bg }]} accessibilityRole="button">
      <Ionicons name={icon} size={20} color={colors.muted} />
      <Text style={[styles.rowLabel, { flex: 1 }]}>{label}</Text>
      {value ? <Text style={styles.value}>{value}</Text> : null}
      <Ionicons name="chevron-forward" size={18} color={colors.muted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: { padding: 20, paddingTop: 8, gap: 16, paddingBottom: 32 },
  profile: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  avatar: { width: 52, height: 52, borderRadius: 26, backgroundColor: colors.brand, alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: '#FFFFFF', fontSize: 20, fontWeight: '700' },
  name: { fontSize: 16, fontWeight: '600', color: colors.text },
  muted: { fontSize: 13, color: colors.muted },
  group: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 14 },
  rowBorder: { borderBottomWidth: 1, borderBottomColor: colors.border },
  rowLabel: { fontSize: 14.5, color: colors.text },
  value: { fontSize: 13.5, color: colors.muted },
  help: { fontSize: 12, color: colors.muted, marginTop: 2 },
  footer: { fontSize: 12.5, color: colors.muted, textAlign: 'center', lineHeight: 18 },
  signOut: { alignItems: 'center', padding: 12 },
  signOutText: { color: colors.danger, fontWeight: '600', fontSize: 15 },
  version: { fontSize: 11, color: colors.muted, textAlign: 'center' },
});
