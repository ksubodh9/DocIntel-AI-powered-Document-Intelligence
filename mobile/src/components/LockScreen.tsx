import { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { useAppLock } from '../context/AppLockContext';
import { colors, font } from '../theme';
import { OwlMark } from './brand';
import { Button } from './ui';

export function LockScreen() {
  const { unlock } = useAppLock();

  // Ask straight away; the button is there if the user cancels.
  useEffect(() => {
    void unlock();
  }, [unlock]);

  return (
    <View style={styles.overlay} accessibilityViewIsModal>
      <OwlMark size={112} style={{ marginBottom: 8 }} />
      <Text style={styles.title}>BimaVani is locked</Text>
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
  title: { fontSize: 20, fontFamily: font.bold, color: colors.heading },
  body: { fontFamily: font.regular, fontSize: 14, color: colors.muted, textAlign: 'center', lineHeight: 20 },
  button: { alignSelf: 'stretch', marginTop: 16 },
});
