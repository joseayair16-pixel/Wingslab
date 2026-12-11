'use client';

import { useEffect, useRef, useState } from 'react';

/** Only refresh the dashboard; never intercept a map, form, dialog or nested scroller. */
export function DriverPullToRefresh({ disabled, onRefresh }: { disabled: boolean; onRefresh: () => Promise<void> }) {
  const refresh = useRef(onRefresh);
  refresh.current = onRefresh;
  const busyRef = useRef(false);
  const [distance, setDistance] = useState(0);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (disabled) { setDistance(0); return; }
    let startX = 0, startY = 0, amount = 0, tracking = false;
    const reset = () => { tracking = false; amount = 0; setDistance(0); };
    const top = () => (window.scrollY || document.documentElement.scrollTop || 0) <= 1;
    const start = (event: TouchEvent) => {
      if (busyRef.current || event.touches.length !== 1 || !top() || document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('button, a, [role="button"], input, textarea, select, [contenteditable="true"], iframe, [data-no-pull], .gm-style')) return;
      if (document.activeElement instanceof HTMLElement && document.activeElement.matches('input, textarea, select, [contenteditable="true"]')) return;
      for (let node = target; node && node !== document.body; node = node.parentElement) {
        const style = window.getComputedStyle(node);
        const hasOverflow = node.scrollHeight > node.clientHeight + 1 || node.scrollWidth > node.clientWidth + 1;
        if (hasOverflow && /(auto|scroll|overlay)/.test(`${style.overflowY} ${style.overflowX}`)) return;
      }
      startX = event.touches[0].clientX; startY = event.touches[0].clientY; tracking = true; amount = 0;
    };
    const move = (event: TouchEvent) => {
      if (!tracking || event.touches.length !== 1 || !top()) { if (tracking) reset(); return; }
      const dy = event.touches[0].clientY - startY;
      const dx = Math.abs(event.touches[0].clientX - startX);
      if (dy < 0 || (dx > 12 && dx > dy)) { reset(); return; }
      if (dy < 10) return;
      if (event.cancelable) event.preventDefault();
      amount = Math.min(dy * 0.5, 80); setDistance(amount);
    };
    const end = () => {
      if (!tracking) return;
      tracking = false;
      if (amount < 45) { reset(); return; }
      busyRef.current = true; setFailed(false); setLoading(true);
      void refresh.current().catch(() => { setFailed(true); }).finally(() => { busyRef.current = false; setLoading(false); reset(); });
    };
    const cancel = () => reset();
    window.addEventListener('touchstart', start, { passive: true });
    window.addEventListener('touchmove', move, { passive: false });
    window.addEventListener('touchend', end, { passive: true });
    window.addEventListener('touchcancel', cancel, { passive: true });
    return () => {
      window.removeEventListener('touchstart', start);
      window.removeEventListener('touchmove', move);
      window.removeEventListener('touchend', end);
      window.removeEventListener('touchcancel', cancel);
    };
  }, [disabled]);

  if (!distance && !loading) return failed ? <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 top-2 z-[80] flex justify-center"><span className="rounded-full bg-red-50 px-4 py-2 text-xs font-bold text-red-800 shadow-lg">No se pudo actualizar. Intenta de nuevo.</span></div> : null;
  return <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 top-2 z-[80] flex justify-center transition-transform motion-reduce:transition-none" style={{ transform: `translateY(${Math.max(0, distance - 36)}px)` }}>
    <span className="flex items-center gap-2 rounded-full border border-black/5 bg-white px-4 py-2 text-xs font-bold text-neutral-700 shadow-lg dark:border-white/10 dark:bg-zinc-800 dark:text-white">
      {loading && <svg aria-hidden="true" className="h-4 w-4 animate-spin motion-reduce:animate-none" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity=".25" strokeWidth="3" /><path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" /></svg>}
      {loading ? 'Actualizando entregas…' : distance >= 45 ? 'Suelta para actualizar' : 'Desliza para actualizar'}
    </span>
  </div>;
}
