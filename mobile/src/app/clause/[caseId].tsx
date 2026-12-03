import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import type { Case, Evidence, Finding } from '../../lib/api';
import { boxesParam } from '../../lib/api';
import { citedByInsurer, roleLabel, sortFindings, VERDICTS } from '../../lib/claimCheck';
import { api } from '../../lib/client';
import { EvidenceLabel } from '../../components/brand';
import { colors, radius, font } from '../../theme';

type Tab = 'point' | 'all';

/** The clauses behind a finding, quoted and verified, each opening to its highlighted page. */
export default function ClauseView() {
  const { caseId, finding } = useLocalSearchParams<{ caseId: string; finding?: string }>();
  const [c, setC] = useState<Case | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>(finding ? 'point' : 'all');

  useEffect(() => {
    api.getCase(caseId).then(setC).catch((e) => setError(e instanceof Error ? e.message : 'Could not load the clauses.'));
  }, [caseId]);

  if (!c) return <View style={styles.center}>{error ? <Text style={styles.error}>{error}</Text> : <ActivityIndicator color={colors.brand} />}</View>;

  const findings = sortFindings(c.result?.findings ?? []);
  const current = findings.find((f) => f.assertion_id === finding);
  const rows: { f: Finding; e: Evidence }[] =
    tab === 'point' && current ? current.evidence.map((e) => ({ f: current, e })) : findings.flatMap((f) => f.evidence.map((e) => ({ f, e })));
  const total = findings.reduce((n, f) => n + f.evidence.length, 0);

  return (
    <ScrollView contentContainerStyle={styles.container}>
      {current && (
        <View style={styles.tabs} accessibilityRole="tablist">
          <TabBtn on={tab === 'point'} label={`This point (${current.evidence.length})`} onPress={() => setTab('point')} />
          <TabBtn on={tab === 'all'} label={`All quoted (${total})`} onPress={() => setTab('all')} />
        </View>
      )}
      {current && tab === 'point' && (
        <View style={{ gap: 4 }}>
          <Text style={styles.pointTitle}>{current.title}</Text>
          <Text style={styles.muted}>{current.explanation}</Text>
        </View>
      )}
      {rows.length === 0 && <Text style={styles.muted}>No clause was quoted for this point. That usually means the documents don't cover it.</Text>}
      {rows.map(({ f, e }, i) => (
        <ClauseCard key={`${f.assertion_id}-${e.document_id}-${e.page}-${i}`} f={f} e={e} showContext={tab === 'all'} />
      ))}
    </ScrollView>
  );
}

function TabBtn({ on, label, onPress }: { on: boolean; label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={[styles.tab, on && styles.tabOn]} accessibilityRole="tab" accessibilityState={{ selected: on }}>
      <Text style={[styles.tabText, on && { color: colors.onDark }]}>{label}</Text>
    </Pressable>
  );
}

function ClauseCard({ f, e, showContext }: { f: Finding; e: Evidence; showContext: boolean }) {
  const cited = citedByInsurer(f, e);
  const tone = VERDICTS[f.verdict]?.tone;
  const heading = e.section_ref ? `${/^\d/.test(e.section_ref) ? 'Clause ' : ''}${e.section_ref}` : roleLabel(e.role);
  return (
    <View style={styles.card}>
      <View style={styles.cardHead}>
        <Text style={styles.cardTitle}>{heading}</Text>
        {cited && (
          <View style={styles.cited}>
            <Text style={styles.citedText}>CITED BY INSURER</Text>
          </View>
        )}
      </View>
      <EvidenceLabel kind="confirmed" />
      <Text style={styles.quote}>“{e.quote.trim()}”</Text>
      {showContext && (
        <Text style={[styles.context, tone === 'raise' && { color: colors.danger }]}>
          {VERDICTS[f.verdict]?.label}: {f.title}
        </Text>
      )}
      <View style={styles.meta}>
        <Text style={styles.muted}>
          {roleLabel(e.role)} · page {e.page}
        </Text>
        <View style={styles.verified}>
          <Ionicons name="checkmark-circle" size={14} color={colors.brand} />
          <Text style={styles.verifiedText}>Quote verified</Text>
        </View>
      </View>
      <Pressable
        onPress={() =>
          router.push({
            pathname: '/page/[docId]',
            params: { docId: e.document_id, page: String(e.page), boxes: boxesParam(e.location) ?? '', title: roleLabel(e.role) },
          })
        }
        style={styles.open}
        accessibilityRole="button"
      >
        <Ionicons name="document-text-outline" size={16} color={colors.brandDark} />
        <Text style={styles.openText}>Open page {e.page}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  container: { padding: 20, gap: 12, paddingBottom: 40 },
  tabs: { flexDirection: 'row', gap: 8 },
  tab: { borderRadius: radius.pill, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, paddingHorizontal: 14, paddingVertical: 8 },
  tabOn: { backgroundColor: colors.brandDark, borderColor: colors.brandDark },
  tabText: { fontSize: 13, fontFamily: font.semibold, color: colors.text },
  pointTitle: { fontSize: 16, fontFamily: font.bold, color: colors.text },
  card: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: 14, gap: 10 },
  cardHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  cardTitle: { fontSize: 15, fontFamily: font.bold, color: colors.text, flexShrink: 1 },
  cited: { backgroundColor: colors.dangerSoft, borderRadius: radius.pill, paddingHorizontal: 8, paddingVertical: 3 },
  citedText: { fontSize: 10.5, fontFamily: font.bold, color: colors.danger, letterSpacing: 0.4 },
  quote: { fontFamily: font.regular, fontSize: 14.5, color: colors.text, lineHeight: 21, backgroundColor: colors.accentSoft, borderRadius: radius.sm, padding: 10 },
  context: { fontFamily: font.regular, fontSize: 13, color: colors.muted },
  meta: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  verified: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  verifiedText: { fontSize: 12, fontFamily: font.semibold, color: colors.brand },
  open: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', backgroundColor: colors.brandSoft, borderRadius: radius.pill, paddingHorizontal: 12, paddingVertical: 8 },
  openText: { fontSize: 13, fontFamily: font.bold, color: colors.brandDark },
  muted: { fontFamily: font.regular, fontSize: 13, color: colors.muted, lineHeight: 19 },
  error: { color: colors.danger, fontFamily: font.regular, fontSize: 13, textAlign: 'center' },
});
