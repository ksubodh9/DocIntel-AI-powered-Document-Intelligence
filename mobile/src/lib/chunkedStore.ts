// expo-secure-store values should stay under ~2 KB, but a Supabase session
// (access + refresh token + user) is larger. This adapter splits a value into
// numbered chunks and keeps a count under the base key.

export interface KeyValueStore {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
}

export const CHUNK_SIZE = 1800;

// SecureStore keys may only contain alphanumerics, ".", "-" and "_".
export function safeKey(key: string): string {
  return key.replace(/[^A-Za-z0-9._-]/g, '_');
}

export function createChunkedStorage(store: KeyValueStore, chunkSize = CHUNK_SIZE) {
  const countKey = (k: string) => `${safeKey(k)}__n`;
  const partKey = (k: string, i: number) => `${safeKey(k)}__${i}`;

  async function removeItem(key: string): Promise<void> {
    const n = Number((await store.getItemAsync(countKey(key))) ?? 0);
    for (let i = 0; i < n; i++) await store.deleteItemAsync(partKey(key, i));
    await store.deleteItemAsync(countKey(key));
  }

  return {
    async getItem(key: string): Promise<string | null> {
      const raw = await store.getItemAsync(countKey(key));
      if (raw === null) return null;
      const n = Number(raw);
      const parts: string[] = [];
      for (let i = 0; i < n; i++) {
        const part = await store.getItemAsync(partKey(key, i));
        if (part === null) return null; // partial write: treat as absent
        parts.push(part);
      }
      return parts.join('');
    },

    async setItem(key: string, value: string): Promise<void> {
      await removeItem(key);
      const n = Math.max(1, Math.ceil(value.length / chunkSize));
      for (let i = 0; i < n; i++) {
        await store.setItemAsync(partKey(key, i), value.slice(i * chunkSize, (i + 1) * chunkSize));
      }
      // Count last, so a crash mid-write never exposes a truncated value.
      await store.setItemAsync(countKey(key), String(n));
    },

    removeItem,
  };
}
