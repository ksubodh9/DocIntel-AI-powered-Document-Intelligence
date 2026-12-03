import type { Case } from '../lib/api';
import { api } from '../lib/client';
import { usePolledList } from './usePolledList';

const fetchCases = () => api.listCases();
const analysing = (c: Case) => c.status === 'analysing';

/** The user's Claim Check cases, refreshed on focus and while any is still being checked. */
export function useCases() {
  const { items, error, reload } = usePolledList(fetchCases, analysing, 'Could not load your cases.');
  return { cases: items, error, reload };
}
