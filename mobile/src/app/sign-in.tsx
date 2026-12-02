import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '../components/ui';
import { useAuth } from '../context/AuthContext';
import { colors, radius } from '../theme';

export default function SignIn() {
  const { signIn, signUp, configured } = useAuth();
  const [mode, setMode] = useState<'in' | 'up'>('in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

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
            <View style={styles.logo}>
              <Ionicons name="shield-checkmark" size={30} color="#FFFFFF" />
            </View>
            <Text style={styles.brandName}>DocIntel</Text>
          </View>
          <Text style={styles.title}>{mode === 'in' ? 'Sign in' : 'Create your account'}</Text>
          <Text style={styles.sub}>Know what your insurance papers really say, and what you're owed.</Text>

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
  brand: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 32 },
  logo: { width: 44, height: 44, borderRadius: 14, backgroundColor: colors.brand, alignItems: 'center', justifyContent: 'center' },
  brandName: { fontSize: 20, fontWeight: '700', color: colors.text },
  title: { fontSize: 26, fontWeight: '700', color: colors.text, letterSpacing: -0.4 },
  sub: { fontSize: 14, color: colors.muted, marginTop: 6, marginBottom: 20, lineHeight: 20 },
  warning: { backgroundColor: colors.warnSoft, color: colors.warn, padding: 12, borderRadius: radius.sm, fontSize: 13, marginBottom: 12 },
  label: { fontSize: 13, fontWeight: '600', color: colors.text, marginTop: 14, marginBottom: 6 },
  input: { height: 48, borderRadius: radius.sm, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, paddingHorizontal: 14, fontSize: 15, color: colors.text },
  message: { color: colors.danger, fontSize: 13, marginTop: 12 },
  switch: { alignItems: 'center', padding: 16 },
  switchText: { color: colors.brand, fontWeight: '600', fontSize: 14 },
});
