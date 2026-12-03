import { Ionicons } from '@expo/vector-icons';
import Constants from 'expo-constants';
import { router } from 'expo-router';
import { useEffect, useState, type ReactNode } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';

import { Logo } from '../../components/brand';
import { useAppLock } from '../../context/AppLockContext';
import { useAuth } from '../../context/AuthContext';
import { useCases } from '../../hooks/useCases';
import { useDocuments } from '../../hooks/useDocuments';
import { usePolicies } from '../../hooks/usePolicies';
import { openCases } from '../../lib/attention';
import { config } from '../../lib/config';
import { remindersEnabled, remindersSupported, setRemindersEnabled } from '../../lib/reminders';
import { colors, radius, font } from '../../theme';

const soon = (what: string) => () => Alert.alert(what, 'Coming in a later update.');

export default function More() {
  const { session, signOut } = useAuth();
  const lock = useAppLock();
  const { docs } = useDocuments();
  const { cases } = useCases();
  const { policies } = usePolicies();
  const email = session?.user.email ?? '';
  const open = cases ? openCases(cases) : null;
  const supported = remindersSupported();
  const [reminders, setReminders] = useState(false);
  useEffect(() => {
    void remindersEnabled().then(setReminders);
  }, []);

  async function toggleReminders(on: boolean) {
    const result = await setRemindersEnabled(on);
    setReminders(result);
    if (on && !result) Alert.alert('Reminders are off', 'Allow notifications for BimaVani in your phone settings to get reminders.');
  }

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
        <Row icon="card-outline" label="My policies" value={policies ? String(policies.length) : ''} onPress={() => router.push('/policy')} />
        <Row icon="folder-open-outline" label="My cases" value={open === null ? '' : open > 0 ? `${open} open` : String(cases?.length ?? 0)} onPress={() => router.push('/cases')} />
        <Row icon="people-outline" label="Family members" value="Soon" onPress={soon('Family members')} />
        <Row icon="documents-outline" label="All documents" value={docs ? String(docs.length) : ''} onPress={() => router.push('/documents')} last />
      </Group>

      <Group>
        <Row icon="language-outline" label="Answer language" value="English" onPress={soon('Hindi answers')} />
        <View style={[styles.row, styles.rowBorder]}>
          <Ionicons name="lock-closed-outline" size={20} color={colors.brand} />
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
        <View style={[styles.row, styles.rowBorder]}>
          <Ionicons name="notifications-outline" size={20} color={colors.brand} />
          <View style={{ flex: 1 }}>
            <Text style={styles.rowLabel}>Reminders</Text>
            <Text style={styles.help}>
              {supported ? 'Renewals, cover starting and grievance deadlines, on this phone.' : 'Available in the next app update.'}
            </Text>
          </View>
          <Switch
            value={supported && reminders}
            disabled={!supported}
            onValueChange={(on) => void toggleReminders(on)}
            trackColor={{ true: colors.brand, false: colors.border }}
            accessibilityLabel="Reminders"
          />
        </View>
        <Row icon="shield-outline" label="Privacy: export or delete my data" onPress={soon('Export and delete')} />
        <Row icon="help-circle-outline" label="Help & support" onPress={soon('Help')} last />
      </Group>

      <View style={styles.brandFoot}>
        <Logo height={34} />
        <Text style={styles.footer}>
          Insurance, made understandable. BimaVani is independent: we are not an insurer, never sell insurance and never share
          your documents. Findings are points to raise, not legal or medical advice.
        </Text>
      </View>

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
      <Ionicons name={icon} size={20} color={colors.brand} />
      <Text style={[styles.rowLabel, { flex: 1 }]}>{label}</Text>
      {value ? <Text style={styles.value}>{value}</Text> : null}
      <Ionicons name="chevron-forward" size={18} color={colors.muted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  brandFoot: { alignItems: 'center', gap: 10, marginTop: 8 },
  container: { padding: 20, paddingTop: 8, gap: 16, paddingBottom: 32 },
  profile: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  avatar: { width: 52, height: 52, borderRadius: 26, backgroundColor: colors.brandDark, alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: colors.onDark, fontSize: 20, fontFamily: font.bold },
  name: { fontSize: 16, fontFamily: font.semibold, color: colors.text },
  muted: { fontFamily: font.regular, fontSize: 13, color: colors.muted },
  group: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 14 },
  rowBorder: { borderBottomWidth: 1, borderBottomColor: colors.border },
  rowLabel: { fontFamily: font.regular, fontSize: 14.5, color: colors.text },
  value: { fontFamily: font.regular, fontSize: 13.5, color: colors.muted },
  help: { fontFamily: font.regular, fontSize: 12, color: colors.muted, marginTop: 2 },
  footer: { fontFamily: font.regular, fontSize: 12.5, color: colors.muted, textAlign: 'center', lineHeight: 18 },
  signOut: { alignItems: 'center', padding: 12 },
  signOutText: { color: colors.danger, fontFamily: font.semibold, fontSize: 15 },
  version: { fontFamily: font.regular, fontSize: 11, color: colors.muted, textAlign: 'center' },
});
