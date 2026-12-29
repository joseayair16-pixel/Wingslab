'use client';

import { useRestaurantRequestJson } from './restaurant-authenticated-context';
import { useCallback, useEffect, useRef, useState } from 'react';
import { parseAssignments, type AssignmentState, type DeliveryAssignment } from './driver-assignment';

export function useOrderAssignments(apiBase: string, token: string, enabled: boolean) {
  const requestJson = useRestaurantRequestJson();
  const scope = `${apiBase}\n${token}`;
  const [result, setResult] = useState<{ scope: string; value: AssignmentState }>({ scope: '', value: { state: 'loading' } });
  const [lastReady, setLastReady] = useState<{ scope: string; assignments: Record<string, DeliveryAssignment> } | null>(null);
  const sequence = useRef(0);
  const refresh = useCallback(async (): Promise<Record<string, DeliveryAssignment> | null> => {
    if (!enabled || !token) return null;
    const current = ++sequence.current;
    setResult({ scope, value: { state: 'loading' } });
    try {
      const response = await requestJson<unknown>({ apiBase, token, path: '/wingslab/restaurant/delivery/assignments', retry: { attempts: 0 } });
      const assignments = parseAssignments(response);
      if (current !== sequence.current) return null;
      setLastReady({ scope, assignments });
      setResult({ scope, value: { state: 'ready', assignments } });
      return assignments;
    } catch {
      if (current === sequence.current) setResult({ scope, value: { state: 'error' } });
      return null;
    }
  }, [apiBase, token, enabled, scope, requestJson]);
  useEffect(() => {
    if (!enabled || !token) return;
    const sequenceRef = sequence;
    const onVisible = () => { if (document.visibilityState === 'visible') void refresh(); };
    void refresh();
    const timer = window.setInterval(onVisible, 30000);
    document.addEventListener('visibilitychange', onVisible);
    return () => { sequenceRef.current++; window.clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); };
  }, [enabled, token, refresh]);
  const state: AssignmentState = enabled && result.scope === scope ? result.value : { state: 'loading' };
  const previousAssignments = enabled && lastReady?.scope === scope ? lastReady.assignments : null;
  return { state, refresh, previousAssignments };
}
