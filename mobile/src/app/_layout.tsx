import { useFonts } from 'expo-font';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { ActivityIndicator, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { LockScreen } from '../components/LockScreen';
import { AppLockProvider, useAppLock } from '../context/AppLockContext';
import { AuthProvider, useAuth } from '../context/AuthContext';
import { UploadsProvider } from '../context/UploadsContext';
import { colors, font } from '../theme';

const FONTS = {
  [font.regular]: require('../../assets/fonts/Inter_400Regular.ttf'),
  [font.medium]: require('../../assets/fonts/Inter_500Medium.ttf'),
  [font.semibold]: require('../../assets/fonts/Inter_600SemiBold.ttf'),
  [font.bold]: require('../../assets/fonts/Inter_700Bold.ttf'),
};

function RootNavigator() {
  const { session, loading } = useAuth();
  const lock = useAppLock();
  const [fontsLoaded, fontError] = useFonts(FONTS);

  // A font failure falls back to the system face rather than blocking the app.
  if (loading || !lock.ready || (!fontsLoaded && !fontError)) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg }}>
        <ActivityIndicator color={colors.brand} />
      </View>
    );
  }

  const signedIn = Boolean(session);
  return (
    <>
      <Stack
        screenOptions={{
          headerShadowVisible: false,
          headerStyle: { backgroundColor: colors.bg },
          headerTintColor: colors.brandDark,
          headerTitleStyle: { fontFamily: font.semibold, fontSize: 17, color: colors.heading },
          headerBackButtonDisplayMode: 'minimal',
          contentStyle: { backgroundColor: colors.bg },
        }}
      >
        <Stack.Protected guard={signedIn}>
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="add" options={{ presentation: 'modal', title: 'Add documents' }} />
          <Stack.Screen name="document/[id]" options={{ title: 'Document' }} />
          <Stack.Screen name="handle-share" options={{ title: 'Shared with BimaVani' }} />
          <Stack.Screen name="documents" options={{ title: 'All documents' }} />
          <Stack.Screen name="ask/index" options={{ title: 'Am I covered?' }} />
          <Stack.Screen name="ask/[id]" options={{ title: 'Am I covered?' }} />
          <Stack.Screen name="clause/[caseId]" options={{ title: 'Clause view' }} />
          <Stack.Screen name="page/[docId]" options={{ title: 'Page' }} />
          <Stack.Screen name="case/new" options={{ title: 'New Claim Check' }} />
          <Stack.Screen name="case/[id]" options={{ title: 'Claim Check' }} />
          <Stack.Screen name="grievance/[caseId]" options={{ title: 'Grievance letter' }} />
          <Stack.Screen name="policy/index" options={{ title: 'My policies' }} />
          <Stack.Screen name="policy/new" options={{ title: 'Add your policy' }} />
          <Stack.Screen name="policy/[id]" options={{ title: 'Policy & cover' }} />
        </Stack.Protected>
        <Stack.Protected guard={!signedIn}>
          <Stack.Screen name="welcome" options={{ headerShown: false }} />
          <Stack.Screen name="sign-in" options={{ title: '', headerTransparent: true, headerStyle: { backgroundColor: 'transparent' } }} />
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
