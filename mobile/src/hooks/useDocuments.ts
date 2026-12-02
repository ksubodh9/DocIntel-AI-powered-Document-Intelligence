import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';

import { useUploads } from '../context/UploadsContext';
import type { DocumentDetail } from '../lib/api';
import { api } from '../lib/client';

/** The user's documents, refreshed on focus, after uploads finish, and while any are still processing. */
export function useDocuments() {
  const [docs, setDocs] = useState<DocumentDetail[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const { finishedCount, jobs } = useUploads();
  const mounted = useRef(true);

  const load = useCallback(async () => {
    try {
      const list = await api.listDocuments();
      if (!mounted.current) return;
      setDocs(list);
      setError(null);
    } catch (e) {
      if (mounted.current) setError(e instanceof Error ? e.message : 'Could not load documents.');
    }
  }, []);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  // A newly uploaded document appears as soon as its upload is accepted.
  const accepted = jobs.filter((j) => j.documentId).length;
  useEffect(() => {
    if (finishedCount > 0 || accepted > 0) void load();
  }, [finishedCount, accepted, load]);

  const pending = docs?.some((d) => d.status === 'queued' || d.status === 'processing') ?? false;
  useEffect(() => {
    if (!pending) return;
    const t = setInterval(() => void load(), 4000);
    return () => clearInterval(t);
  }, [pending, load]);

  return { docs, error, refreshing, refresh, reload: load };
}
