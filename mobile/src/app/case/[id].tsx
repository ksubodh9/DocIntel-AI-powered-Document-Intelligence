import { Ionicons } from '@expo/vector-icons';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Quote } from '../../components/Quote';
import { EvidenceLabel } from '../../components/brand';
import { Button, Card, StatusPill } from '../../components/ui';
import type { Case, Finding } from '../../lib/api';
import { caseStatusLabel, formatComputed, formatRupees, raiseCount, roleLabel, sortFindings, strongestPoint, summaryLines, VERDICTS } from '../../lib/claimCheck';
import { api } from '../../lib/client';
import { colors, radius, font } from '../../theme';

const POLL_MS = 4000;

export default function CaseScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [c, setC] = useState<Case | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      setC(await api.getCase(id));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load this check.');
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  const docsPending = c?.documents.some((d) => d.status !== 'ready' && d.status !== 'error') ?? false;
  const polling = c?.status === 'analysing' || (c?.status === 'draft' && docsPending);
  useEffect(() => {
    if (!polling) return;
    const t = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(t);
  }, [polling, load]);

  async function analyse() {
    setStarting(true);
    try {
      setC(await api.analyseCase(id));
    } catch (e) {
      Alert.alert("Couldn't start the check", e instanceof Error ? e.message : 'Please try again.');
    } finally {
      setStarting(false);
    }
  }

  function confirmDelete() {
    Alert.alert('Delete this check?', 'Your documents stay in BimaVani.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await api.deleteCase(id);
            router.back();
          } catch (e) {
            Alert.alert('Could not delete', e instanceof Error ? e.message : 'Please try again.');
          }
        },
      },
    ]);
  }

  if (!c) {
    return <View style={styles.center}>{error ? <Text style={styles.error}>{error}</Text> : <ActivityIndicator color={colors.brand} />}</View>;
  }

  const report = c.status === 'done' ? c.result : null;
  const anyDocFailed = c.documents.some((d) => d.status === 'error');

  return (
    <>
      <Stack.Screen options={{ title: c.title }} />
      <ScrollView
        contentContainerStyle={styles.container}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={async () => {
              setRefreshing(true);
              await load();
              setRefreshing(false);
            }}
            tintColor={colors.brand}
          />
        }
      >
        {report ? (
          <Report caseId={c.id} report={report} />
        ) : c.status === 'analysing' ? (
          <Card style={styles.state}>
            <ActivityIndicator color={colors.brand} />
            <Text style={styles.stateTitle}>Checking each reason against your policy</Text>
            <Text style={styles.muted}>This can take a few minutes. You can leave this screen; the result is saved.</Text>
          </Card>
        ) : (
          <Card style={styles.state}>
            <Text style={styles.stateTitle}>{c.status === 'error' ? 'The check did not finish' : caseStatusLabel(c.status)}</Text>
            {c.status === 'error' && <Text style={styles.error}>{c.error_message || 'Please try again.'}</Text>}
            {anyDocFailed && <Text style={styles.error}>A document couldn't be read. Remove this check and create it again with a clearer copy.</Text>}
            {docsPending && <Text style={styles.muted}>Waiting for your documents to be read…</Text>}
            <Button
              title={c.status === 'error' ? 'Try again' : 'Run Claim Check'}
              onPress={() => void analyse()}
              loading={starting}
              disabled={docsPending || anyDocFailed}
              style={{ alignSelf: 'stretch' }}
            />
          </Card>
        )}

        <Text style={styles.h2}>Documents in this check</Text>
        {c.documents.map((d) => (
          <View key={d.document_id} style={styles.docRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.docName} numberOfLines={1}>
                {d.filename || 'Document'}
              </Text>
              <Text style={styles.muted}>{roleLabel(d.role)}</Text>
            </View>
            {d.status && d.status !== 'ready' && <StatusPill status={d.status} />}
          </View>
        ))}

        {report && <Button title="Run the check again" variant="secondary" onPress={() => void analyse()} loading={starting} />}
        <Button title="Delete this check" variant="danger" onPress={confirmDelete} />
      </ScrollView>
    </>
  );
}

