import { Ionicons } from '@expo/vector-icons';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator, Alert, KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, Share, StyleSheet, Text,
  TextInput, View,
} from 'react-native';

import { BrandIcon, EvidenceLabel } from '../../components/brand';
import { Button, Card, Segmented } from '../../components/ui';
import type { Grievance, LetterDetails, LetterLanguage, LetterTone, TimelineStep } from '../../lib/api';
import { formatDate } from '../../lib/claimCheck';
import { api } from '../../lib/client';
import { localIso, nextStep, parseUserDate, remainingBlanks, shareMessage, STATE_LABEL } from '../../lib/grievance';
import { pdfSupported, shareLetterPdf } from '../../lib/letterPdf';
import { colors, font, radius } from '../../theme';

const LANGUAGES: { value: LetterLanguage; label: string }[] = [
  { value: 'en', label: 'English' },
  { value: 'hi', label: 'हिन्दी' },
];
const TONES: { value: LetterTone; label: string }[] = [
  { value: 'polite', label: 'Polite' },
  { value: 'firm', label: 'Firm' },
];
const DETAIL_FIELDS: { key: keyof LetterDetails; label: string; placeholder: string }[] = [
  { key: 'name', label: 'Your name', placeholder: 'As on the policy' },
  { key: 'policy_number', label: 'Policy number', placeholder: 'From your schedule' },
  { key: 'claim_number', label: 'Claim number', placeholder: "From the insurer's letter" },
  { key: 'insurer', label: 'Insurance company', placeholder: 'e.g. Star Health and Allied Insurance' },
];

