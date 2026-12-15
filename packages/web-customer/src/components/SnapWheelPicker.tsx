'use client';

import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode, type UIEvent } from 'react';

type SnapWheelPickerProps<T extends string> = {
  label: string;
  items: T[];
  value: T;
  onPick: (value: T) => void;
  renderItem?: (value: T, selected: boolean) => ReactNode;
};

/** Touch-friendly snap wheel, matching the customer registration date picker. */
export function SnapWheelPicker<T extends string>({
  label,
  items,
  value,
  onPick,
  renderItem,
}: SnapWheelPickerProps<T>) {
  const ITEM_HEIGHT = 36;
  const ref = useRef<HTMLDivElement | null>(null);
  const selectedIndex = Math.max(0, items.indexOf(value));
  const interacting = useRef(false);
  const [activeIndex, setActiveIndex] = useState(selectedIndex);
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearSettleTimer = useCallback(() => {
    if (settleTimer.current) {
      clearTimeout(settleTimer.current);
      settleTimer.current = null;
    }
  }, []);

  const settle = useCallback(() => {
    const element = ref.current;
    if (!element || !items.length) return;
    const index = Math.max(0, Math.min(items.length - 1, Math.round(element.scrollTop / ITEM_HEIGHT)));
    const target = index * ITEM_HEIGHT;
    if (Math.abs(element.scrollTop - target) > 0.75) element.scrollTop = target;
    clearSettleTimer();
    interacting.current = false;
    setActiveIndex(index);
    if (items[index] !== value) onPick(items[index]);
  }, [ITEM_HEIGHT, clearSettleTimer, items, onPick, value]);

  const scheduleSettle = useCallback(() => {
    clearSettleTimer();
    settleTimer.current = setTimeout(settle, 140);
  }, [clearSettleTimer, settle]);

  const setScrollRef = useCallback((element: HTMLDivElement | null) => {
    ref.current = element;
    if (element && !interacting.current) element.scrollTop = selectedIndex * ITEM_HEIGHT;
  }, [ITEM_HEIGHT, selectedIndex]);

  useEffect(() => {
    const element = ref.current;
    if (!element || interacting.current) return;
    setActiveIndex(selectedIndex);
    if (Math.abs(element.scrollTop - selectedIndex * ITEM_HEIGHT) > 0.75) {
      element.scrollTop = selectedIndex * ITEM_HEIGHT;
    }
  }, [ITEM_HEIGHT, selectedIndex, items.length]);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    element.addEventListener('scrollend', settle);
    return () => {
      element.removeEventListener('scrollend', settle);
      clearSettleTimer();
    };
  }, [clearSettleTimer, settle]);

  function selectIndex(index: number) {
    if (!items.length) return;
    const next = Math.max(0, Math.min(items.length - 1, index));
    interacting.current = true;
    setActiveIndex(next);
    ref.current?.scrollTo({ top: next * ITEM_HEIGHT, behavior: 'smooth' });
    if (items[next] !== value) onPick(items[next]);
    scheduleSettle();
  }

  function handleScroll(event: UIEvent<HTMLDivElement>) {
    const index = Math.max(0, Math.min(items.length - 1, Math.round(event.currentTarget.scrollTop / ITEM_HEIGHT)));
    interacting.current = true;
    setActiveIndex(index);
    scheduleSettle();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown' && event.key !== 'Home' && event.key !== 'End') return;
    event.preventDefault();
    const index = event.key === 'Home' ? 0
      : event.key === 'End' ? items.length - 1
        : activeIndex + (event.key === 'ArrowUp' ? -1 : 1);
    selectIndex(index);
  }

  const visibleIndex = interacting.current
    ? Math.max(0, Math.min(items.length - 1, activeIndex))
    : selectedIndex;

  return (
    <div className="relative min-w-0 overflow-hidden rounded-[18px] bg-neutral-100/75 dark:bg-zinc-800/80" style={{ height: ITEM_HEIGHT * 3 }}>
      <div aria-hidden="true"
        className="pointer-events-none absolute inset-x-1 top-1/2 z-0 -translate-y-1/2 rounded-xl bg-white shadow-[0_2px_8px_rgba(15,23,42,0.06)] ring-1 ring-black/[0.035] dark:bg-zinc-700 dark:ring-white/10"
        style={{ height: ITEM_HEIGHT - 2 }} />
      <div
        ref={setScrollRef}
        onScroll={handleScroll}
        onKeyDown={handleKeyDown}
        role="listbox"
        aria-label={label}
        aria-activedescendant={items.length ? `wheel-${label.replace(/\W+/g, '-')}-${visibleIndex}` : undefined}
        tabIndex={0}
        className="wl-snap-wheel relative z-10 h-full overflow-y-scroll overscroll-contain rounded-[18px] outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-neutral-900/30 dark:focus-visible:ring-white/30"
        style={{ scrollSnapType: 'y mandatory', touchAction: 'pan-y' }}
      >
        <div aria-hidden="true" style={{ height: ITEM_HEIGHT }} />
        {items.map((item, index) => {
          const selected = index === visibleIndex;
          return (
            <div
              id={`wheel-${label.replace(/\W+/g, '-')}-${index}`}
              key={item}
              role="option"
              aria-selected={index === selectedIndex}
              onClick={() => selectIndex(index)}
              className={`flex cursor-pointer select-none items-center justify-center text-center font-semibold tabular-nums transition-[color,transform] duration-150 ${
                selected ? 'scale-100 text-[16px] text-neutral-900 dark:text-white' : 'scale-[0.96] text-[14px] text-neutral-400 dark:text-zinc-500'
              }`}
              style={{ height: ITEM_HEIGHT, scrollSnapAlign: 'center' }}
            >
              {renderItem ? renderItem(item, selected) : item}
            </div>
          );
        })}
        <div aria-hidden="true" style={{ height: ITEM_HEIGHT }} />
      </div>
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 z-20 h-8 bg-gradient-to-b from-neutral-100/90 to-transparent dark:from-zinc-800/90" />
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 z-20 h-8 bg-gradient-to-t from-neutral-100/90 to-transparent dark:from-zinc-800/90" />
      <style>{`.wl-snap-wheel::-webkit-scrollbar{display:none;width:0;height:0}.wl-snap-wheel{scrollbar-width:none;-ms-overflow-style:none;-webkit-overflow-scrolling:touch}`}</style>
    </div>
  );
}
