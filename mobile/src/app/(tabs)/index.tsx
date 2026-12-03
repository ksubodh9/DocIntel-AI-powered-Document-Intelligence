import { Ionicons } from '@expo/vector-icons';
import { Link, router, useFocusEffect, type Href } from 'expo-router';
import { setStatusBarStyle } from 'expo-status-bar';
import { useCallback } from 'react';
import { Alert, Pressable, RefreshControl, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AlertRow } from '../../components/AlertRow';
import { BrandIcon, Logo, Waves, type BrandIconName } from '../../components/brand';
import { UploadList } from '../../components/UploadList';
import { useUploads } from '../../context/UploadsContext';
import { useCases } from '../../hooks/useCases';
import { useDateAlerts } from '../../hooks/useDateAlerts';
import { useDocuments } from '../../hooks/useDocuments';
import { attentionItems, openCases, totalPointsToRaise } from '../../lib/attention';
import { scanDocument, scannerAvailable } from '../../lib/intake';
import { colors, radius, font } from '../../theme';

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

  const { alerts: dated, reload: reloadDates } = useDateAlerts();
  const items = attentionItems(docs, cases, dated);
  const needsAction = items.some((i) => i.action);
  const firstRun = docs !== null && cases !== null && docs.length === 0 && cases.length === 0;

  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();

  // The Deep Teal header runs under the status bar, so use light status icons here.
  useFocusEffect(
    useCallback(() => {
      setStatusBarStyle('light');
      return () => setStatusBarStyle('dark');
    }, []),
  );

  return (
    <ScrollView
      style={styles.safe}
      contentContainerStyle={styles.scroll}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => {
            void refresh();
            void reloadCases();
            void reloadDates();
          }}
          tintColor={colors.brand}
          progressViewOffset={insets.top}
        />
      }
    >
      <View style={[styles.hero, { paddingTop: insets.top + 8 }]}>
        <Waves width={width} dark style={styles.heroWaves} />
        <View style={styles.header}>
          <Logo height={42} reversed />
          <Pressable onPress={() => router.push('/alerts')} style={styles.bell} accessibilityRole="button" accessibilityLabel={needsAction ? 'Alerts, some need action' : 'Alerts'}>
            <Ionicons name="notifications-outline" size={23} color={colors.onDark} />
            {needsAction && <View style={styles.dot} />}
          </Pressable>
        </View>

        <View style={styles.hello}>
          <Text style={styles.h1}>{greeting()}</Text>
          <Text style={styles.greeting}>
            {firstRun ? 'How can we help you today? Start by adding your policy or a claim letter.' : 'How can we help you today?'}
          </Text>
        </View>

        {!firstRun && (
          <View style={styles.summary}>
            <View style={styles.stats}>
              <Stat value={docs ? String(docs.length) : '–'} label="Documents" />
              <Stat value={cases ? String(openCases(cases)) : '–'} label={cases && openCases(cases) === 1 ? 'Open case' : 'Open cases'} />
              <Stat value={cases ? String(totalPointsToRaise(cases)) : '–'} label="Points to raise" />
            </View>
            <View style={styles.tip}>
              <BrandIcon name="insight" size={18} color={colors.accent} />
              <Text style={styles.tipText}>
                {items[0]?.action ? items[0].title : 'Add your policy wording and schedule. Policy Cards and coverage dates are built from them.'}
              </Text>
            </View>
          </View>
        )}
      </View>

      <View style={styles.container}>
        {firstRun ? <FirstRun onScan={() => void scan()} /> : (
          <>
            <HelpGrid />
            <ScanButton onPress={() => void scan()} />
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
      </View>
    </ScrollView>
  );
}

function FirstRun({ onScan }: { onScan: () => void }) {
  return (
    <View style={styles.firstRun}>
      <HelpGrid />
      {/* Actions sit at the bottom of the screen, above the tab bar. */}
      <View style={styles.cta}>
        <View style={styles.trust}>
          <BrandIcon name="evidence" size={18} color={colors.brand} />
          <Text style={styles.trustText}>Every answer is quoted from your own documents.</Text>
        </View>
        <Pressable onPress={onScan} style={({ pressed }) => [styles.primary, pressed && { opacity: 0.9 }]} accessibilityRole="button">
          <Ionicons name="scan-outline" size={20} color={colors.onDark} />
          <Text style={styles.primaryText}>Scan or upload documents</Text>
        </Pressable>
        <Pressable onPress={() => router.push('/add')} style={styles.secondary} accessibilityRole="button">
          <Text style={styles.link}>Choose files instead</Text>
        </Pressable>
      </View>
    </View>
  );
}

type Tile = { icon: BrandIconName; title: string; body: string; tone: 'mint' | 'saffron'; href?: Href; soon?: boolean };

// The four cards on the brand board's dashboard.
const TILES: Tile[] = [
  { icon: 'policy', title: 'My coverage', body: 'Your policy in simple terms', tone: 'mint', href: '/policy' },
  { icon: 'review', title: 'Review a claim', body: "Check the insurer's decision", tone: 'saffron', href: '/case/new' },
  { icon: 'decision', title: 'My checks', body: 'Past decisions and points to raise', tone: 'mint', href: '/cases' },
  { icon: 'deadline', title: 'Next steps', body: 'Your options and deadlines', tone: 'saffron', href: '/alerts' },
];