/** Draft, edit and share a grievance letter, then track the escalation dates. */
export default function GrievanceScreen() {
  const { caseId } = useLocalSearchParams<{ caseId: string }>();
  const [saved, setSaved] = useState<Grievance | null>(null);
  const [language, setLanguage] = useState<LetterLanguage>('en');
  const [tone, setTone] = useState<LetterTone>('polite');
  const [details, setDetails] = useState<LetterDetails>({});
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [edited, setEdited] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [drafting, setDrafting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showDetails, setShowDetails] = useState(false);

  const draft = useCallback(
    async (lang: LetterLanguage, t: LetterTone, d: LetterDetails) => {
      setDrafting(true);
      setError(null);
      try {
        const letter = await api.draftLetter(caseId, lang, t, d);
        setSubject(letter.subject);
        setBody(letter.body);
        setEdited(false);
        setNotice(lang === 'hi' && !letter.translated ? 'Some points could not be translated reliably and are kept in English.' : null);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Could not draft the letter.');
      } finally {
        setDrafting(false);
      }
    },
    [caseId],
  );

  useEffect(() => {
    (async () => {
      try {
        const g = await api.getGrievance(caseId);
        if (g) {
          setSaved(g);
          setLanguage(g.language);
          setTone(g.tone);
          setSubject(g.subject);
          setBody(g.body);
        } else {
          await draft('en', 'polite', {});
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Could not load the letter.');
      } finally {
        setLoading(false);
      }
    })();
  }, [caseId, draft]);

  /** Switching language or tone redrafts; confirm first if the user has edited the text. */
  function change(next: { language?: LetterLanguage; tone?: LetterTone }) {
    const lang = next.language ?? language;
    const t = next.tone ?? tone;
    const go = () => {
      setLanguage(lang);
      setTone(t);
      void draft(lang, t, details);
    };
    if (!edited && !saved) return go();
    Alert.alert('Redraft the letter?', 'Your edits to the current text will be replaced.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Redraft', onPress: go },
    ]);
  }

  async function save(extra: { sent_on?: string | null; reply_on?: string | null } = {}) {
    setSaving(true);
    try {
      const g = await api.saveGrievance(caseId, {
        language,
        tone,
        subject,
        body,
        sent_on: extra.sent_on !== undefined ? extra.sent_on : saved?.sent_on ?? null,
        reply_on: extra.reply_on !== undefined ? extra.reply_on : saved?.reply_on ?? null,
      });
      setSaved(g);
      setEdited(false);
      return g;
    } catch (e) {
      Alert.alert('Could not save', e instanceof Error ? e.message : 'Please try again.');
      return null;
    } finally {
      setSaving(false);
    }
  }

  async function share(asPdf: boolean) {
    const blanks = remainingBlanks(subject + '\n' + body);
    const go = () =>
      (asPdf ? shareLetterPdf(subject, body) : Share.share({ title: subject, message: shareMessage(subject, body) })).catch((e) =>
        asPdf ? Alert.alert('Could not make the PDF', e instanceof Error ? e.message : 'Please try again.') : undefined,
      );
    if (blanks.length) {
      Alert.alert('Some details are missing', `Fill in ${blanks.length} blank${blanks.length === 1 ? '' : 's'} like ${blanks[0]} before sending.`, [
        { text: 'Fill them in', style: 'cancel' },
        { text: 'Share anyway', onPress: go },
      ]);
      return;
    }
    await go();
  }

  function markSent() {
    Alert.alert('When did you send it?', 'The dates for the next steps are counted from this day.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Today', onPress: () => void save({ sent_on: localIso() }) },
    ]);
  }

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.brand} />
      </View>
    );
  }

  const blanks = remainingBlanks(subject + '\n' + body);

  return (
    <>
      <Stack.Screen options={{ title: 'Grievance letter' }} />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
          {saved?.sent_on ? <Timeline g={saved} onReply={(d) => void save({ reply_on: d })} onSentDate={(d) => void save({ sent_on: d })} /> : null}

          <Text style={styles.h1}>{saved?.sent_on ? 'Your letter' : 'Your grievance letter'}</Text>
          <Text style={styles.lead}>
            Built from the points to raise in your Claim Check. Each one quotes your policy word for word. Read it, fill any
            blanks, then send it to the insurer's grievance team.
          </Text>

          <Text style={styles.label}>Language</Text>
          <Segmented label="Letter language" options={LANGUAGES} value={language} onChange={(v) => change({ language: v })} />
          <Text style={styles.label}>Tone</Text>
          <Segmented label="Letter tone" options={TONES} value={tone} onChange={(v) => change({ tone: v })} />
          <Text style={styles.hint}>
            {tone === 'polite' ? 'Asks the insurer to review the decision.' : 'Disputes the decision and sets the 14-day reply deadline.'}
          </Text>

          <Pressable onPress={() => setShowDetails((v) => !v)} style={styles.detailsToggle} accessibilityRole="button" accessibilityState={{ expanded: showDetails }}>
            <Text style={styles.detailsToggleText}>Your details</Text>
            {blanks.length > 0 && <Text style={styles.blankCount}>{blanks.length} to fill</Text>}
            <Ionicons name={showDetails ? 'chevron-up' : 'chevron-down'} size={18} color={colors.brand} />
          </Pressable>
          {showDetails && (
            <Card style={{ gap: 10 }}>
              {DETAIL_FIELDS.map((f) => (
                <View key={f.key} style={{ gap: 4 }}>
                  <Text style={styles.fieldLabel}>{f.label}</Text>
                  <TextInput
                    style={styles.input}
                    value={details[f.key] ?? ''}
                    onChangeText={(v) => setDetails((d) => ({ ...d, [f.key]: v }))}
                    placeholder={f.placeholder}
                    placeholderTextColor={colors.muted}
                    maxLength={120}
                  />
                </View>
              ))}
              <Button title="Put these in the letter" variant="secondary" onPress={() => change({})} loading={drafting} />
            </Card>
          )}

          {error && <Text style={styles.error}>{error}</Text>}
          {notice && <Text style={styles.notice}>{notice}</Text>}

          <View style={styles.preview}>
            {drafting ? (
              <ActivityIndicator color={colors.brand} style={{ padding: 30 }} />
            ) : (
              <>
                <Text style={styles.fieldLabel}>Subject</Text>
                <TextInput
                  style={[styles.input, styles.subject]}
                  value={subject}
                  onChangeText={(v) => {
                    setSubject(v);
                    setEdited(true);
                  }}
                  multiline
                />
                <Text style={styles.fieldLabel}>Letter · tap to edit</Text>
                <TextInput
                  style={styles.letter}
                  value={body}
                  onChangeText={(v) => {
                    setBody(v);
                    setEdited(true);
                  }}
                  multiline
                  textAlignVertical="top"
                  accessibilityLabel="Letter text"
                />
              </>
            )}
          </View>
          {blanks.length > 0 && (
            <View style={styles.blanks}>
              <BrandIcon name="insight" size={16} color={colors.accentText} />
              <Text style={styles.blanksText}>
                Fill in {blanks.join(', ')} under Your details, or edit the letter directly.
              </Text>
            </View>
          )}

          <View style={styles.row}>
            <Pressable onPress={() => void share(false)} style={({ pressed }) => [styles.primary, pressed && { opacity: 0.9 }]} accessibilityRole="button">
              <Ionicons name="share-outline" size={18} color={colors.onDark} />
              <Text style={styles.primaryText}>Share as text</Text>
            </Pressable>
            <Pressable onPress={() => void save()} style={({ pressed }) => [styles.outline, pressed && { opacity: 0.85 }]} accessibilityRole="button">
              {saving ? <ActivityIndicator color={colors.brandDark} /> : <Text style={styles.outlineText}>{edited || !saved ? 'Save' : 'Saved'}</Text>}
            </Pressable>
          </View>
          {pdfSupported() && (
            <Pressable onPress={() => void share(true)} style={({ pressed }) => [styles.pdf, pressed && { opacity: 0.85 }]} accessibilityRole="button">
              <Ionicons name="document-outline" size={18} color={colors.brandDark} />
              <Text style={styles.outlineText}>Share as PDF</Text>
            </Pressable>
          )}
          {!saved?.sent_on && <Button title="I've sent it" variant="secondary" onPress={markSent} />}

          <View style={styles.action}>
            <EvidenceLabel kind="action" />
            <Text style={styles.small}>
              Send it to the grievance email or address on your insurer's website or policy, and keep the documents it
              mentions ready to attach. Keep a copy of what you send.
            </Text>
          </View>
          <Text style={styles.footnote}>BimaVani isn't a lawyer or your insurer. The letter states points from your documents; the insurer decides the claim.</Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </>
  );
}

