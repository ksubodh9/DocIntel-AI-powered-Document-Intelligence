import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { Button, StatusPill } from '../../components/ui';
import { useUploads } from '../../context/UploadsContext';
import { useDocuments } from '../../hooks/useDocuments';
import type { DocumentDetail, DocumentRole } from '../../lib/api';
import { selectionToDocuments, validateSelection, type RoleSelection } from '../../lib/claimCheck';
import { api } from '../../lib/client';
import { pickFiles, scanDocument, scannerAvailable } from '../../lib/intake';
import { colors, radius } from '../../theme';

type Need = 'required' | 'recommended' | 'optional';

const SLOTS: { role: DocumentRole; title: string; hint: string; need: Need }[] = [
  { role: 'decision_letter', title: 'Rejection letter', hint: "The insurer's rejection or short-settlement letter", need: 'required' },
  { role: 'policy_wording', title: 'Policy wording', hint: 'The full terms and conditions, not only the schedule', need: 'required' },
  { role: 'medical_record', title: 'Discharge summary', hint: 'Diagnosis and dates from the hospital', need: 'recommended' },
  { role: 'proposal_form', title: 'Proposal form', hint: 'Shows what you declared when buying', need: 'recommended' },
  { role: 'bill', title: 'Hospital bills', hint: 'Optional · helps check deductions', need: 'optional' },
];

const REQUIRED = SLOTS.filter((s) => s.need === 'required').length;

export default function NewCase() {
  const { docs } = useDocuments();
  const { queue, jobs } = useUploads();
  const [title, setTitle] = useState('');
  const [sel, setSel] = useState<RoleSelection>({});
  const [open, setOpen] = useState<DocumentRole | null>(null);
  const [busy, setBusy] = useState(false);
  // Upload job id → the slot it should fill once the server accepts it.
  const pending = useRef<Record<string, DocumentRole>>({});

  useEffect(() => {
    for (const j of jobs) {
      const role = pending.current[j.id];
      if (role && j.documentId) {
        delete pending.current[j.id];
        assign(j.documentId, role);
      } else if (role && j.phase === 'error') {
        delete pending.current[j.id];
      }
    }
  }, [jobs]);

  function assign(docId: string, role: DocumentRole) {
    setSel((s) => {
      const next: RoleSelection = {};
      for (const [k, r] of Object.entries(s)) if (r !== role && k !== docId) next[k] = r; // one document per slot
      next[docId] = role;
      return next;
    });
    setOpen(null);
  }

  function clear(role: DocumentRole) {
    setSel((s) => Object.fromEntries(Object.entries(s).filter(([, r]) => r !== role)));
  }

  async function addNew(role: DocumentRole, how: 'scan' | 'file') {
    try {
      const files = how === 'scan' ? [await scanDocument()].filter((f) => f !== null) : await pickFiles();
      if (!files.length) return;
      const added = queue.add(files.slice(0, 1));
      for (const j of added) if (j.phase !== 'error') pending.current[j.id] = role;
      setOpen(null);
    } catch (e) {
      Alert.alert('Something went wrong', e instanceof Error ? e.message : 'Please try again.');
    }
  }

  const byRole = (role: DocumentRole) => {
    const id = Object.entries(sel).find(([, r]) => r === role)?.[0];
    return id ? docs?.find((d) => d.id === id) ?? null : null;
  };
  const uploadingFor = (role: DocumentRole) => jobs.find((j) => pending.current[j.id] === role);
  const filled = SLOTS.filter((s) => s.need === 'required' && byRole(s.role)).length;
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

      <View style={styles.progressRow}>
        <Text style={styles.progressText}>
          {filled} of {REQUIRED} required
        </Text>
        <View style={styles.track}>
          <View style={[styles.fill, { width: `${(filled / REQUIRED) * 100}%` }]} />
        </View>
      </View>

      {SLOTS.map((slot) => {
        const doc = byRole(slot.role);
        const job = uploadingFor(slot.role);
        const isOpen = open === slot.role;
        const choices = (docs ?? []).filter((d) => d.status !== 'error' && sel[d.id] === undefined);
        return (
          <View key={slot.role} style={[styles.slot, doc && styles.slotDone]}>
            <View style={styles.slotRow}>
              <View style={[styles.check, doc && styles.checkOn]}>
                {doc ? <Ionicons name="checkmark" size={16} color="#FFFFFF" /> : null}
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={styles.slotTitle}>
                  {slot.title}
                  {slot.need === 'required' ? <Text style={styles.req}> · required</Text> : null}
                </Text>
                <Text style={styles.slotHint} numberOfLines={1}>
                  {doc ? doc.original_filename || doc.filename : job ? `Uploading ${job.name}…` : slot.hint}
                </Text>
              </View>
              {doc && doc.status !== 'ready' && <StatusPill status={doc.status} />}
              {doc ? (
                <Pressable onPress={() => clear(slot.role)} hitSlop={10} accessibilityRole="button" accessibilityLabel={`Remove ${slot.title}`}>
                  <Ionicons name="close-circle" size={22} color={colors.muted} />
                </Pressable>
              ) : (
                <Pressable onPress={() => setOpen(isOpen ? null : slot.role)} style={styles.addBtn} accessibilityRole="button" accessibilityLabel={`Add ${slot.title}`}>
                  <Text style={styles.addText}>{isOpen ? 'Close' : 'Add'}</Text>
                </Pressable>
              )}
            </View>
            {isOpen && (
              <View style={styles.chooser}>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  {scannerAvailable() && <ChooserBtn icon="scan-outline" label="Scan" onPress={() => void addNew(slot.role, 'scan')} />}
                  <ChooserBtn icon="folder-open-outline" label="Choose file" onPress={() => void addNew(slot.role, 'file')} />
                </View>
                {choices.length > 0 && <Text style={styles.chooserHead}>Or use one you've added</Text>}
                {choices.map((d) => (
                  <ExistingDoc key={d.id} d={d} onPress={() => assign(d.id, slot.role)} />
                ))}
              </View>
            )}
          </View>
        );
      })}

      <Text style={styles.label}>Name this check (optional)</Text>
      <TextInput style={styles.input} value={title} onChangeText={setTitle} placeholder="e.g. Papa's pneumonia claim" placeholderTextColor={colors.muted} maxLength={255} />

      {problem ? <Text style={styles.muted}>{problem}</Text> : notReady > 0 ? <Text style={styles.muted}>Some documents are still being read; the check will be ready to run when they finish.</Text> : null}
      <Button title="Analyse claim" onPress={() => void create()} disabled={Boolean(problem)} loading={busy} />
      <Text style={styles.footnote}>Points to raise with your insurer, not legal advice.</Text>
    </ScrollView>
  );
}