function HelpGrid() {
  return (
    <View style={styles.grid}>
      {TILES.map((t) => (
        <Pressable
          key={t.title}
          onPress={() => (t.href ? router.push(t.href) : Alert.alert(t.title, 'Coming in the next update.'))}
          style={({ pressed }) => [styles.tile, t.tone === 'mint' ? styles.tileMint : styles.tileSaffron, pressed && { opacity: 0.85 }]}
          accessibilityRole="button"
          accessibilityLabel={`${t.title}. ${t.body}`}
        >
          <BrandIcon name={t.icon} size={28} color={t.tone === 'mint' ? colors.brand : colors.accentText} />
          <Text style={styles.tileTitle}>{t.title}</Text>
          <Text style={styles.tileBody}>{t.body}</Text>
        </Pressable>
      ))}
    </View>
  );
}

function ScanButton({ onPress }: { onPress: () => void }) {
  return (
    <View style={{ flexDirection: 'row', gap: 10 }}>
      <Pressable onPress={onPress} style={({ pressed }) => [styles.outline, pressed && { opacity: 0.85 }]} accessibilityRole="button">
        <Ionicons name="scan-outline" size={19} color={colors.brandDark} />
        <Text style={styles.outlineText}>Scan</Text>
      </Pressable>
      <Pressable onPress={() => router.push('/documents')} style={({ pressed }) => [styles.outline, pressed && { opacity: 0.85 }]} accessibilityRole="button">
        <BrandIcon name="policy" size={19} color={colors.brandDark} />
        <Text style={styles.outlineText}>Documents</Text>
      </Pressable>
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
  scroll: { flexGrow: 1 },
  hero: { backgroundColor: colors.brandDark, paddingHorizontal: 20, paddingBottom: 22, borderBottomLeftRadius: 28, borderBottomRightRadius: 28, overflow: 'hidden', gap: 14 },
  heroWaves: { position: 'absolute', bottom: 0, left: 0, opacity: 0.35 },
  hello: { gap: 2, marginTop: 4 },
  container: { flexGrow: 1, padding: 20, gap: 16, paddingBottom: 24 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', height: 56 },
  bell: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  dot: { position: 'absolute', top: 10, right: 11, width: 9, height: 9, borderRadius: 5, backgroundColor: colors.accent, borderWidth: 1.5, borderColor: colors.brandDark },
  h1: { fontSize: 25, fontFamily: font.bold, color: colors.onDark, letterSpacing: -0.4 },
  greeting: { fontFamily: font.regular, fontSize: 14.5, color: colors.brandOnDark, lineHeight: 21 },
  summary: { backgroundColor: 'rgba(255,255,255,0.07)', borderWidth: 1, borderColor: 'rgba(168,230,209,0.18)', borderRadius: radius.lg, padding: 16, gap: 14 },
  stats: { flexDirection: 'row', gap: 8 },
  statValue: { fontSize: 22, fontFamily: font.bold, color: colors.onDark },
  statLabel: { fontFamily: font.regular, fontSize: 12, color: colors.brandOnDark },
  tip: { flexDirection: 'row', gap: 10, borderTopWidth: 1, borderTopColor: 'rgba(168,230,209,0.25)', paddingTop: 12 },
  tipText: { flex: 1, color: colors.onDark, fontFamily: font.regular, fontSize: 13, lineHeight: 19 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  tile: { flexBasis: '47%', flexGrow: 1, borderRadius: radius.md, padding: 16, gap: 4, minHeight: 128 },
  tileMint: { backgroundColor: colors.brandSoft },
  tileSaffron: { backgroundColor: colors.accentSoft },
  tileTitle: { fontFamily: font.semibold, fontSize: 15.5, color: colors.heading, marginTop: 10 },
  tileBody: { fontFamily: font.regular, fontSize: 12.5, color: colors.muted, lineHeight: 17 },
  outline: { flex: 1, height: 46, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  outlineText: { fontFamily: font.semibold, fontSize: 14, color: colors.brandDark },
  sectionHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginTop: 4 },
  h2: { fontSize: 16, fontFamily: font.semibold, color: colors.heading },
  link: { fontSize: 13, fontFamily: font.semibold, color: colors.brand },
  muted: { fontFamily: font.regular, fontSize: 13, color: colors.muted, lineHeight: 19 },
  error: { color: colors.danger, fontFamily: font.regular, fontSize: 13 },
  firstRun: { flex: 1, gap: 20 },
  cta: { marginTop: 'auto', gap: 12, paddingTop: 8 },
  secondary: { alignItems: 'center', justifyContent: 'center', height: 40 },
  heroBody: { fontFamily: font.regular, fontSize: 15, color: colors.muted, lineHeight: 22 },
  trust: { flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center' },
  trustText: { flexShrink: 1, fontFamily: font.regular, fontSize: 13, color: colors.brandDark },
  primary: { height: 52, borderRadius: radius.sm, backgroundColor: colors.brandDark, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  primaryText: { color: colors.onDark, fontSize: 15.5, fontFamily: font.semibold },
});
