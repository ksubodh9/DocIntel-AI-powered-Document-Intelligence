import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, View } from 'react-native';

import { BrandIcon } from '../../components/brand';
import { DocumentSlots, SlotProgress, type Slot } from '../../components/DocumentSlots';
import { Button } from '../../components/ui';
import { useDocuments } from '../../hooks/useDocuments';
import { selectionToDocuments, type RoleSelection } from '../../lib/claimCheck';
import { api } from '../../lib/client';
import { validatePolicySelection } from '../../lib/policyCard';
import { colors, font } from '../../theme';

const SLOTS: Slot[] = [
  { role: 'policy_wording', title: 'Policy wording', hint: 'The full terms and conditions booklet', need: 'required' },
  { role: 'policy_schedule', title: 'Policy schedule', hint: 'Sum insured, dates and who is covered', need: 'recommended' },
];

export default function NewPolicy() {
  const { docs } = useDocuments();
  const [sel, setSel] = useState<RoleSelection>({});
  const [busy, setBusy] = useState(false);

  const problem = validatePolicySelection(sel);
  const filled = Object.values(sel).includes('policy_wording') ? 1 : 0;
  const notReady = (docs ?? []).filter((d) => sel[d.id] && d.status !== 'ready').length;
  const hasSchedule = Object.values(sel).includes('policy_schedule');

  async function create() {
    setBusy(true);
    try {
      const p = await api.createPolicy(selectionToDocuments(sel));
      if (notReady === 0) await api.buildPolicy(p.id).catch(() => undefined);
      router.replace({ pathname: '/policy/[id]', params: { id: p.id } });
    } catch (e) {
      Alert.alert("Couldn't add the policy", e instanceof Error ? e.message : 'Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      <Text style={styles.h1}>Add your policy</Text>
      <Text style={styles.lead}>
        We read the terms and show your limits, waiting periods and exclusions in plain words, each with the page it comes from.
      </Text>

      <SlotProgress filled={filled} required={1} />
      <DocumentSlots slots={SLOTS} docs={docs} sel={sel} onChange={setSel} />

      {!hasSchedule && !problem && (
        <View style={styles.tip}>
          <BrandIcon name="insight" size={18} color={colors.accentText} />
          <Text style={styles.tipText}>
            Without the schedule we can't show your sum insured, the rupee value of limits, or when waiting periods end.
          </Text>
        </View>
      )}

      {problem ? (
        <Text style={styles.muted}>{problem}</Text>
      ) : notReady > 0 ? (
        <Text style={styles.muted}>Some documents are still being read; your card will be built when they finish.</Text>
      ) : null}
      <Button title="Build my Policy Card" onPress={() => void create()} disabled={Boolean(problem)} loading={busy} />
      <Text style={styles.footnote}>Your documents stay private and are never shared.</Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 20, gap: 12, paddingBottom: 40 },
  h1: { fontSize: 22, fontFamily: font.bold, color: colors.heading, letterSpacing: -0.3 },
  lead: { fontFamily: font.regular, fontSize: 14, color: colors.muted, lineHeight: 20 },
  tip: { flexDirection: 'row', gap: 10, backgroundColor: colors.accentSoft, borderRadius: 12, padding: 12, alignItems: 'flex-start' },
  tipText: { flex: 1, fontFamily: font.regular, fontSize: 13, color: colors.text, lineHeight: 19 },
  muted: { fontFamily: font.regular, fontSize: 13, color: colors.muted },
  footnote: { fontFamily: font.regular, fontSize: 12, color: colors.muted, textAlign: 'center' },
});