const DOT: Record<string, string> = { done: colors.brand, due: colors.accent, overdue: colors.danger, upcoming: colors.border };

function Timeline({ g, onReply, onSentDate }: { g: Grievance; onReply: (iso: string | null) => void; onSentDate: (iso: string) => void }) {
  const next = nextStep(g.timeline);
  const [editing, setEditing] = useState(false);
  const [typed, setTyped] = useState('');

  return (
    <View style={styles.timelineCard}>
      <Text style={styles.timelineTitle}>What happens next</Text>
      {next && (
        <Text style={styles.timelineNext}>
          Next: {next.title.toLowerCase()} · {formatDate(next.date)}
        </Text>
      )}
      <View style={{ gap: 0, marginTop: 6 }}>
        {g.timeline.map((s, i) => (
          <Step key={s.key} s={s} last={i === g.timeline.length - 1} />
        ))}
      </View>

      <View style={styles.timelineActions}>
        {!g.reply_on ? (
          <Pressable onPress={() => onReply(localIso())} style={styles.chip} accessibilityRole="button">
            <Text style={styles.chipText}>Insurer replied today</Text>
          </Pressable>
        ) : (
          <Pressable onPress={() => onReply(null)} style={styles.chip} accessibilityRole="button">
            <Text style={styles.chipText}>Replied {formatDate(g.reply_on)} · undo</Text>
          </Pressable>
        )}
        <Pressable onPress={() => setEditing((v) => !v)} style={styles.chip} accessibilityRole="button">
          <Text style={styles.chipText}>Change sent date</Text>
        </Pressable>
      </View>
      {editing && (
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
          <TextInput style={[styles.input, { flex: 1 }]} value={typed} onChangeText={setTyped} placeholder="DD/MM/YYYY" placeholderTextColor={colors.muted} keyboardType="numbers-and-punctuation" />
          <Button
            title="Set"
            onPress={() => {
              const iso = parseUserDate(typed);
              if (!iso) return Alert.alert('Check the date', 'Type it as DD/MM/YYYY, e.g. 20/11/2026.');
              setEditing(false);
              onSentDate(iso);
            }}
            style={{ paddingHorizontal: 18 }}
          />
        </View>
      )}
      <View style={styles.links}>
        <Pressable onPress={() => void Linking.openURL('https://www.cioins.co.in')} accessibilityRole="link">
          <Text style={styles.link}>Insurance Ombudsman (cioins.co.in)</Text>
        </Pressable>
        <Pressable onPress={() => void Linking.openURL('https://bimabharosa.irdai.gov.in')} accessibilityRole="link">
          <Text style={styles.link}>IRDAI Bima Bharosa</Text>
        </Pressable>
      </View>
    </View>
  );
}

