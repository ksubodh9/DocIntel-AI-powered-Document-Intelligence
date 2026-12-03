// One row per document a flow needs (letter, wording, schedule...). Each row can
// scan, pick a file or reuse an uploaded document; new uploads fill their row
// once the server accepts them. Used by Claim Check and Policy Card.
import { Ionicons } from '@expo/vector-icons';
import { useEffect, useRef, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import { useUploads } from '../context/UploadsContext';
import type { DocumentDetail, DocumentRole } from '../lib/api';
import type { RoleSelection } from '../lib/claimCheck';
import { pickFiles, scanDocument, scannerAvailable } from '../lib/intake';
import { colors, font, radius } from '../theme';
import { StatusPill } from './ui';

export type Need = 'required' | 'recommended' | 'optional';
export type Slot = { role: DocumentRole; title: string; hint: string; need: Need };

export function DocumentSlots({
  slots,
  docs,
  sel,
  onChange,
}: {
  slots: Slot[];
  docs: DocumentDetail[] | null;
  sel: RoleSelection;
  onChange: (update: (s: RoleSelection) => RoleSelection) => void;
}) {
  const { queue, jobs } = useUploads();
  const [open, setOpen] = useState<DocumentRole | null>(null);
  // Upload job id → the slot it should fill once the server accepts it.
  const pending = useRef<Record<string, DocumentRole>>({});

  function assign(docId: string, role: DocumentRole) {
    onChange((s) => {
      const next: RoleSelection = {};
      for (const [k, r] of Object.entries(s)) if (r !== role && k !== docId) next[k] = r; // one document per slot
      next[docId] = role;
      return next;
    });
    setOpen(null);
  }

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
    // assign only uses stable setters, so jobs is the only dependency.
  }, [jobs]);

  function clear(role: DocumentRole) {
    onChange((s) => Object.fromEntries(Object.entries(s).filter(([, r]) => r !== role)));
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

  return (
    <View style={{ gap: 12 }}>
      {slots.map((slot) => {
        const doc = byRole(slot.role);
        const job = uploadingFor(slot.role);
        const isOpen = open === slot.role;
        const choices = (docs ?? []).filter((d) => d.status !== 'error' && sel[d.id] === undefined);
        return (
          <View key={slot.role} style={[styles.slot, doc && styles.slotDone]}>
            <View style={styles.slotRow}>
              <View style={[styles.check, doc && styles.checkOn]}>
                {doc ? <Ionicons name="checkmark" size={16} color={colors.onDark} /> : null}
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={styles.slotTitle}>
                  {slot.title}
                  {slot.need === 'required' ? <Text style={styles.req}> · required</Text> : null}
                  {slot.need === 'recommended' ? <Text style={styles.rec}> · recommended</Text> : null}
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
    </View>
  );
}

/** "1 of 2 required" with a bar, above the slots. */
export function SlotProgress({ filled, required }: { filled: number; required: number }) {
  return (
    <View style={styles.progressRow}>
      <Text style={styles.progressText}>
        {filled} of {required} required
      </Text>
      <View style={styles.track}>
        <View style={[styles.fill, { width: `${required ? (filled / required) * 100 : 0}%` }]} />
      </View>
    </View>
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
      <Ionicons name="document-text-outline" size={18} color={colors.brand} />
      <Text style={styles.existingName} numberOfLines={1}>
        {d.original_filename || d.filename}
      </Text>
      {d.status !== 'ready' && <StatusPill status={d.status} />}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  progressRow: { gap: 6, marginVertical: 4 },
  progressText: { fontSize: 13, fontFamily: font.semibold, color: colors.brandDark },
  track: { height: 6, borderRadius: 3, backgroundColor: colors.border, overflow: 'hidden' },
  fill: { height: 6, backgroundColor: colors.brand },
  slot: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md },
  slotDone: { borderColor: colors.brand },
  slotRow: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 },
  check: { width: 26, height: 26, borderRadius: 13, borderWidth: 2, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  checkOn: { backgroundColor: colors.brand, borderColor: colors.brand },
  slotTitle: { fontSize: 14.5, fontFamily: font.semibold, color: colors.text },
  req: { fontSize: 12, fontFamily: font.medium, color: colors.danger },
  rec: { fontSize: 12, fontFamily: font.medium, color: colors.accentText },
  slotHint: { fontFamily: font.regular, fontSize: 12.5, color: colors.muted },
  addBtn: { backgroundColor: colors.brandSoft, borderRadius: radius.pill, paddingHorizontal: 14, paddingVertical: 7 },
  addText: { color: colors.brandDark, fontFamily: font.bold, fontSize: 13 },
  chooser: { borderTopWidth: 1, borderTopColor: colors.border, padding: 14, gap: 8 },
  chooserHead: { fontSize: 12, fontFamily: font.bold, color: colors.muted, marginTop: 4 },
  chooserBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: colors.brandSoft, borderRadius: radius.pill, paddingHorizontal: 14, paddingVertical: 9 },
  chooserBtnText: { color: colors.brandDark, fontFamily: font.bold, fontSize: 13 },
  existing: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 },
  existingName: { flex: 1, fontFamily: font.regular, fontSize: 14, color: colors.text },
});
