import { Ionicons } from '@expo/vector-icons';
import { Link, router } from 'expo-router';
import { Alert, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AlertRow } from '../../components/AlertRow';
import { UploadList } from '../../components/UploadList';
import { useUploads } from '../../context/UploadsContext';
import { useCases } from '../../hooks/useCases';
import { useDocuments } from '../../hooks/useDocuments';
import { attentionItems, openCases, totalPointsToRaise } from '../../lib/attention';
import { scanDocument, scannerAvailable } from '../../lib/intake';
import { colors, radius } from '../../theme';

function greeting(d = new Date()): string {
  const h = d.getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

export default function Home() {
  const { docs, error, refreshing, refresh } = useDocuments();
  const { cases, reload: reloadCases } = useCases();
  const { queue } = useUploads();

  async function scan() {
    if (!scannerAvailable()) {
      Alert.alert('Scanner unavailable', "This phone can't run the document scanner. Use Upload to add a PDF or photo instead.");
      return;
    }
    try {
      const file = await scanDocument();
      if (file) queue.add([file]);
    } catch (e) {
      Alert.alert('Scan failed', e instanceof Error ? e.message : 'Please try again.');
    }
  }

  const items = attentionItems(docs, cases);
  const needsAction = items.some((i) => i.action);
  const firstRun = docs !== null && cases !== null && docs.length === 0 && cases.length === 0;

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView
        contentContainerStyle={styles.container}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              void refresh();
              void reloadCases();
            }}
            tintColor={colors.brand}
          />
        }
      >
        <View style={styles.header}>
          <View style={styles.brandRow}>
            <Ionicons name="shield-checkmark" size={28} color={colors.brand} />
            <Text style={styles.brand}>DocIntel</Text>
          </View>
          <Pressable onPress={() => router.push('/alerts')} style={styles.bell} accessibilityRole="button" accessibilityLabel={needsAction ? 'Alerts, some need action' : 'Alerts'}>
            <Ionicons name="notifications-outline" size={22} color={colors.text} />
            {needsAction && <View style={styles.dot} />}
          </Pressable>
        </View>

        {firstRun ? <FirstRun onScan={() => void scan()} /> : (
          <>
            <View>
              <Text style={styles.greeting}>{greeting()}</Text>
              <Text style={styles.h1}>Your family's cover</Text>
            </View>

            <View style={styles.summary}>
              <View style={styles.stats}>
                <Stat value={docs ? String(docs.length) : '–'} label="Documents" />
                <Stat value={cases ? String(openCases(cases)) : '–'} label={cases && openCases(cases) === 1 ? 'Open case' : 'Open cases'} />
                <Stat value={cases ? String(totalPointsToRaise(cases)) : '–'} label="Points to raise" />
              </View>
              <View style={styles.tip}>
                <Ionicons name="information-circle-outline" size={20} color="#9EE0CC" />
                <Text style={styles.tipText}>
                  {items[0]?.action ? items[0].title : 'Add your policy wording and schedule. Policy Cards and coverage dates are built from them.'}
                </Text>
              </View>
            </View>

            <QuickActions onScan={() => void scan()} />
            <UploadList />

            <View style={styles.sectionHead}>
              <Text style={styles.h2}>Needs your attention</Text>
              {items.length > 3 && (
                <Link href="/alerts" style={styles.link}>
                  See all
                </Link>
              )}
            </View>
            {error && <Text style={styles.error}>{error}</Text>}
            {items.length === 0 && docs && <Text style={styles.muted}>Nothing right now. New findings and dates from your documents will show here.</Text>}
            <View style={{ gap: 10 }}>
              {items.slice(0, 3).map((i) => (
                <AlertRow key={i.id} item={i} />
              ))}
            </View>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function FirstRun({ onScan }: { onScan: () => void }) {
  return (
    <View style={{ gap: 14 }}>
      <View style={{ gap: 8 }}>
        <Text style={styles.heroTitle}>Your health insurance second opinion</Text>
        <Text style={styles.heroBody}>See what your policy really covers and check claim rejections. Every answer is quoted from your own documents.</Text>
      </View>
      <BigCard icon="checkmark-done-outline" title="Claim Check" body="Review a rejection" fg={colors.violet} bg={colors.violetSoft} onPress={() => router.push('/case/new')} />
      <BigCard icon="chatbubble-ellipses-outline" title="Am I covered?" body="Ask about your policy" fg={colors.brand} bg={colors.brandSoft} onPress={() => router.push('/ask')} />
      <View style={{ flexDirection: 'row', gap: 12 }}>
        <BigCard small soon icon="card-outline" title="Policy Card" body="Limits, waits, exclusions" fg={colors.warn} bg={colors.warnSoft} />
        <BigCard small soon icon="git-compare-outline" title="Renewal changes" body="What changed this year" fg={colors.blue} bg={colors.blueSoft} />
      </View>
      <View style={styles.trust}>
        <Ionicons name="checkmark-circle" size={18} color={colors.brand} />
        <Text style={styles.trustText}>Quotes are matched word for word against your documents</Text>
      </View>
      <Pressable onPress={onScan} style={styles.primary} accessibilityRole="button">
        <Ionicons name="scan-outline" size={20} color="#FFFFFF" />
        <Text style={styles.primaryText}>Upload or scan documents</Text>
      </Pressable>
      <Pressable onPress={() => router.push('/add')} style={{ alignItems: 'center', padding: 4 }} accessibilityRole="button">
        <Text style={styles.link}>Choose files instead</Text>
      </Pressable>
    </View>
  );
}

function BigCard(props: {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  body: string;
  fg: string;
  bg: string;
  onPress?: () => void;
  small?: boolean;
  soon?: boolean;
}) {
  return (
    <Pressable
      onPress={props.soon ? () => Alert.alert(props.title, 'Coming in the next update.') : props.onPress}
      style={({ pressed }) => [styles.big, props.small && { flex: 1, flexDirection: 'column', alignItems: 'flex-start' }, pressed && { opacity: 0.85 }]}
      accessibilityRole="button"
      accessibilityLabel={props.soon ? `${props.title}, coming soon` : props.title}
    >
      <View style={[styles.bigIcon, { backgroundColor: props.bg }, props.soon && { opacity: 0.6 }]}>
        <Ionicons name={props.icon} size={24} color={props.fg} />
      </View>
      <View style={{ flex: props.small ? undefined : 1, gap: 2 }}>
        <Text style={styles.bigTitle}>{props.title}</Text>
        <Text style={styles.bigBody}>{props.body}</Text>
      </View>
      {props.soon ? <Text style={styles.soon}>SOON</Text> : !props.small && <Ionicons name="chevron-forward" size={18} color={colors.muted} />}
    </Pressable>
  );
}

function QuickActions({ onScan }: { onScan: () => void }) {
  const actions: { label: string; icon: keyof typeof Ionicons.glyphMap; fg: string; bg: string; onPress: () => void }[] = [
    { label: 'Claim Check', icon: 'checkmark-done-outline', fg: colors.violet, bg: colors.violetSoft, onPress: () => router.push('/case/new') },
    { label: 'Am I covered?', icon: 'chatbubble-ellipses-outline', fg: colors.brand, bg: colors.brandSoft, onPress: () => router.push('/ask') },
    { label: 'Scan', icon: 'scan-outline', fg: colors.blue, bg: colors.blueSoft, onPress: onScan },
    { label: 'Documents', icon: 'documents-outline', fg: colors.warn, bg: colors.warnSoft, onPress: () => router.push('/documents') },
  ];
  return (
    <View style={styles.actions}>
      {actions.map((a) => (
        <Pressable key={a.label} onPress={a.onPress} style={styles.action} accessibilityRole="button">
          <View style={[styles.actionIcon, { backgroundColor: a.bg }]}>
            <Ionicons name={a.icon} size={24} color={a.fg} />
          </View>
          <Text style={styles.actionLabel}>{a.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <View style={{ flex: 1, gap: 2 }}>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bg },
  container: { padding: 20, paddingTop: 8, gap: 16, paddingBottom: 32 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', height: 48 },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  brand: { fontSize: 18, fontWeight: '700', color: colors.text },
  bell: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  dot: { position: 'absolute', top: 10, right: 10, width: 8, height: 8, borderRadius: 4, backgroundColor: '#C0392B' },
  greeting: { fontSize: 13, color: colors.muted },
  h1: { fontSize: 24, fontWeight: '700', color: colors.text, letterSpacing: -0.4, marginTop: 2 },
  summary: { backgroundColor: colors.brand, borderRadius: radius.lg, padding: 16, gap: 14 },
  stats: { flexDirection: 'row', gap: 8 },
  statValue: { fontSize: 22, fontWeight: '700', color: '#FFFFFF' },
  statLabel: { fontSize: 12, color: colors.brandOnDark },
  tip: { flexDirection: 'row', gap: 10, borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.18)', paddingTop: 12 },
  tipText: { flex: 1, color: '#FFFFFF', fontSize: 13, lineHeight: 19 },
  actions: { flexDirection: 'row', justifyContent: 'space-between' },
  action: { flex: 1, alignItems: 'center', gap: 6 },
  actionIcon: { width: 56, height: 56, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  actionLabel: { fontSize: 12, fontWeight: '500', color: colors.text, textAlign: 'center' },
  sectionHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginTop: 2 },
  h2: { fontSize: 16, fontWeight: '600', color: colors.text },
  link: { fontSize: 13, fontWeight: '600', color: colors.brand },
  muted: { fontSize: 13, color: colors.muted, lineHeight: 19 },
  error: { color: colors.danger, fontSize: 13 },
  heroTitle: { fontSize: 26, fontWeight: '700', color: colors.text, letterSpacing: -0.5, lineHeight: 32 },
  heroBody: { fontSize: 14.5, color: colors.muted, lineHeight: 21 },
  big: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: 16, flexDirection: 'row', alignItems: 'center', gap: 14 },
  bigIcon: { width: 48, height: 48, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  bigTitle: { fontSize: 15.5, fontWeight: '700', color: colors.text },
  bigBody: { fontSize: 13, color: colors.muted },
  soon: { fontSize: 10.5, fontWeight: '700', color: colors.muted, letterSpacing: 0.5, position: 'absolute', top: 12, right: 12 },
  trust: { flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center' },
  trustText: { fontSize: 12.5, color: colors.brandDark },
  primary: { height: 52, borderRadius: radius.pill, backgroundColor: colors.brand, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  primaryText: { color: '#FFFFFF', fontSize: 15.5, fontWeight: '700' },
});
