// Turn a grievance letter into a PDF and open the share sheet with it.
// expo-print is native: on a build without it, pdfSupported() is false and the
// screen offers text sharing only.

import { requireOptionalNativeModule } from 'expo';

type PrintModule = typeof import('expo-print');
let cached: PrintModule | null | undefined;

function print(): PrintModule | null {
  if (cached === undefined) {
    try {
      if (!requireOptionalNativeModule('ExpoPrint')) throw new Error('not in this build');
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      cached = require('expo-print') as PrintModule;
    } catch {
      cached = null;
    }
  }
  return cached;
}

export function pdfSupported(): boolean {
  return print() !== null;
}

function escape(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** A plain A4 letter: the text exactly as written, one paragraph per blank-line block. */
export function letterHtml(subject: string, body: string): string {
  const paras = body
    .split(/\n\s*\n/)
    .map((p) => `<p>${escape(p).replace(/\n/g, '<br>')}</p>`)
    .join('\n');
  return `<!doctype html><html><head><meta charset="utf-8"><style>
@page { size: A4; margin: 22mm 20mm; }
body { font-family: 'Noto Sans', 'Noto Sans Devanagari', sans-serif; font-size: 11.5pt; line-height: 1.5; color: #1D2B29; }
h1 { font-size: 12.5pt; margin: 0 0 14pt; }
p { margin: 0 0 10pt; }
</style></head><body><h1>Subject: ${escape(subject)}</h1>
${paras}
</body></html>`;
}

export async function shareLetterPdf(subject: string, body: string): Promise<void> {
  const P = print();
  if (!P) throw new Error('PDF export needs the latest app version.');
  const { uri } = await P.printToFileAsync({ html: letterHtml(subject, body) });
  const Sharing = await import('expo-sharing');
  await Sharing.shareAsync(uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle: subject });
}
