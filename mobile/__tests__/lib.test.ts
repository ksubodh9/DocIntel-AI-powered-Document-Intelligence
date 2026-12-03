import { createChunkedStorage, safeKey, type KeyValueStore } from '../src/lib/chunkedStore';
import { checkFile, extensionOf, mimeFor, normalizeFileName, scanFileName } from '../src/lib/files';
import { lockOnLaunch, lockOnResume } from '../src/lib/lockPolicy';
import { sharedToUploads } from '../src/lib/shared';
import { redirectSystemPath } from '../src/app/+native-intent';

function memoryStore(): KeyValueStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItemAsync: async (k) => data.get(k) ?? null,
    setItemAsync: async (k, v) => {
      if (!/^[A-Za-z0-9._-]+$/.test(k)) throw new Error(`invalid key ${k}`);
      data.set(k, v);
    },
    deleteItemAsync: async (k) => {
      data.delete(k);
    },
  };
}

describe('chunked secure storage', () => {
  it('round-trips a value larger than one chunk', async () => {
    const store = memoryStore();
    const s = createChunkedStorage(store, 10);
    const value = 'x'.repeat(25) + 'end';
    await s.setItem('sb-abc-auth-token', value);
    expect(await s.getItem('sb-abc-auth-token')).toBe(value);
    expect(store.data.get('sb-abc-auth-token__n')).toBe('3');
  });

  it('removes stale chunks when a shorter value overwrites a longer one', async () => {
    const store = memoryStore();
    const s = createChunkedStorage(store, 10);
    await s.setItem('k', 'a'.repeat(35));
    await s.setItem('k', 'short');
    expect(await s.getItem('k')).toBe('short');
    expect(store.data.has('k__3')).toBe(false);
  });

  it('treats a partial write as absent', async () => {
    const store = memoryStore();
    const s = createChunkedStorage(store, 10);
    await s.setItem('k', 'a'.repeat(25));
    store.data.delete('k__1');
    expect(await s.getItem('k')).toBeNull();
  });

  it('returns null for a missing key and cleans up on remove', async () => {
    const store = memoryStore();
    const s = createChunkedStorage(store, 10);
    expect(await s.getItem('nope')).toBeNull();
    await s.setItem('k', 'value');
    await s.removeItem('k');
    expect(store.data.size).toBe(0);
  });

  it('makes keys safe for SecureStore', () => {
    expect(safeKey('sb:https://x.supabase.co/auth')).toMatch(/^[A-Za-z0-9._-]+$/);
  });
});

describe('file helpers', () => {
  it('reads extensions and MIME types', () => {
    expect(extensionOf('Policy Wording.PDF')).toBe('.pdf');
    expect(extensionOf('noext')).toBe('');
    expect(mimeFor('a.jpeg')).toBe('image/jpeg');
    expect(mimeFor('a.unknown', 'application/x-thing')).toBe('application/x-thing');
  });

  it('normalises shared names', () => {
    expect(normalizeFileName('/data/user/0/cache/letter.pdf')).toBe('letter.pdf');
    expect(normalizeFileName('IMG-2026', 'image/jpeg')).toBe('IMG-2026.jpg');
    expect(normalizeFileName(null, 'application/pdf')).toBe('document.pdf');
    expect(normalizeFileName('bad:<name>?.pdf')).toBe('badname.pdf');
    const long = normalizeFileName('a'.repeat(300) + '.pdf');
    expect(long.length).toBe(120);
    expect(long.endsWith('.pdf')).toBe(true);
  });

  it('checks type, emptiness and size like the backend', () => {
    expect(checkFile('a.pdf', 1000, 50)).toEqual({ ok: true });
    expect(checkFile('a.exe', 1000, 50).ok).toBe(false);
    expect(checkFile('a.pdf', 0, 50).ok).toBe(false);
    expect(checkFile('a.pdf', 51 * 1024 * 1024, 50).ok).toBe(false);
    expect(checkFile('a.pdf', null, 50)).toEqual({ ok: true }); // size unknown: let the server decide
  });

  it('names scans by date', () => {
    expect(scanFileName(new Date(2026, 10, 22, 9, 5))).toBe('Scan 22 Nov 2026, 09.05.pdf');
  });
});

describe('app lock policy', () => {
  const base = { enabled: true, canAuthenticate: true, backgroundedAt: 1000 };
  it('locks on launch only when usable', () => {
    expect(lockOnLaunch({ enabled: true, canAuthenticate: true })).toBe(true);
    expect(lockOnLaunch({ enabled: true, canAuthenticate: false })).toBe(false);
    expect(lockOnLaunch({ enabled: false, canAuthenticate: true })).toBe(false);
  });
  it('locks on resume after the timeout', () => {
    expect(lockOnResume(base, 1000 + 59_999, 60_000)).toBe(false);
    expect(lockOnResume(base, 1000 + 60_000, 60_000)).toBe(true);
    expect(lockOnResume({ ...base, backgroundedAt: null }, 999_999, 60_000)).toBe(false);
    expect(lockOnResume({ ...base, enabled: false }, 999_999, 60_000)).toBe(false);
  });
});

describe('share intake', () => {
  it('keeps files and skips text and links', () => {
    const { uploads, skipped } = sharedToUploads([
      { contentUri: 'file:///cache/a', contentType: 'file', contentMimeType: 'application/pdf', originalName: 'Rejection letter', contentSize: 2048 },
      { contentUri: 'file:///cache/b.jpg', contentType: 'image', contentMimeType: 'image/jpeg', originalName: 'b.jpg', contentSize: 10 },
      { contentUri: null, contentType: 'text', contentMimeType: 'text/plain', originalName: null, contentSize: null },
      { contentUri: 'https://x.y', contentType: 'website', contentMimeType: 'text/html', originalName: null, contentSize: null },
    ]);
    expect(skipped).toBe(2);
    expect(uploads).toEqual([
      { uri: 'file:///cache/a', name: 'Rejection letter.pdf', type: 'application/pdf', size: 2048 },
      { uri: 'file:///cache/b.jpg', name: 'b.jpg', type: 'image/jpeg', size: 10 },
    ]);
  });

  it('routes share intents to the handler and leaves other links alone', () => {
    expect(redirectSystemPath({ path: 'docintel://expo-sharing?x=1', initial: true })).toBe('/handle-share');
    expect(redirectSystemPath({ path: 'docintel://document/abc', initial: false })).toBe('docintel://document/abc');
    expect(redirectSystemPath({ path: '/relative', initial: false })).toBe('/relative');
  });
});
