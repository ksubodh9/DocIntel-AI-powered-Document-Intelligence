import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { citationSource, Quote } from '../../components/Quote';
import { boxesParam, type Citation } from '../../lib/api';
import { api } from '../../lib/client';
import { colors, radius, font } from '../../theme';

type Message = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  citations?: Citation[];
  notFound?: boolean;
  failed?: boolean;
};

const MAX_QUESTION = 1000;

export default function Ask() {
  const { id, name } = useLocalSearchParams<{ id: string; name?: string }>();
  const insets = useSafeAreaInsets();
  const [messages, setMessages] = useState<Message[]>([]);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [loading, setLoading] = useState(true);
  const list = useRef<FlatList<Message>>(null);

  useEffect(() => {
    let alive = true;
    api
      .chatHistory(id)
      .then((h) => {
        if (!alive) return;
        setMessages(
          h.map((m) => ({
            id: m.id,
            role: m.role === 'user' ? 'user' : 'assistant',
            content: m.content,
            citations: m.citations ?? undefined,
          })),
        );
      })
      .catch(() => undefined)
      .finally(() => alive && setLoading(false));
    // Suggestions may need a model call the first time; never block on them.
    api
      .suggestedQuestions(id)
      .then((q) => alive && setSuggestions(q.slice(0, 4)))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [id]);

  async function send(text: string) {
    const question = text.trim();
    if (!question || sending) return;
    setInput('');
    setSending(true);
    const mine: Message = { id: `local-${Date.now()}`, role: 'user', content: question };
    setMessages((m) => [...m, mine]);
    try {
      const a = await api.ask(id, question);
      setMessages((m) => [
        ...m,
        { id: a.message_id, role: 'assistant', content: a.answer, citations: a.citations, notFound: !a.sources_found },
      ]);
    } catch (e) {
      setMessages((m) => [
        ...m,
        { id: `err-${Date.now()}`, role: 'assistant', content: e instanceof Error ? e.message : 'Something went wrong.', failed: true },
      ]);
    } finally {
      setSending(false);
    }
  }

  const empty = !loading && messages.length === 0;

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={90}>
      <Stack.Screen options={{ title: 'Am I covered?', headerBackTitle: 'Back' }} />
      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator color={colors.brand} />
        </View>
      ) : (
        <FlatList
          ref={list}
          data={messages}
          keyExtractor={(m) => m.id}
          contentContainerStyle={styles.list}
          onContentSizeChange={() => list.current?.scrollToEnd({ animated: true })}
          ListHeaderComponent={
            empty ? (
              <View style={styles.intro}>
                <Text style={styles.introTitle}>Ask in your own words</Text>
                <Text style={styles.introBody}>
                  Answers come only from this document, with the page they're from. If it doesn't say, you'll be told so.
                </Text>
              </View>
            ) : undefined
          }
          renderItem={({ item }) => <Bubble m={item} docId={id} />}
          ListFooterComponent={
            <View style={{ gap: 8 }}>
              {sending && (
                <View style={[styles.bubble, styles.assistant, styles.typing]}>
                  <ActivityIndicator size="small" color={colors.brand} />
                  <Text style={styles.muted}>Reading the document…</Text>
                </View>
              )}
              {empty && suggestions.length > 0 && (
                <View style={styles.suggestions}>
                  {suggestions.map((q) => (
                    <Pressable key={q} onPress={() => void send(q)} style={styles.chip} accessibilityRole="button">
                      <Text style={styles.chipText}>{q}</Text>
                    </Pressable>
                  ))}
                </View>
              )}
            </View>
          }
        />
      )}
      <View style={[styles.composer, { paddingBottom: Math.max(insets.bottom, 10) }]}>
        <TextInput
          style={styles.input}
          value={input}
          onChangeText={(t) => setInput(t.slice(0, MAX_QUESTION))}
          placeholder="e.g. Is cataract surgery covered?"
          placeholderTextColor={colors.muted}
          multiline
          editable={!sending}
          accessibilityLabel="Your question"
        />
        <Pressable
          onPress={() => void send(input)}
          disabled={!input.trim() || sending}
          style={[styles.send, (!input.trim() || sending) && { opacity: 0.4 }]}
          accessibilityRole="button"
          accessibilityLabel="Send"
        >
          <Text style={styles.sendText}>Ask</Text>
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

function Bubble({ m, docId }: { m: Message; docId: string }) {
  if (m.role === 'user') {
    return (
      <View style={[styles.bubble, styles.user]}>
        <Text style={styles.userText}>{m.content}</Text>
      </View>
    );
  }
  return (
    <View style={[styles.bubble, styles.assistant, m.failed && { borderColor: colors.danger }]}>
      <Text style={[styles.answer, m.failed && { color: colors.danger }]}>{m.content}</Text>
      {m.notFound && <Text style={styles.muted}>Not found in this document.</Text>}
      {!m.notFound &&
        (m.citations ?? []).slice(0, 3).map((c) => (
          <Quote
            key={c.chunk_id}
            text={c.text}
            source={citationSource(c)}
            onOpen={() =>
              router.push({
                pathname: '/page/[docId]',
                params: { docId: c.document_id || docId, page: String(c.page), boxes: boxesParam(c.location) ?? '' },
              })
            }
          />
        ))}
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  list: { padding: 16, gap: 10 },
  intro: { padding: 8, gap: 6, marginBottom: 8 },
  introTitle: { fontSize: 18, fontFamily: font.bold, color: colors.heading },
  introBody: { fontFamily: font.regular, fontSize: 14, color: colors.muted, lineHeight: 20 },
  bubble: { borderRadius: radius.md, padding: 12, gap: 8, maxWidth: '92%' },
  user: { backgroundColor: colors.brandDark, alignSelf: 'flex-end' },
  userText: { color: colors.onDark, fontFamily: font.regular, fontSize: 14.5, lineHeight: 20 },
  assistant: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, alignSelf: 'flex-start' },
  answer: { fontFamily: font.regular, fontSize: 14.5, color: colors.text, lineHeight: 21 },
  typing: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  muted: { fontFamily: font.regular, fontSize: 13, color: colors.muted },
  suggestions: { gap: 8, marginTop: 4 },
  chip: { borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, borderRadius: radius.md, padding: 12 },
  chipText: { fontFamily: font.regular, fontSize: 14, color: colors.brandDark },
  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, paddingHorizontal: 12, paddingTop: 10, borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.surface },
  input: { flex: 1, minHeight: 44, maxHeight: 120, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.border, paddingHorizontal: 12, paddingVertical: 10, fontFamily: font.regular, fontSize: 15, color: colors.text, backgroundColor: colors.bg },
  send: { height: 44, paddingHorizontal: 18, borderRadius: radius.pill, backgroundColor: colors.brandDark, alignItems: 'center', justifyContent: 'center' },
  sendText: { color: colors.onDark, fontFamily: font.bold, fontSize: 15 },
});
