import type { PolicyCard } from '../lib/api';
import { api } from '../lib/client';
import { usePolledList } from './usePolledList';

const fetchPolicies = () => api.listPolicies();
const building = (p: PolicyCard) => p.status === 'building';

/** The user's Policy Cards, refreshed on focus and while any is still being read. */
export function usePolicies() {
  const { items, error, reload } = usePolledList(fetchPolicies, building, 'Could not load your policies.');
  return { policies: items, error, reload };
}