function Report({ caseId, report }: { caseId: string; report: NonNullable<Case['result']> }) {
  const findings = sortFindings(report.findings);
  const raise = raiseCount(findings);
  const best = strongestPoint(findings);
  const lines = summaryLines(findings);
  const rest = findings.filter((f) => f.assertion_id !== best?.assertion_id);

  const facts = factsLine(report.facts);
  return (
    <View style={{ gap: 14 }}>
      {facts ? <Text style={styles.facts}>{facts}</Text> : null}
      <View style={[styles.banner, raise === 0 && { backgroundColor: colors.brandSoft }]}>
        <Ionicons name={raise > 0 ? 'alert-circle' : 'checkmark-circle'} size={24} color={raise > 0 ? colors.danger : colors.brand} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={[styles.bannerTitle, raise === 0 && { color: colors.brandDark }]}>{raise > 0 ? 'Review recommended' : 'No points to raise'}</Text>
          <Text style={styles.bannerBody}>
            {raise > 0
              ? `The insurer's reasons don't match your documents in ${raise} place${raise === 1 ? '' : 's'}.`
              : "Your documents don't contradict the insurer's reasons."}
          </Text>
        </View>
      </View>

      <Text style={styles.h2}>Summary</Text>
      <Card style={{ gap: 8 }}>
        {lines.map((l) => (
          <View key={l.text} style={styles.line}>
            <View style={[styles.lineDot, { backgroundColor: l.tone === 'raise' ? colors.danger : l.tone === 'ok' ? colors.brand : colors.warn }]} />
            <Text style={styles.body}>{l.text}</Text>
          </View>
        ))}
        {lines.length === 0 && <Text style={styles.muted}>No reasons were found in the letter.</Text>}
      </Card>

      {best && (
        <>
          <Text style={styles.h2}>Strongest point</Text>
          <Pressable onPress={() => openClauses(caseId, best)} style={({ pressed }) => [styles.versus, pressed && { opacity: 0.9 }]} accessibilityRole="button" accessibilityHint="Opens the quoted clauses">
            <Text style={styles.versusTitle}>{best.title}</Text>
            <View style={styles.side}>
              <Text style={styles.sideLabel}>LETTER SAYS</Text>
              <Text style={styles.sideQuote} numberOfLines={4}>
                {best.letter_quote ? `“${best.letter_quote}”` : 'The insurer gives this reason without quoting a clause.'}
              </Text>
            </View>
            <View style={[styles.side, styles.sidePolicy]}>
              <Text style={[styles.sideLabel, { color: colors.brandDark }]}>YOUR DOCUMENTS SAY</Text>
              {best.evidence[0] && <EvidenceLabel kind="confirmed" />}
              <Text style={styles.sideQuote} numberOfLines={4}>
                {best.evidence[0] ? `“${best.evidence[0].quote}”` : best.explanation}
              </Text>
              {best.evidence[0] && (
                <Text style={styles.sideSource}>
                  {roleLabel(best.evidence[0].role)}
                  {best.evidence[0].section_ref ? ` · ${best.evidence[0].section_ref}` : ''} · page {best.evidence[0].page}
                </Text>
              )}
            </View>
            <EvidenceLabel kind="interpretation" />
            <Text style={styles.body}>{best.explanation}</Text>
            {raise > 0 && <SuggestedAction />}
            <View style={styles.seeRow}>
              <Text style={styles.link}>See clauses and pages</Text>
              <Ionicons name="chevron-forward" size={16} color={colors.brand} />
            </View>
          </Pressable>
          <Rate caseId={caseId} f={best} />
        </>
      )}

      {rest.length > 0 && <Text style={styles.h2}>{best ? 'Other reasons' : 'Reasons in the letter'}</Text>}
      {rest.map((f) => (
        <FindingCard key={f.assertion_id} caseId={caseId} f={f} />
      ))}

      {raiseCount(report.findings) > 0 && (
        <Pressable
          onPress={() => router.push({ pathname: '/grievance/[caseId]', params: { caseId } })}
          style={({ pressed }) => [styles.grievance, pressed && { opacity: 0.9 }]}
          accessibilityRole="button"
        >
          <Ionicons name="mail-outline" size={18} color={colors.onDark} />
          <Text style={styles.grievanceText}>Raise a grievance</Text>
        </Pressable>
      )}
      <Text style={styles.disclaimer}>{report.disclaimer}</Text>
    </View>
  );
}

