// Turn payloads shared into the app (Android share sheet via expo-sharing)
// into uploads. Pure, so it can be tested without the native module.

import { mimeFor, normalizeFileName } from './files';
import type { NewUpload } from './uploadQueue';

export interface SharedItem {
  contentUri: string | null;
  contentType: string | null;
  contentMimeType: string | null;
  originalName: string | null;
  contentSize: number | null;
}

export function sharedToUploads(items: SharedItem[]): { uploads: NewUpload[]; skipped: number } {
  const uploads: NewUpload[] = [];
  let skipped = 0;
  for (const it of items) {
    // Text and links can't be documents.
    if (!it.contentUri || it.contentType === 'text' || it.contentType === 'website') {
      skipped++;
      continue;
    }
    const name = normalizeFileName(it.originalName, it.contentMimeType);
    uploads.push({ uri: it.contentUri, name, type: mimeFor(name, it.contentMimeType), size: it.contentSize });
  }
  return { uploads, skipped };
}
