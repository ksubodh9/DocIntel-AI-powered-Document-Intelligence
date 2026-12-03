import { router } from 'expo-router';
import { useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, TextInput } from 'react-native';

import { DocumentSlots, SlotProgress, type Slot } from '../../components/DocumentSlots';
import { Button } from '../../components/ui';
import { useDocuments } from '../../hooks/useDocuments';
import { selectionToDocuments, validateSelection, type RoleSelection } from '../../lib/claimCheck';
import { api } from '../../lib/client';
import { colors, radius, font } from '../../theme';

const SLOTS: Slot[] = [
  { role: 'decision_letter', title: 'Rejection letter', hint: "The insurer's rejection or short-settlement letter", need: 'required' },
  { role: 'policy_wording', title: 'Policy wording', hint: 'The full terms and conditions, not only the schedule', need: 'required' },
  { role: 'medical_record', title: 'Discharge summary', hint: 'Diagnosis and dates from the hospital', need: 'recommended' },
  { role: 'proposal_form', title: 'Proposal form', hint: 'Shows what you declared when buying', need: 'recommended' },
  { role: 'bill', title: 'Hospital bills', hint: 'Optional · helps check deductions', need: 'optional' },
];

const REQUIRED = SLOTS.filter((s) => s.need === 'required');

export default function NewCase() {
  const { docs } = useDocuments();
  const [title, setTitle] = useState('');
  const [sel, setSel] = useState<RoleSelection>({});
  const [busy, setBusy] = useState(false);

  const filled = REQUIRED.filter((s) => Object.values(sel).includes(s.role)).length;
  const problem = validateSelection(sel);
  const notReady = (docs ?? []).filter((d) => sel[d.id] && d.status !== 'ready').length;

  async function create() {
    setBusy(true);
    try {
      const c = await api.createCase(title.trim() || 'Claim check', selectionToDocuments(sel));
      if (notReady === 0) await api.analyseCase(c.id).catch(() => undefined);
      router.replace({ pathname: '/case/[id]', params: { id: c.id } });
    } catch (e) {
      Alert.alert("Couldn't start the check", e instanceof Error ? e.message : 'Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      <Text style={styles.h1}>Add the claim documents</Text>
      <Text style={styles.lead}>We read them together and check every reason the insurer gave against your policy.</Text>

      <SlotProgress filled={filled} required={REQUIRED.length} />
      <DocumentSlots slots={SLOTS} docs={docs} sel={sel} onChange={setSel} />

      <Text style={styles.label}>Name this check (optional)</Text>
      <TextInput style={styles.input} value={title} onChangeText={setTitle} placeholder="e.g. Papa's pneumonia claim" placeholderTextColor={colors.muted} maxLength={255} />

      {problem ? <Text style={styles.muted}>{problem}</Text> : notReady > 0 ? <Text style={styles.muted}>Some documents are still being read; the check will be ready to run when they finish.</Text> : null}
      <Button title="Analyse claim" onPress={() => void create()} disabled={Boolean(problem)} loading={busy} />
      <Text style={styles.footnote}>Points to raise with your insurer, not legal advice.</Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 20, gap: 12, paddingBottom: 40 },
  h1: { fontSize: 22, fontFamily: font.bold, color: colors.heading, letterSpacing: -0.3 },
  lead: { fontFamily: font.regular, fontSize: 14, color: colors.muted, lineHeight: 20 },
  label: { fontSize: 13, fontFamily: font.semibold, color: colors.text, marginTop: 6 },
  input: { height: 46, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, paddingHorizontal: 12, fontFamily: font.regular, fontSize: 15, color: colors.text },
  muted: { fontFamily: font.regular, fontSize: 13, color: colors.muted },
  footnote: { fontFamily: font.regular, fontSize: 12, color: colors.muted, textAlign: 'center' },
});
