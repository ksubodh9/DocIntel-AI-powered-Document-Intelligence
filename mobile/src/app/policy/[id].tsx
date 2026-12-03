import { Ionicons } from '@expo/vector-icons';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { ActivityIndicator, Alert, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';

import { BrandIcon, EvidenceLabel, OwlMark } from '../../components/brand';
import { Button, Card, StatusPill } from '../../components/ui';
import { boxesParam, type CardItem, type PolicyCard, type PolicyCardResult, type PolicySource } from '../../lib/api';
import { formatDate, formatRupees, roleLabel } from '../../lib/claimCheck';
import { api } from '../../lib/client';
import { isoOf, limitImpact, policyStatusLabel, sortWaiting, waitingKindLabel, waitingLine, waitingOf, waitLength } from '../../lib/policyCard';
import { colors, font, radius } from '../../theme';

const POLL_MS = 4000;

export default function PolicyScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [p, setP] = useState<PolicyCard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      setP(await api.getPolicy(id));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load this policy.');
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  const docsPending = p?.documents.some((d) => d.status !== 'ready' && d.status !== 'error') ?? false;
  const polling = p?.status === 'building' || (p?.status === 'draft' && docsPending);
  useEffect(() => {
    if (!polling) return;
    const t = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(t);
  }, [polling, load]);

  async function build() {
    setStarting(true);
    try {
      setP(await api.buildPolicy(id));
    } catch (e) {
      Alert.alert("Couldn't read the policy", e instanceof Error ? e.message : 'Please try again.');
    } finally {
      setStarting(false);
    }
  }

  function confirmDelete() {
    Alert.alert('Remove this Policy Card?', 'Your documents stay in BimaVani.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          try {
            await api.deletePolicy(id);
            router.back();
          } catch (e) {
            Alert.alert('Could not remove', e instanceof Error ? e.message : 'Please try again.');
          }
        },
      },
    ]);
  }

  if (!p) {
    return <View style={styles.center}>{error ? <Text style={styles.error}>{error}</Text> : <ActivityIndicator color={colors.brand} />}</View>;
  }

  const result = p.status === 'ready' ? p.result : null;
  const wording = p.documents.find((d) => d.role === 'policy_wording');
  const failed = p.documents.some((d) => d.status === 'error');

  return (
    <>
      <Stack.Screen options={{ title: 'Policy & cover' }} />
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
        {result ? (
          <PolicyView policy={p} result={result} />
        ) : p.status === 'building' ? (
          <Card style={styles.state}>
            <OwlMark size={88} />
            <Text style={styles.stateTitle}>Reading your policy</Text>
            <Text style={styles.muted}>Finding your limits, waiting periods and exclusions. This takes a minute or two; you can leave this screen.</Text>
            <ActivityIndicator color={colors.brand} />
          </Card>
        ) : (
          <Card style={styles.state}>
            <Text style={styles.stateTitle}>{p.status === 'error' ? "We couldn't read this policy" : policyStatusLabel(p.status)}</Text>
            {p.status === 'error' && <Text style={styles.error}>{p.error_message || 'Please try again.'}</Text>}
            {failed && <Text style={styles.error}>A document couldn't be read. Remove this card and add a clearer copy.</Text>}
            {docsPending && <Text style={styles.muted}>Waiting for your documents to be read…</Text>}
            <Button
              title={p.status === 'error' ? 'Try again' : 'Build my Policy Card'}
              onPress={() => void build()}
              loading={starting}
              disabled={docsPending || failed}
              style={{ alignSelf: 'stretch' }}
            />
          </Card>
        )}

        {result && wording && (
          <View style={styles.actions}>
            <Pressable
              onPress={() => router.push({ pathname: '/ask/[id]', params: { id: wording.document_id, name: p.title } })}
              style={({ pressed }) => [styles.outline, pressed && { opacity: 0.85 }]}
              accessibilityRole="button"
            >
              <Ionicons name="chatbubble-ellipses-outline" size={18} color={colors.brandDark} />
              <Text style={styles.outlineText}>Ask about it</Text>
            </Pressable>
            <Pressable onPress={() => router.push('/case/new')} style={({ pressed }) => [styles.primary, pressed && { opacity: 0.9 }]} accessibilityRole="button">
              <BrandIcon name="review" size={18} color={colors.onDark} />
              <Text style={styles.primaryText}>Check a claim</Text>
            </Pressable>
          </View>
        )}

        <Text style={styles.h2}>Documents</Text>
        {p.documents.map((d) => (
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
        {result && <Button title="Read the policy again" variant="secondary" onPress={() => void build()} loading={starting} />}
        <Button title="Remove this Policy Card" variant="danger" onPress={confirmDelete} />
      </ScrollView>
    </>
  );
}

function openSource(s: PolicySource) {
  router.push({
    pathname: '/page/[docId]',
    params: { docId: s.document_id, page: String(s.page), boxes: boxesParam(s.location) ?? '', title: roleLabel(s.role) },
  });
}

/** "Active", "Renews soon" or "Ended", only when both dates were read. */
function periodState(result: PolicyCardResult): { label: string; tone: 'ok' | 'warn' | 'off' } | null {
  const end = isoOf(result.overview.end_date?.value ?? '');
  if (!end) return null;
  const days = (Date.parse(end) - Date.parse(result.as_of)) / 86_400_000;
  if (days < 0) return { label: 'Ended', tone: 'off' };
  if (days <= 30) return { label: 'Renews soon', tone: 'warn' };
  return { label: 'Active', tone: 'ok' };
}

function PolicyView({ policy, result }: { policy: PolicyCard; result: PolicyCardResult }) {
  const ov = result.overview;
  const state = periodState(result);
  const [showExclusions, setShowExclusions] = useState(false);
  const waits = sortWaiting(result.waiting_periods);
  const endIso = isoOf(ov.end_date?.value ?? '');

  return (
    <View style={{ gap: 14 }}>
      {/* Overview: the policy at a glance, on the brand's dark panel. */}
      <View style={styles.hero}>
        <View style={styles.heroTop}>
          <View style={styles.heroIcon}>
            <BrandIcon name="coverage" size={22} color={colors.mint} />
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={styles.heroTitle} numberOfLines={2}>
              {ov.plan_name?.value ?? policy.title}
            </Text>
            {ov.insurer && (
              <Text style={styles.heroSub} numberOfLines={1}>
                {ov.insurer.value}
              </Text>
            )}
          </View>
          {state && (
            <View style={[styles.statePill, state.tone === 'warn' && { backgroundColor: colors.accent }, state.tone === 'off' && { backgroundColor: colors.border }]}>
              <Text style={[styles.statePillText, state.tone === 'off' && { color: colors.muted }]}>{state.label}</Text>
            </View>
          )}
        </View>
        <View style={styles.grid}>
          <Fact label="Sum insured" value={ov.sum_insured_amount ? formatRupees(ov.sum_insured_amount) : ov.sum_insured?.value} source={ov.sum_insured?.source} />
          <Fact label="Renews" value={endIso ? formatDate(endIso) : ov.end_date?.value} source={ov.end_date?.source} />
          <Fact label="Covers" value={ov.insured_members.length ? ov.insured_members.join(', ') : undefined} />
          <Fact label="Policy no." value={ov.policy_number?.value} source={ov.policy_number?.source} />
        </View>
      </View>

      {result.notes.length > 0 && (
        <View style={styles.notes}>
          {result.notes.map((n) => (
            <View key={n} style={styles.noteRow}>
              <BrandIcon name="insight" size={16} color={colors.accentText} />
              <Text style={styles.noteText}>{n}</Text>
            </View>
          ))}
        </View>
      )}

      <Section title="Limits that cost money" empty="No room-rent caps, co-pay or sub-limits were found in the clauses we read." count={result.limits.length}>
        {result.limits.map((i, n) => (
          <ItemRow key={i.id} item={i} last={n === result.limits.length - 1} impact={limitImpact(i, ov)} />
        ))}
      </Section>

      <Section title="Waiting periods" empty="No waiting periods were found in the clauses we read." count={waits.length}>
        {waits.map((i, n) => (
          <WaitRow key={i.id} item={i} last={n === waits.length - 1} />
        ))}
      </Section>

      {result.exclusions.length > 0 && (
        <View style={styles.box}>
          <Pressable onPress={() => setShowExclusions((v) => !v)} style={styles.toggle} accessibilityRole="button" accessibilityState={{ expanded: showExclusions }}>
            <Text style={styles.toggleText}>
              {showExclusions ? 'Hide' : 'View'} {result.exclusions.length} exclusion{result.exclusions.length === 1 ? '' : 's'}
            </Text>
            <Ionicons name={showExclusions ? 'chevron-up' : 'chevron-down'} size={18} color={colors.brand} />
          </Pressable>
          {showExclusions && result.exclusions.map((i, n) => <ItemRow key={i.id} item={i} last={n === result.exclusions.length - 1} border />)}
        </View>
      )}

      <Text style={styles.disclaimer}>{result.disclaimer}</Text>
    </View>
  );
}

function Fact({ label, value, source }: { label: string; value?: string | null; source?: PolicySource }) {
  const body = (
    <View style={{ gap: 2 }}>
      <Text style={styles.factLabel}>{label}</Text>
      <Text style={styles.factValue} numberOfLines={2}>
        {value || 'Not found'}
      </Text>
    </View>
  );
  return (
    <View style={styles.fact}>
      {source ? (
        <Pressable onPress={() => openSource(source)} accessibilityRole="button" accessibilityHint={`Opens page ${source.page}`}>
          {body}
        </Pressable>
      ) : (
        body
      )}
    </View>
  );
}

function Section({ title, count, empty, children }: { title: string; count: number; empty: string; children: ReactNode }) {
  return (
    <View style={{ gap: 8 }}>
      <Text style={styles.h2}>{title}</Text>
      {count > 0 ? <View style={styles.box}>{children}</View> : <Text style={styles.muted}>{empty}</Text>}
    </View>
  );
}

/** Tap to see the exact wording it comes from, then open the page. */
function Expandable({ source, children, last, border }: { source: PolicySource; children: ReactNode; last: boolean; border?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <View style={[styles.row, (!last || border) && styles.rowBorder, border && { borderTopWidth: 1, borderBottomWidth: 0, borderTopColor: colors.border }]}>
      <Pressable onPress={() => setOpen((v) => !v)} accessibilityRole="button" accessibilityState={{ expanded: open }} style={{ gap: 6 }}>
        {children}
      </Pressable>
      {open && (
        <View style={styles.quoteBox}>
          <EvidenceLabel kind="confirmed" />
          <Text style={styles.quote}>“{source.quote.trim()}”</Text>
          <Pressable onPress={() => openSource(source)} style={styles.open} accessibilityRole="button">
            <Ionicons name="document-text-outline" size={15} color={colors.brandDark} />
            <Text style={styles.openText}>
              Open page {source.page}
              {source.section_ref ? ` · clause ${source.section_ref}` : ''}
            </Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

function PageChip({ page }: { page: number }) {
  return <Text style={styles.chip}>p. {page}</Text>;
}

function ItemRow({ item, impact, last, border }: { item: CardItem; impact?: string | null; last: boolean; border?: boolean }) {
  return (
    <Expandable source={item.source} last={last} border={border}>
      <View style={styles.rowTop}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={styles.itemTitle}>{item.title}</Text>
          {item.optional ? <Text style={styles.optional}>Only if you chose this option</Text> : null}
          {impact ? <Text style={[styles.impact, item.optional && { color: colors.muted }]}>{impact}</Text> : null}
          {item.applies_to ? <Text style={styles.small}>Applies to {item.applies_to}</Text> : null}
          {!impact && item.detail ? <Text style={styles.small}>{item.detail}</Text> : null}
        </View>
        <PageChip page={item.source.page} />
      </View>
    </Expandable>
  );
}

function WaitRow({ item, last }: { item: CardItem; last: boolean }) {
  const c = waitingOf(item);
  const length = waitLength(item);
  return (
    <Expandable source={item.source} last={last}>
      <View style={styles.rowTop}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={styles.itemTitle}>
            {waitingKindLabel(item.kind)}
            {length ? ` · ${length}` : ''}
          </Text>
          {item.detail ? <Text style={styles.small}>{item.detail}</Text> : null}
        </View>
        <PageChip page={item.source.page} />
      </View>
      {c && (
        <View
          style={styles.track}
          accessibilityRole="progressbar"
          accessibilityValue={{ min: 0, max: 100, now: Math.round(c.progress * 100) }}
        >
          <View style={[styles.fill, { width: `${Math.round(c.progress * 100)}%` }, c.complete && { backgroundColor: colors.mint }]} />
        </View>
      )}
      <View style={styles.waitLine}>
        {c?.complete && <Ionicons name="checkmark-circle" size={14} color={colors.brand} />}
        <Text style={[styles.small, c?.complete && { color: colors.brandDark }]}>{waitingLine(item)}</Text>
      </View>
    </Expandable>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  container: { padding: 20, gap: 12, paddingBottom: 40 },
  state: { alignItems: 'center', gap: 10, padding: 20 },
  stateTitle: { fontSize: 16, fontFamily: font.semibold, color: colors.heading, textAlign: 'center' },
  muted: { fontFamily: font.regular, fontSize: 13, color: colors.muted, lineHeight: 19, textAlign: 'left' },
  error: { color: colors.danger, fontFamily: font.regular, fontSize: 13, textAlign: 'center' },
  hero: { backgroundColor: colors.brandDark, borderRadius: radius.lg, padding: 16, gap: 14 },
  heroTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  heroIcon: { width: 42, height: 42, borderRadius: 13, backgroundColor: 'rgba(168,230,209,0.14)', alignItems: 'center', justifyContent: 'center' },
  heroTitle: { fontFamily: font.bold, fontSize: 17, color: colors.onDark, letterSpacing: -0.2 },
  heroSub: { fontFamily: font.regular, fontSize: 12.5, color: colors.brandOnDark },
  statePill: { backgroundColor: colors.mint, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4 },
  statePillText: { fontFamily: font.semibold, fontSize: 12, color: colors.brandDark },
  grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 12, borderTopWidth: 1, borderTopColor: 'rgba(168,230,209,0.2)', paddingTop: 12 },
  fact: { width: '50%', paddingRight: 8 },
  factLabel: { fontFamily: font.regular, fontSize: 12, color: colors.brandOnDark },
  factValue: { fontFamily: font.semibold, fontSize: 15, color: colors.onDark },
  notes: { backgroundColor: colors.accentSoft, borderRadius: radius.sm, padding: 12, gap: 8 },
  noteRow: { flexDirection: 'row', gap: 8, alignItems: 'flex-start' },
  noteText: { flex: 1, fontFamily: font.regular, fontSize: 13, color: colors.text, lineHeight: 19 },
  h2: { fontSize: 16, fontFamily: font.semibold, color: colors.heading, marginTop: 4 },
  box: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, overflow: 'hidden' },
  row: { paddingHorizontal: 16, paddingVertical: 14, gap: 8 },
  rowBorder: { borderBottomWidth: 1, borderBottomColor: colors.border },
  rowTop: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  itemTitle: { fontFamily: font.semibold, fontSize: 14.5, color: colors.text },
  impact: { fontFamily: font.medium, fontSize: 13, color: colors.accentText },
  optional: { alignSelf: 'flex-start', fontFamily: font.semibold, fontSize: 11.5, color: colors.info, backgroundColor: colors.infoSoft, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2, overflow: 'hidden', marginVertical: 2 },
  small: { fontFamily: font.regular, fontSize: 12.5, color: colors.muted, lineHeight: 18 },
  chip: { fontFamily: font.semibold, fontSize: 12, color: colors.brand, borderWidth: 1, borderColor: colors.mint, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3, overflow: 'hidden' },
  track: { height: 8, borderRadius: 4, backgroundColor: colors.border, overflow: 'hidden' },
  fill: { height: 8, borderRadius: 4, backgroundColor: colors.brand },
  waitLine: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  quoteBox: { backgroundColor: colors.bg, borderRadius: radius.sm, padding: 10, gap: 8 },
  quote: { fontFamily: font.regular, fontSize: 13.5, color: colors.text, lineHeight: 20 },
  open: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', backgroundColor: colors.brandSoft, borderRadius: radius.pill, paddingHorizontal: 12, paddingVertical: 7 },
  openText: { fontFamily: font.semibold, fontSize: 12.5, color: colors.brandDark },
  toggle: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 14 },
  toggleText: { fontFamily: font.semibold, fontSize: 14, color: colors.brand },
  actions: { flexDirection: 'row', gap: 10 },
  outline: { flex: 1, height: 48, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  outlineText: { fontFamily: font.semibold, fontSize: 14.5, color: colors.brandDark },
  primary: { flex: 1.4, height: 48, borderRadius: radius.sm, backgroundColor: colors.brandDark, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  primaryText: { fontFamily: font.semibold, fontSize: 14.5, color: colors.onDark },
  docRow: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.sm, padding: 12 },
  docName: { fontFamily: font.semibold, fontSize: 14, color: colors.text },
  disclaimer: { fontFamily: font.regular, fontSize: 12, color: colors.muted, textAlign: 'center', lineHeight: 17 },
});