function factsLine(facts: Record<string, unknown>): string {
  const parts: string[] = [];
  if (typeof facts.claimed_amount === 'number') parts.push(`Claim of ${formatRupees(facts.claimed_amount)}`);
  if (typeof facts.admission_date === 'string') parts.push(`admitted ${facts.admission_date}`);
  return parts.join(' · ');
}

function openClauses(caseId: string, f: Finding) {
  router.push({ pathname: '/clause/[caseId]', params: { caseId, finding: f.assertion_id } });
}

function FindingCard({ caseId, f }: { caseId: string; f: Finding }) {
  const v = VERDICTS[f.verdict] ?? { label: f.verdict, tone: 'unknown' as const, blurb: '' };
  const tone = v.tone === 'raise' ? { bg: colors.dangerSoft, fg: colors.danger } : v.tone === 'ok' ? { bg: colors.brandSoft, fg: colors.brandDark } : { bg: colors.warnSoft, fg: colors.warn };
  const computed = formatComputed(f.computed);

  return (
    <Card style={{ gap: 10 }}>
      <View style={[styles.badge, { backgroundColor: tone.bg }]}>
        <Text style={[styles.badgeText, { color: tone.fg }]}>{v.label}</Text>
      </View>
      <Text style={styles.findingTitle}>{f.title}</Text>
      <EvidenceLabel kind="interpretation" />
      <Text style={styles.body}>{f.explanation}</Text>
      {f.letter_quote && <Quote text={f.letter_quote} source="The insurer's letter" verified />}
      {computed.length > 0 && (
        <View style={styles.computed}>
          <Text style={styles.computedHead}>Worked out from your documents</Text>
          {computed.map((line) => (
            <Text key={line} style={styles.computedLine}>
              • {line}
            </Text>
          ))}
        </View>
      )}
      {f.evidence.length > 0 && (
        <Pressable onPress={() => openClauses(caseId, f)} style={styles.seeRow} accessibilityRole="button">
          <Text style={styles.link}>
            See {f.evidence.length} quoted clause{f.evidence.length === 1 ? '' : 's'}
          </Text>
          <Ionicons name="chevron-forward" size={16} color={colors.brand} />
        </Pressable>
      )}
      {v.tone === 'raise' && <SuggestedAction />}
      <Rate caseId={caseId} f={f} />
    </Card>
  );
}

function SuggestedAction() {
  return (
    <View style={styles.action}>
      <EvidenceLabel kind="action" />
      <Text style={styles.body}>Raise this point with your insurer and quote the clause shown. The insurer makes the final decision.</Text>
    </View>
  );
}

