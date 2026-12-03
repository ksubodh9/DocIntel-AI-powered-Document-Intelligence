import { Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import { pageImagePath } from '../../lib/api';
import { api, authedImageSource } from '../../lib/client';
import { colors, radius, font } from '../../theme';

/** One page of a document as the server renders it, with the quoted clause highlighted. */
export default function PageView() {
  const { docId, page, boxes, title } = useLocalSearchParams<{ docId: string; page: string; boxes?: string; title?: string }>();
  const startPage = Math.max(1, Number(page) || 1);
  const [current, setCurrent] = useState(startPage);
  const [pages, setPages] = useState<number | null>(null);
  const [source, setSource] = useState<{ uri: string; headers: Record<string, string> } | null>(null);
  const [ratio, setRatio] = useState(1.414);
  const [error, setError] = useState<string | null>(null);
  const { width } = useWindowDimensions();

  useEffect(() => {
    api.getDocument(docId).then((d) => setPages(d.page_count || null)).catch(() => undefined);
  }, [docId]);

  useEffect(() => {
    let alive = true;
    setSource(null);
    setError(null);
    // Highlights belong to the page the quote is on.
    const path = pageImagePath(docId, current, current === startPage ? boxes : undefined);
    authedImageSource(path).then((src) => {
      if (!alive) return;
      setSource(src);
      Image.getSizeWithHeaders(
        src.uri,
        src.headers,
        (w, h) => alive && w > 0 && setRatio(h / w),
        () => alive && setError("This page couldn't be loaded."),
      );
    });
    return () => {
      alive = false;
    };
  }, [docId, current, startPage, boxes]);

  const imgWidth = width - 24;
  return (
    <View style={{ flex: 1, backgroundColor: colors.border }}>
      <Stack.Screen options={{ title: title ? `${title} · page ${current}` : `Page ${current}` }} />
      <ScrollView contentContainerStyle={styles.scroll} maximumZoomScale={3} minimumZoomScale={1} centerContent>
        {error ? (
          <Text style={styles.error}>{error}</Text>
        ) : source ? (
          <Image
            source={source}
            style={{ width: imgWidth, height: imgWidth * ratio, backgroundColor: '#FFFFFF', borderRadius: 4 }}
            resizeMode="contain"
            accessibilityLabel={`Page ${current}${current === startPage && boxes ? ', quoted text highlighted' : ''}`}
            onError={() => setError("This page couldn't be loaded.")}
          />
        ) : (
          <ActivityIndicator color={colors.brand} style={{ marginTop: 40 }} />
        )}
      </ScrollView>
      <View style={styles.bar}>
        <Pressable onPress={() => setCurrent((p) => Math.max(1, p - 1))} disabled={current <= 1} style={[styles.navBtn, current <= 1 && { opacity: 0.4 }]} accessibilityRole="button">
          <Text style={styles.navText}>Previous</Text>
        </Pressable>
        <Text style={styles.pageText}>
          Page {current}
          {pages ? ` of ${pages}` : ''}
        </Text>
        <Pressable onPress={() => setCurrent((p) => p + 1)} disabled={pages !== null && current >= pages} style={[styles.navBtn, pages !== null && current >= pages && { opacity: 0.4 }]} accessibilityRole="button">
          <Text style={styles.navText}>Next</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  scroll: { padding: 12, alignItems: 'center' },
  error: { color: colors.danger, marginTop: 40, fontFamily: font.regular, fontSize: 14 },
  bar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 12, backgroundColor: colors.surface, borderTopWidth: 1, borderTopColor: colors.border },
  navBtn: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: radius.pill, backgroundColor: colors.brandSoft },
  navText: { color: colors.brandDark, fontFamily: font.bold, fontSize: 14 },
  pageText: { fontSize: 14, color: colors.text, fontFamily: font.semibold },
});
