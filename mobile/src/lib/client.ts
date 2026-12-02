import { createApi } from './api';
import { config } from './config';
import { getAccessToken, supabase } from './supabase';

// The app-wide API client. A 401 means the session is gone: sign out so the
// router sends the user back to sign-in.
export const api = createApi({
  baseUrl: config.apiBase,
  getToken: getAccessToken,
  onUnauthorized: () => {
    supabase.auth.signOut().catch(() => undefined);
  },
});

/** An <Image> source for an authenticated API path, e.g. a rendered page. */
export async function authedImageSource(path: string): Promise<{ uri: string; headers: Record<string, string> }> {
  const token = await getAccessToken();
  return { uri: `${config.apiBase}${path}`, headers: token ? { Authorization: `Bearer ${token}` } : {} };
}