function ChooserBtn({ icon, label, onPress }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={styles.chooserBtn} accessibilityRole="button">
      <Ionicons name={icon} size={18} color={colors.brandDark} />
      <Text style={styles.chooserBtnText}>{label}</Text>
    </Pressable>
  );
}

function ExistingDoc({ d, onPress }: { d: DocumentDetail; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={styles.existing} accessibilityRole="button">
      <Ionicons name="document-text-outline" size={18} color={colors.blue} />
      <Text style={styles.existingName} numberOfLines={1}>
        {d.original_filename || d.filename}
      </Text>
      {d.status !== 'ready' && <StatusPill status={d.status} />}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: { padding: 20, gap: 12, paddingBottom: 40 },
  h1: { fontSize: 22, fontWeight: '700', color: colors.text, letterSpacing: -0.3 },
  lead: { fontSize: 14, color: colors.muted, lineHeight: 20 },
  progressRow: { gap: 6, marginVertical: 4 },
  progressText: { fontSize: 13, fontWeight: '600', color: colors.brandDark },
  track: { height: 6, borderRadius: 3, backgroundColor: colors.border, overflow: 'hidden' },
  fill: { height: 6, backgroundColor: colors.brand },
  slot: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md },
  slotDone: { borderColor: colors.brand },
  slotRow: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 },
  check: { width: 26, height: 26, borderRadius: 13, borderWidth: 2, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  checkOn: { backgroundColor: colors.brand, borderColor: colors.brand },
  slotTitle: { fontSize: 14.5, fontWeight: '600', color: colors.text },
  req: { fontSize: 12, fontWeight: '500', color: colors.danger },
  slotHint: { fontSize: 12.5, color: colors.muted },
  addBtn: { backgroundColor: colors.brandSoft, borderRadius: radius.pill, paddingHorizontal: 14, paddingVertical: 7 },
  addText: { color: colors.brandDark, fontWeight: '700', fontSize: 13 },
  chooser: { borderTopWidth: 1, borderTopColor: colors.border, padding: 14, gap: 8 },
  chooserHead: { fontSize: 12, fontWeight: '700', color: colors.muted, marginTop: 4 },
  chooserBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: colors.brandSoft, borderRadius: radius.pill, paddingHorizontal: 14, paddingVertical: 9 },
  chooserBtnText: { color: colors.brandDark, fontWeight: '700', fontSize: 13 },
  existing: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 },
  existingName: { flex: 1, fontSize: 14, color: colors.text },
  label: { fontSize: 13, fontWeight: '600', color: colors.text, marginTop: 6 },
  input: { height: 46, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, paddingHorizontal: 12, fontSize: 15, color: colors.text },
  muted: { fontSize: 13, color: colors.muted },
  footnote: { fontSize: 12, color: colors.muted, textAlign: 'center' },
});
