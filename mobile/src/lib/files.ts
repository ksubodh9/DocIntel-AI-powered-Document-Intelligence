// Client-side checks that mirror the backend (app/utils/doc_utils.py), so the
// user hears "unsupported file" before spending data on an upload. The
// backend still validates everything; this is only a fast first pass.

export const SUPPORTED_EXTENSIONS = [
  '.pdf', '.docx', '.pptx', '.xlsx', '.xls', '.csv', '.txt', '.md',
  '.html', '.htm', '.jpg', '.jpeg', '.png', '.bmp', '.tiff', '.gif',
] as const;

const MIME_BY_EXT: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.xls': 'application/vnd.ms-excel',
  '.csv': 'text/csv',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.html': 'text/html',
  '.htm': 'text/html',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.bmp': 'image/bmp',
  '.tiff': 'image/tiff',
  '.gif': 'image/gif',
};

const EXT_BY_MIME: Record<string, string> = {
  'application/pdf': '.pdf',
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/gif': '.gif',
  'image/bmp': '.bmp',
  'image/tiff': '.tiff',
};

/** MIME types for the document picker. */
export const PICKER_TYPES = Array.from(new Set(Object.values(MIME_BY_EXT)));

export function extensionOf(name: string): string {
  const m = /\.[A-Za-z0-9]+$/.exec(name.trim());
  return m ? m[0].toLowerCase() : '';
}

export function mimeFor(name: string, fallback?: string | null): string {
  return MIME_BY_EXT[extensionOf(name)] ?? fallback ?? 'application/octet-stream';
}

/**
 * Make a safe, readable upload name. Shared files often arrive with no
 * extension (content:// URIs) or with path segments, so derive one from the
 * MIME type when needed.
 */
export function normalizeFileName(name: string | null | undefined, mimeType?: string | null): string {
  let base = (name ?? '').split(/[\\/]/).pop() ?? '';
  base = base.replace(/[\u0000-\u001f<>:"|?*]/g, '').trim();
  if (!base) base = 'document';
  if (!extensionOf(base) && mimeType && EXT_BY_MIME[mimeType]) base += EXT_BY_MIME[mimeType];
  if (base.length > 120) {
    const ext = extensionOf(base);
    base = base.slice(0, 120 - ext.length) + ext;
  }
  return base;
}

/** "Scan 22 Nov 2026, 14:05.pdf" */
export function scanFileName(now: Date = new Date()): string {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const pad = (n: number) => String(n).padStart(2, '0');
  return `Scan ${now.getDate()} ${months[now.getMonth()]} ${now.getFullYear()}, ${pad(now.getHours())}.${pad(now.getMinutes())}.pdf`;
}

export type FileCheck = { ok: true } | { ok: false; reason: string };

export function checkFile(name: string, size: number | null | undefined, maxMb: number): FileCheck {
  const ext = extensionOf(name);
  if (!(SUPPORTED_EXTENSIONS as readonly string[]).includes(ext)) {
    return { ok: false, reason: ext ? `${ext} files aren't supported.` : "This file has no type, so it can't be read." };
  }
  if (size === 0) return { ok: false, reason: 'This file is empty.' };
  if (size != null && size > maxMb * 1024 * 1024) {
    return { ok: false, reason: `This file is larger than ${maxMb} MB.` };
  }
  return { ok: true };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
