// The ways a document gets into the app: the system document scanner and the
// file picker. (The share sheet is handled in src/app/handle-share.tsx.)

import { CameraView } from 'expo-camera';
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';

import { mimeFor, normalizeFileName, PICKER_TYPES, scanFileName } from './files';
import type { NewUpload } from './uploadQueue';

export function scannerAvailable(): boolean {
  return CameraView.isDocumentScannerAvailable;
}

/**
 * Open the system scanner (ML Kit on Android): edge detection, crop and
 * multi-page capture, stitched into one PDF. Returns null if cancelled.
 */
export async function scanDocument(): Promise<NewUpload | null> {
  const result = await CameraView.scanDocumentAsync({ requestPdf: true });
  if (!result?.pdfUri) return null;
  let size: number | null = null;
  try {
    size = new File(result.pdfUri).size;
  } catch {
    size = null;
  }
  return { uri: result.pdfUri, name: scanFileName(), type: 'application/pdf', size };
}

export async function pickFiles(): Promise<NewUpload[]> {
  const result = await DocumentPicker.getDocumentAsync({
    type: PICKER_TYPES,
    multiple: true,
    copyToCacheDirectory: true,
  });
  if (result.canceled) return [];
  return result.assets.map((a) => {
    const name = normalizeFileName(a.name, a.mimeType);
    return { uri: a.uri, name, type: mimeFor(name, a.mimeType), size: a.size ?? null };
  });
}
