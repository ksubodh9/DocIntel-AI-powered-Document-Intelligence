import { useMemo } from 'react';

import type { GrievanceSummary } from '../lib/api';
import { api } from '../lib/client';
import { grievanceAlerts, policyAlerts, type DateAlert } from '../lib/dateAlerts';
import { localIso } from '../lib/grievance';
import { usePolicies } from './usePolicies';
import { usePolledList } from './usePolledList';

const fetchGrievances = () => api.listGrievances();
const never = (_: GrievanceSummary) => false;

/** Renewal, waiting-period and grievance-deadline alerts, refreshed on focus. */
export function useDateAlerts(): { alerts: DateAlert[]; reload: () => Promise<void> } {
  const { policies, reload: reloadPolicies } = usePolicies();
  const { items: grievances, reload: reloadGrievances } = usePolledList(fetchGrievances, never, 'Could not load your letters.');
  const today = localIso();
  const alerts = useMemo(
    () => [...policyAlerts(policies, today), ...grievanceAlerts(grievances, today)],
    [policies, grievances, today],
  );
  const reload = async () => {
    await Promise.all([reloadPolicies(), reloadGrievances()]);
  };
  return { alerts, reload };
}
