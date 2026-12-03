// A small sequential upload queue, independent of React so it can be tested.
// Each job: validate → upload (progress) → wait for server processing.

import { ApiError, type Api, type UploadFile } from './api';
import { checkFile } from './files';

export type JobPhase = 'waiting' | 'uploading' | 'processing' | 'ready' | 'error';

export interface UploadJob {
  id: string;
  name: string;
  phase: JobPhase;
  progress: number; // 0..1, upload only
  documentId?: string;
  error?: string;
}

export interface NewUpload extends UploadFile {
  size?: number | null;
}

type Listener = (jobs: UploadJob[]) => void;

export function createUploadQueue(api: Pick<Api, 'uploadDocument' | 'waitForProcessing'>, maxMb: number) {
  let jobs: UploadJob[] = [];
  const files = new Map<string, NewUpload>();
  const listeners = new Set<Listener>();
  let running = false;
  let seq = 0;

  const emit = () => listeners.forEach((l) => l(jobs));
  const patch = (id: string, p: Partial<UploadJob>) => {
    jobs = jobs.map((j) => (j.id === id ? { ...j, ...p } : j));
    emit();
  };

  async function run() {
    if (running) return;
    running = true;
    try {
      for (;;) {
        const job = jobs.find((j) => j.phase === 'waiting');
        if (!job) break;
        const file = files.get(job.id)!;
        try {
          patch(job.id, { phase: 'uploading', progress: 0 });
          const res = await api.uploadDocument(file, (f) => patch(job.id, { progress: f }));
          if (res.status === 'error') {
            patch(job.id, { phase: 'error', documentId: res.document_id, error: res.message || 'This file could not be read.' });
            continue;
          }
          patch(job.id, { phase: 'processing', progress: 1, documentId: res.document_id });
          const final = res.status === 'ready' ? res : await api.waitForProcessing(res.document_id);
          if (final.status === 'ready') patch(job.id, { phase: 'ready' });
          else patch(job.id, { phase: 'error', error: ('error_message' in final && final.error_message) || 'Processing failed.' });
        } catch (e) {
          patch(job.id, { phase: 'error', error: e instanceof ApiError || e instanceof Error ? e.message : 'Upload failed.' });
        } finally {
          files.delete(job.id);
        }
      }
    } finally {
      running = false;
    }
  }

  return {
    /** Add files; ones that fail the local check are recorded as errors at once. */
    add(newFiles: NewUpload[]): UploadJob[] {
      const added: UploadJob[] = newFiles.map((f) => {
        const id = `u${Date.now()}_${seq++}`;
        const check = checkFile(f.name, f.size, maxMb);
        if (!check.ok) return { id, name: f.name, phase: 'error' as const, progress: 0, error: check.reason };
        files.set(id, f);
        return { id, name: f.name, phase: 'waiting' as const, progress: 0 };
      });
      jobs = [...added, ...jobs];
      emit();
      void run();
      return added;
    },
    /** Remove finished jobs (ready or error) from the list. */
    clearFinished() {
      jobs = jobs.filter((j) => j.phase !== 'ready' && j.phase !== 'error');
      emit();
    },
    dismiss(id: string) {
      jobs = jobs.filter((j) => j.id !== id || j.phase === 'uploading' || j.phase === 'processing');
      emit();
    },
    subscribe(l: Listener) {
      listeners.add(l);
      l(jobs);
      return () => {
        listeners.delete(l);
      };
    },
    get jobs() {
      return jobs;
    },
  };
}

export type UploadQueue = ReturnType<typeof createUploadQueue>;
