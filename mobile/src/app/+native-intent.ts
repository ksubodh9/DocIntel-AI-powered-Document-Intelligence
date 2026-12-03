// Files shared into the app from WhatsApp, Gmail, Files etc. arrive as a
// system URL with the host "expo-sharing". Send those to the share handler.

export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  try {
    if (new URL(path).hostname === 'expo-sharing') return '/handle-share';
    return path;
  } catch {
    return path;
  }
}
