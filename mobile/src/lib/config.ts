// EXPO_PUBLIC_* variables are inlined at build time (see .env.example).
// On the Android emulator the host machine is 10.0.2.2, not localhost.

export const config = {
  apiBase: (process.env.EXPO_PUBLIC_API_BASE ?? 'http://10.0.2.2:8000/api/v1').replace(/\/+$/, ''),
  supabaseUrl: process.env.EXPO_PUBLIC_SUPABASE_URL ?? '',
  supabaseAnonKey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '',
  // Mirrors the backend's MAX_FILE_SIZE_MB default.
  maxUploadMb: Number(process.env.EXPO_PUBLIC_MAX_UPLOAD_MB ?? 50),
  // Lock again after the app has been in the background this long.
  lockAfterMs: 60_000,
};

export const supabaseConfigured = Boolean(config.supabaseUrl && config.supabaseAnonKey);
