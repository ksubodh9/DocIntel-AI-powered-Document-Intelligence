import { Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Logo } from '../components/brand';
import { Button } from '../components/ui';
import Welcome from './welcome';
import { useAuth } from '../context/AuthContext';
import { colors, radius, font } from '../theme';

export default function SignIn() {
  const { signIn, signUp, configured } = useAuth();
  const params = useLocalSearchParams<{ mode?: string }>();
  const [mode, setMode] = useState<'in' | 'up'>(params.mode === 'up' ? 'up' : 'in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  // Signed-out visits (first launch, after sign-out) arrive without a mode:
  // show the welcome screen; its buttons come back here with a mode.
  // The header must be hidden here: its background would cover the logo.
  if (!params.mode)
    return (
      <>
        <Stack.Screen options={{ headerShown: false }} />
        <Welcome />
      </>
    );

  const valid = /\S+@\S+\.\S+/.test(email) && password.length >= (mode === 'up' ? 8 : 1);

  async function submit() {
    setBusy(true);
    setMessage(null);
    const err = mode === 'in' ? await signIn(email, password) : await signUp(email, password);
    setBusy(false);
    if (err) setMessage(err);
  }

  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
          <View style={styles.brand}>
            <Logo height={56} tagline />
          </View>
          <Text style={styles.title}>{mode === 'in' ? 'Sign in' : 'Create your account'}</Text>
          <Text style={styles.sub}>{mode === 'in' ? 'Welcome back. Your policies and checks are waiting.' : 'Free to use. Your documents stay private and are never shared.'}</Text>

          {!configured && (
            <Text style={styles.warning}>
              Sign-in isn't set up in this build. Add EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY to mobile/.env.
            </Text>
          )}

          <Text style={styles.label}>Email</Text>
          <TextInput
            style={styles.input}
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            autoComplete="email"
            keyboardType="email-address"
            textContentType="emailAddress"
            placeholder="you@example.com"
            placeholderTextColor={colors.muted}
          />
          <Text style={styles.label}>Password</Text>
          <TextInput
            style={styles.input}
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            autoComplete={mode === 'in' ? 'current-password' : 'new-password'}
            textContentType={mode === 'in' ? 'password' : 'newPassword'}
            placeholder={mode === 'up' ? 'At least 8 characters' : ''}
            placeholderTextColor={colors.muted}
            onSubmitEditing={() => valid && void submit()}
          />

          {message && <Text style={styles.message}>{message}</Text>}

          <Button title={mode === 'in' ? 'Sign in' : 'Create account'} onPress={() => void submit()} loading={busy} disabled={!valid || !configured} style={{ marginTop: 20 }} />

          <Pressable
            onPress={() => {
              setMode(mode === 'in' ? 'up' : 'in');
              setMessage(null);
            }}
            style={styles.switch}
            accessibilityRole="button"
          >
            <Text style={styles.switchText}>{mode === 'in' ? 'New here? Create an account' : 'Already have an account? Sign in'}</Text>
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bg },
  container: { padding: 24, paddingTop: 48 },
  brand: { alignItems: 'center', marginBottom: 40 },
  title: { fontSize: 26, fontFamily: font.bold, color: colors.heading, letterSpacing: -0.4, textAlign: 'center' },
  sub: { fontFamily: font.regular, fontSize: 14, color: colors.muted, marginTop: 6, marginBottom: 20, lineHeight: 20, textAlign: 'center' },
  warning: { backgroundColor: colors.warnSoft, color: colors.warn, padding: 12, borderRadius: radius.sm, fontFamily: font.regular, fontSize: 13, marginBottom: 12 },
  label: { fontSize: 13, fontFamily: font.semibold, color: colors.text, marginTop: 14, marginBottom: 6 },
  input: { height: 48, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, paddingHorizontal: 14, fontFamily: font.regular, fontSize: 15, color: colors.text },
  message: { color: colors.danger, fontFamily: font.regular, fontSize: 13, marginTop: 12 },
  switch: { alignItems: 'center', padding: 16 },
  switchText: { color: colors.brand, fontFamily: font.semibold, fontSize: 14 },
});
