import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { BrandIcon, Logo, OwlMark, Waves, type BrandIconName } from '../components/brand';
import { colors, font, radius } from '../theme';

const POINTS: { icon: BrandIconName; title: string; body: string }[] = [
  { icon: 'coverage', title: 'Understand your policy', body: 'Plain answers, quoted from your own policy with the page they are on.' },
  { icon: 'review', title: "Check the insurer's decision", body: 'Each rejection reason is checked against the exact clause it relies on.' },
  { icon: 'deadline', title: 'Know what to do next', body: 'Clear next steps and the deadlines that apply to you.' },
];

/** First screen for signed-out users (layout follows the brand board's onboarding). */
export default function Welcome() {
  const { width, height } = useWindowDimensions();
  // Scale the hero with the screen so the whole page fits on most phones without scrolling.
  const owl = Math.round(Math.min(168, Math.max(112, height * 0.19)));
  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={styles.container} bounces={false}>
        <View style={styles.top}>
          <Logo height={68} tagline style={styles.logo} />
          <Text style={styles.title}>A second opinion for your family's health insurance.</Text>
        </View>

        <View style={[styles.hero, { height: owl + 28 }]}>
          <Waves width={width} style={styles.heroWaves} />
          <OwlMark size={owl} style={styles.owl} />
        </View>

        <View style={styles.points}>
          {POINTS.map((p) => (
            <View key={p.title} style={styles.point}>
              <BrandIcon name={p.icon} size={24} color={colors.brand} />
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={styles.pointTitle}>{p.title}</Text>
                <Text style={styles.pointBody}>{p.body}</Text>
              </View>
            </View>
          ))}
        </View>

        <View style={styles.actions}>
          <Pressable
            onPress={() => router.push({ pathname: '/sign-in', params: { mode: 'up' } })}
            style={({ pressed }) => [styles.primary, pressed && { opacity: 0.9 }]}
            accessibilityRole="button"
          >
            <Text style={styles.primaryText}>Get started</Text>
            <Ionicons name="arrow-forward" size={18} color={colors.onDark} />
          </Pressable>
          <Pressable
            onPress={() => router.push({ pathname: '/sign-in', params: { mode: 'in' } })}
            style={styles.secondary}
            accessibilityRole="button"
          >
            <Text style={styles.secondaryText}>I already have an account</Text>
          </Pressable>
          <Text style={styles.note}>
            BimaVani is independent: we don't sell insurance and never share your documents. Findings are points to raise
            with your insurer, not legal or medical advice.
          </Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bg },
  container: { flexGrow: 1, paddingTop: 28, paddingBottom: 16 },
  top: { paddingHorizontal: 24 },
  // Breathing room between the logo and the headline.
  logo: { marginBottom: 36 },
  title: { fontFamily: font.bold, fontSize: 27, color: colors.heading, letterSpacing: -0.5, lineHeight: 34 },
  hero: { marginTop: 8, justifyContent: 'flex-end', alignItems: 'center' },
  heroWaves: { position: 'absolute', bottom: 0, left: 0 },
  owl: { marginBottom: 14 },
  points: { paddingHorizontal: 24, paddingTop: 18, gap: 14 },
  point: { flexDirection: 'row', gap: 14, alignItems: 'flex-start' },
  pointTitle: { fontFamily: font.semibold, fontSize: 15, color: colors.heading },
  pointBody: { fontFamily: font.regular, fontSize: 13.5, color: colors.muted, lineHeight: 19 },
  actions: { paddingHorizontal: 24, gap: 6, marginTop: 'auto', paddingTop: 24 },
  primary: {
    height: 52,
    borderRadius: radius.sm,
    backgroundColor: colors.brandDark,
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryText: { color: colors.onDark, fontFamily: font.semibold, fontSize: 16 },
  secondary: { height: 48, alignItems: 'center', justifyContent: 'center' },
  secondaryText: { color: colors.brand, fontFamily: font.semibold, fontSize: 15 },
  note: { fontFamily: font.regular, fontSize: 11.5, color: colors.muted, textAlign: 'center', lineHeight: 16 },
});