function Rate({ caseId, f }: { caseId: string; f: Finding }) {
  const [rated, setRated] = useState<boolean | null>(null);
  async function rate(correct: boolean) {
    setRated(correct);
    try {
      await api.rateFinding(caseId, f, correct);
    } catch {
      setRated(null);
      Alert.alert("Couldn't save that", 'Please try again.');
    }
  }
  return (
    <View style={styles.rateRow}>
      {rated === null ? (
        <>
          <Text style={styles.muted}>Is this right?</Text>
          <Pressable onPress={() => void rate(true)} style={styles.rateBtn} accessibilityRole="button">
            <Text style={styles.rateText}>Yes</Text>
          </Pressable>
          <Pressable onPress={() => void rate(false)} style={styles.rateBtn} accessibilityRole="button">
            <Text style={styles.rateText}>No</Text>
          </Pressable>
        </>
      ) : (
        <Text style={styles.muted}>Thanks, this helps the checks get better.</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  facts: { fontFamily: font.regular, fontSize: 13.5, color: colors.muted, marginBottom: -4 },
  banner: { flexDirection: 'row', gap: 12, alignItems: 'flex-start', backgroundColor: colors.dangerSoft, borderRadius: radius.lg, padding: 16 },
  bannerTitle: { fontSize: 17, fontFamily: font.bold, color: colors.danger },
  bannerBody: { fontFamily: font.regular, fontSize: 14, color: colors.text, lineHeight: 20 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  lineDot: { width: 8, height: 8, borderRadius: 4 },
  versus: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: 14, gap: 10 },
  versusTitle: { fontSize: 15.5, fontFamily: font.bold, color: colors.text },
  side: { backgroundColor: colors.dangerSoft, borderRadius: radius.sm, padding: 10, gap: 4 },
  sidePolicy: { backgroundColor: colors.brandSoft },
  sideLabel: { fontSize: 11, fontFamily: font.bold, letterSpacing: 0.5, color: colors.danger },
  sideQuote: { fontFamily: font.regular, fontSize: 14, color: colors.text, lineHeight: 20 },
  sideSource: { fontFamily: font.regular, fontSize: 12, color: colors.muted },
  seeRow: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  link: { fontSize: 13.5, fontFamily: font.bold, color: colors.brand },
  grievance: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 8, height: 50, borderRadius: radius.sm, backgroundColor: colors.brandDark },
  grievanceText: { color: colors.onDark, fontSize: 15.5, fontFamily: font.semibold },
  soonTag: { color: colors.mint, fontSize: 10.5, fontFamily: font.bold, borderWidth: 1, borderColor: colors.mint, borderRadius: 6, paddingHorizontal: 5, paddingVertical: 1 },
  action: { backgroundColor: colors.accentSoft, borderRadius: radius.sm, padding: 10, gap: 6 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  container: { padding: 20, gap: 12, paddingBottom: 40 },
  state: { alignItems: 'center', gap: 10, padding: 20 },
  stateTitle: { fontSize: 16, fontFamily: font.semibold, color: colors.text, textAlign: 'center' },
  headline: { backgroundColor: colors.brandDark, borderRadius: radius.lg, padding: 16, gap: 6 },
  headlineText: { fontSize: 19, fontFamily: font.bold, color: colors.onDark },
  headlineSub: { fontFamily: font.regular, fontSize: 13, color: colors.brandOnDark },
  h2: { fontSize: 16, fontFamily: font.semibold, color: colors.text, marginTop: 8 },
  h3: { fontSize: 15, fontFamily: font.bold, color: colors.text },
  point: { flexDirection: 'row', gap: 10 },
  pointNum: { width: 22, height: 22, borderRadius: 11, backgroundColor: colors.dangerSoft, color: colors.danger, textAlign: 'center', fontFamily: font.bold, fontSize: 12, lineHeight: 22 },
  pointText: { flex: 1, fontFamily: font.regular, fontSize: 14, color: colors.text, lineHeight: 20 },
  badge: { alignSelf: 'flex-start', borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 4 },
  badgeText: { fontSize: 12, fontFamily: font.bold },
  findingTitle: { fontSize: 15.5, fontFamily: font.bold, color: colors.text },
  body: { fontFamily: font.regular, fontSize: 14, color: colors.text, lineHeight: 20 },
  computed: { backgroundColor: colors.blueSoft, borderRadius: radius.sm, padding: 10, gap: 3 },
  computedHead: { fontSize: 12, fontFamily: font.bold, color: colors.blue },
  computedLine: { fontFamily: font.regular, fontSize: 13, color: colors.text, lineHeight: 18 },
  rateRow: { flexDirection: 'row', alignItems: 'center', gap: 8, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 10 },
  rateBtn: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.pill, paddingHorizontal: 14, paddingVertical: 6 },
  rateText: { fontSize: 13, fontFamily: font.semibold, color: colors.text },
  docRow: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: 12 },
  docName: { fontSize: 14, fontFamily: font.semibold, color: colors.text },
  muted: { fontFamily: font.regular, fontSize: 13, color: colors.muted },
  error: { color: colors.danger, fontFamily: font.regular, fontSize: 13, textAlign: 'center' },
  disclaimer: { fontFamily: font.regular, fontSize: 12.5, color: colors.muted, textAlign: 'center', lineHeight: 18, marginTop: 4 },
});