function Step({ s, last }: { s: TimelineStep; last: boolean }) {
  return (
    <View style={styles.step}>
      <View style={styles.rail}>
        <View style={[styles.dot, { backgroundColor: DOT[s.state] ?? colors.border }]}>
          {s.state === 'done' && <Ionicons name="checkmark" size={11} color={colors.onDark} />}
        </View>
        {!last && <View style={styles.line} />}
      </View>
      <View style={{ flex: 1, paddingBottom: last ? 0 : 14, gap: 2 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
          <Text style={styles.stepTitle}>{s.title}</Text>
          <Text style={[styles.stepState, s.state === 'overdue' && { color: colors.danger }, s.state === 'due' && { color: colors.accentText }]}>
            {STATE_LABEL[s.state] ?? s.state}
          </Text>
        </View>
        <Text style={styles.stepDate}>{formatDate(s.date)}</Text>
        {s.detail ? <Text style={styles.small}>{s.detail}</Text> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  container: { padding: 20, gap: 10, paddingBottom: 40 },
  h1: { fontSize: 22, fontFamily: font.bold, color: colors.heading, letterSpacing: -0.3 },
  lead: { fontFamily: font.regular, fontSize: 14, color: colors.muted, lineHeight: 20 },
  label: { fontFamily: font.semibold, fontSize: 13, color: colors.text, marginTop: 6 },
  hint: { fontFamily: font.regular, fontSize: 12.5, color: colors.muted },
  detailsToggle: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 10, marginTop: 4 },
  detailsToggleText: { flex: 1, fontFamily: font.semibold, fontSize: 15, color: colors.heading },
  blankCount: { fontFamily: font.semibold, fontSize: 12, color: colors.accentText, backgroundColor: colors.accentSoft, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 2, overflow: 'hidden' },
  fieldLabel: { fontFamily: font.semibold, fontSize: 12, color: colors.muted },
  input: { minHeight: 44, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, paddingHorizontal: 12, fontFamily: font.regular, fontSize: 15, color: colors.text },
  subject: { paddingVertical: 10, fontFamily: font.semibold },
  preview: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: 14, gap: 6 },
  letter: { minHeight: 320, fontFamily: font.regular, fontSize: 14, lineHeight: 21, color: colors.text, padding: 0 },
  blanks: { flexDirection: 'row', gap: 8, backgroundColor: colors.accentSoft, borderRadius: radius.sm, padding: 10, alignItems: 'flex-start' },
  blanksText: { flex: 1, fontFamily: font.regular, fontSize: 13, color: colors.text, lineHeight: 18 },
  error: { color: colors.danger, fontFamily: font.regular, fontSize: 13 },
  notice: { color: colors.info, fontFamily: font.regular, fontSize: 13 },
  row: { flexDirection: 'row', gap: 10, marginTop: 4 },
  primary: { flex: 1.6, height: 50, borderRadius: radius.sm, backgroundColor: colors.brandDark, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  primaryText: { fontFamily: font.semibold, fontSize: 15, color: colors.onDark },
  outline: { flex: 1, height: 50, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  outlineText: { fontFamily: font.semibold, fontSize: 15, color: colors.brandDark },
  pdf: { height: 48, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  action: { backgroundColor: colors.accentSoft, borderRadius: radius.sm, padding: 12, gap: 6, marginTop: 6 },
  small: { fontFamily: font.regular, fontSize: 12.5, color: colors.muted, lineHeight: 18 },
  footnote: { fontFamily: font.regular, fontSize: 12, color: colors.muted, textAlign: 'center', lineHeight: 17 },
  timelineCard: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg, padding: 16, gap: 6, marginBottom: 8 },
  timelineTitle: { fontFamily: font.bold, fontSize: 17, color: colors.heading },
  timelineNext: { fontFamily: font.medium, fontSize: 13.5, color: colors.brand },
  step: { flexDirection: 'row', gap: 12 },
  rail: { alignItems: 'center', width: 18 },
  dot: { width: 18, height: 18, borderRadius: 9, alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  line: { flex: 1, width: 2, backgroundColor: colors.border, marginVertical: 2 },
  stepTitle: { flex: 1, fontFamily: font.semibold, fontSize: 14, color: colors.text },
  stepState: { fontFamily: font.semibold, fontSize: 12, color: colors.muted },
  stepDate: { fontFamily: font.medium, fontSize: 13, color: colors.brandDark },
  timelineActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 },
  chip: { backgroundColor: colors.brandSoft, borderRadius: radius.pill, paddingHorizontal: 12, paddingVertical: 7 },
  chipText: { fontFamily: font.semibold, fontSize: 12.5, color: colors.brandDark },
  links: { gap: 6, marginTop: 8 },
  link: { fontFamily: font.semibold, fontSize: 13, color: colors.brand, textDecorationLine: 'underline' },
});
