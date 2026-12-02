import { Ionicons } from '@expo/vector-icons';
import { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { useAppLock } from '../context/AppLockContext';
import { colors } from '../theme';
import { Button } from './ui';

export function LockScreen() {
  const { unlock } = useAppLock();

  // Ask straight away; the button is there if the user cancels.
  useEffect(() => {
    void unlock();
  }, [unlock]);

  return (
    <View style={styles.overlay} accessibilityViewIsModal>
      <View style={styles.badge}>
        <Ionicons name="shield-checkmark" size={40} color="#FFFFFF" />
      </View>
      <Text style={styles.title}>DocIntel is locked</Text>
      <Text style={styles.body}>Your policies and medical papers stay hidden until you unlock.</Text>
      <Button title="Unlock" onPress={() => void unlock()} style={styles.button} />
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
    gap: 12,
  },
  badge: { width: 72, height: 72, borderRadius: 24, backgroundColor: colors.brand, alignItems: 'center', justifyContent: 'center', marginBottom: 8 },
  title: { fontSize: 20, fontWeight: '700', color: colors.text },
  body: { fontSize: 14, color: colors.muted, textAlign: 'center', lineHeight: 20 },
  button: { alignSelf: 'stretch', marginTop: 16 },
});
