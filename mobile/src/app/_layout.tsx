import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { ActivityIndicator, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { LockScreen } from '../components/LockScreen';
import { AppLockProvider, useAppLock } from '../context/AppLockContext';
import { AuthProvider, useAuth } from '../context/AuthContext';
import { UploadsProvider } from '../context/UploadsContext';
import { colors } from '../theme';

function RootNavigator() {
  const { session, loading } = useAuth();
  const lock = useAppLock();

  if (loading || !lock.ready) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg }}>
        <ActivityIndicator color={colors.brand} />
      </View>
    );
  }

  const signedIn = Boolean(session);
  return (
    <>
      <Stack screenOptions={{ headerShadowVisible: false, headerStyle: { backgroundColor: colors.bg }, contentStyle: { backgroundColor: colors.bg } }}>
        <Stack.Protected guard={signedIn}>
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="add" options={{ presentation: 'modal', title: 'Add documents' }} />
          <Stack.Screen name="document/[id]" options={{ title: 'Document' }} />
          <Stack.Screen name="handle-share" options={{ title: 'Shared with DocIntel' }} />
          <Stack.Screen name="documents" options={{ title: 'All documents' }} />
          <Stack.Screen name="ask/index" options={{ title: 'Am I covered?' }} />
          <Stack.Screen name="ask/[id]" options={{ title: 'Am I covered?' }} />
          <Stack.Screen name="clause/[caseId]" options={{ title: 'Clause view' }} />
          <Stack.Screen name="page/[docId]" options={{ title: 'Page' }} />
          <Stack.Screen name="case/new" options={{ title: 'New Claim Check' }} />
          <Stack.Screen name="case/[id]" options={{ title: 'Claim Check' }} />
        </Stack.Protected>
        <Stack.Protected guard={!signedIn}>
          <Stack.Screen name="sign-in" options={{ headerShown: false }} />
        </Stack.Protected>
      </Stack>
      {/* The lock sits above everything, so no document is visible underneath. */}
      {signedIn && lock.locked && <LockScreen />}
    </>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <AuthProvider>
        <AppLockProvider>
          <UploadsProvider>
            <RootNavigator />
          </UploadsProvider>
        </AppLockProvider>
      </AuthProvider>
    </SafeAreaProvider>
  );
}
