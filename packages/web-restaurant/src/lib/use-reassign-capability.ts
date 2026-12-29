'use client';

import { useRestaurantRequestJson } from './restaurant-authenticated-context';
import { useCallback, useEffect, useRef, useState } from 'react';
import { readReassignCapability, type DeliveryAssignment } from './driver-assignment';

export function useReassignCapability(apiBase: string, token: string, restaurantId: string | undefined, enabled: boolean, refreshAssignments: () => Promise<Record<string, DeliveryAssignment> | null>, refreshOrders: () => Promise<boolean>, kind: 'reassign' | 'release' = 'reassign') {
  const requestJson = useRestaurantRequestJson();
  const scope = `${apiBase}\n${token}\n${restaurantId || ''}`;
  const sequence = useRef(0);
  const recovery = useRef(false);
  const [result, setResult] = useState({ scope: '', enabled: false });
  const [unavailable, setUnavailable] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const invalidate = useCallback(() => { sequence.current++; setResult({ scope, enabled: false }); }, [scope]);
  const load = useCallback(async () => {
    const current = ++sequence.current;
    setResult({ scope, enabled: false });
    const value = await readReassignCapability(() => requestJson<unknown>({ apiBase, token, path: `/wingslab/restaurant/delivery/${kind === 'release' ? 'release' : 'reassignment'}-capability`, retry: { attempts: 0 } }));
    if (current === sequence.current) setResult({ scope, enabled: value });
    return current === sequence.current;
  }, [apiBase, token, scope, kind, requestJson]);
  const refreshAfterConflict = useCallback(async () => {
    recovery.current = true; setRecovering(true); invalidate();
    const current = sequence.current;
    try {
      const [data, updated] = await Promise.all([refreshAssignments(), refreshOrders()]);
      if (!data || !updated || current !== sequence.current) return null;
      if (!await load()) return null;
      recovery.current = false; setRecovering(false);
      return data;
    } catch { return null; }
  }, [invalidate, load, refreshAssignments, refreshOrders]);
  useEffect(() => {
    setUnavailable(false); recovery.current = false; setRecovering(false);
    if (enabled && token) void load();
    const onVisible = () => { if (document.visibilityState === 'visible' && enabled && token && !recovery.current) void load(); };
    document.addEventListener('visibilitychange', onVisible);
    const sequenceRef = sequence;
    return () => { sequenceRef.current++; document.removeEventListener('visibilitychange', onVisible); };
  }, [load, enabled, token]);
  return { enabled: enabled && result.scope === scope && result.enabled && !unavailable && !recovering, unavailable, recovering, refreshAfterConflict, markUnavailable: () => { invalidate(); setUnavailable(true); } };
}
