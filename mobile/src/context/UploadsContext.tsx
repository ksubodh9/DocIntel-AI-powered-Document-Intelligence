import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { api } from '../lib/client';
import { config } from '../lib/config';
import { createUploadQueue, type UploadJob, type UploadQueue } from '../lib/uploadQueue';

interface UploadsValue {
  queue: UploadQueue;
  jobs: UploadJob[];
  /** Bumps whenever a job finishes, so lists know to refetch. */
  finishedCount: number;
}

const UploadsContext = createContext<UploadsValue | null>(null);

// One queue for the whole app, so uploads keep going while the user moves
// between screens.
export function UploadsProvider({ children }: { children: ReactNode }) {
  const queueRef = useRef<UploadQueue | null>(null);
  if (!queueRef.current) queueRef.current = createUploadQueue(api, config.maxUploadMb);
  const queue = queueRef.current;
  const [jobs, setJobs] = useState<UploadJob[]>(queue.jobs);

  useEffect(() => queue.subscribe(setJobs), [queue]);

  const finishedCount = jobs.filter((j) => j.phase === 'ready' || (j.phase === 'error' && j.documentId)).length;
  const value = useMemo(() => ({ queue, jobs, finishedCount }), [queue, jobs, finishedCount]);
  return <UploadsContext.Provider value={value}>{children}</UploadsContext.Provider>;
}

export function useUploads(): UploadsValue {
  const v = useContext(UploadsContext);
  if (!v) throw new Error('useUploads must be used inside UploadsProvider');
  return v;
}
