'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, CreditCard, LoaderCircle, Plus, RefreshCw, Trash2 } from 'lucide-react';
import type { SavedCard } from '../lib/savedCards';

type Props = {
  apiBase: string;
  token: string;
  selectedId: string | null;
  onSelect: (card: SavedCard | null) => void;
  onLoadingChange: (loading: boolean) => void;
  onAvailabilityChange: (available: boolean) => void;
};

function RemoveCardDialog({ card, removing, error, onCancel, onConfirm }: {
  card: SavedCard;
  removing: boolean;
  error: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => { if (dialog?.open) dialog.close(); };
  }, []);

  return (
    <dialog ref={dialogRef} aria-labelledby="remove-card-title" aria-describedby="remove-card-description"
      onCancel={event => { event.preventDefault(); if (!removing) onCancel(); }}
      className="w-[calc(100%-2rem)] max-w-sm rounded-2xl border border-neutral-200 bg-white p-6 text-neutral-900 shadow-xl backdrop:bg-black/50 dark:border-white/10 dark:bg-zinc-900 dark:text-white">
      <h2 id="remove-card-title" className="text-lg font-bold">¿Quitar tarjeta?</h2>
      <p id="remove-card-description" className="mt-2 text-sm text-neutral-600 dark:text-zinc-300">
        Se quitará {card.paymentMethod.name} terminada en {card.lastFourDigits} de tus tarjetas guardadas.
      </p>
      {error && <p role="alert" className="mt-3 text-sm text-rose-600 dark:text-rose-300">{error}</p>}
      <div className="mt-6 flex justify-end gap-2">
        <button type="button" autoFocus disabled={removing} onClick={onCancel}
          className="min-h-11 rounded-xl border border-neutral-300 px-4 text-sm font-semibold disabled:opacity-50 dark:border-zinc-600">Cancelar</button>
        <button type="button" disabled={removing} onClick={onConfirm}
          className="min-h-11 rounded-xl bg-rose-600 px-4 text-sm font-bold text-white hover:bg-rose-700 disabled:opacity-50">
          {removing ? 'Quitando…' : 'Sí, quitar'}
        </button>
      </div>
    </dialog>
  );
}

export default function SavedCardSelector({ apiBase, token, selectedId, onSelect, onLoadingChange, onAvailabilityChange }: Props) {
  const [cards, setCards] = useState<SavedCard[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [revision, setRevision] = useState(0);
  const [pendingRemoval, setPendingRemoval] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  const [removeError, setRemoveError] = useState('');
  const selectedIdRef = useRef(selectedId);
  const onSelectRef = useRef(onSelect);
  const onLoadingChangeRef = useRef(onLoadingChange);
  const onAvailabilityChangeRef = useRef(onAvailabilityChange);
  selectedIdRef.current = selectedId;
  onSelectRef.current = onSelect;
  onLoadingChangeRef.current = onLoadingChange;
  onAvailabilityChangeRef.current = onAvailabilityChange;

  async function removeCard(card: SavedCard) {
    setRemoving(true);
    setRemoveError('');
    try {
      const response = await fetch(`${apiBase}/me/payment-methods/cards/${encodeURIComponent(card.id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error('remove_failed');
      setCards(current => current.filter(item => item.id !== card.id));
      if (selectedIdRef.current === card.id) onSelectRef.current(null);
      setPendingRemoval(null);
    } catch {
      setRemoveError('No pudimos quitar la tarjeta. Inténtalo de nuevo.');
    } finally {
      setRemoving(false);
    }
  }

  const load = useCallback(async (signal: AbortSignal) => {
    setLoading(true);
    onLoadingChangeRef.current(true);
    onAvailabilityChangeRef.current(false);
    setError(false);
    try {
      const response = await fetch(`${apiBase}/me/payment-methods/cards`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
        signal,
      });
      const result = await response.json();
      if (!response.ok || !result.success || !Array.isArray(result.data)) throw new Error('unavailable');
      const safeCards = result.data as SavedCard[];
      setCards(safeCards);
      onAvailabilityChangeRef.current(true);
      if (selectedIdRef.current && !safeCards.some(card => card.id === selectedIdRef.current)) onSelectRef.current(null);
    } catch {
      if (!signal.aborted) {
        setError(true);
        onSelectRef.current(null);
      }
    } finally {
      if (!signal.aborted) {
        setLoading(false);
        onLoadingChangeRef.current(false);
      }
    }
  }, [apiBase, token]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load, revision]);

  useEffect(() => {
    const refresh = () => setRevision(value => value + 1);
    window.addEventListener('wl:refresh-saved-cards', refresh);
    return () => window.removeEventListener('wl:refresh-saved-cards', refresh);
  }, []);

  if (loading) {
    return <div role="status" className="flex items-center gap-2 rounded-xl border border-neutral-200/70 bg-neutral-50 px-3.5 py-3 text-xs text-neutral-500 dark:border-white/10 dark:bg-zinc-800/50 dark:text-zinc-400">
      <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" /> Cargando tus tarjetas…
    </div>;
  }

  if (error) {
    return <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-3.5 text-xs leading-relaxed text-neutral-600 dark:border-white/10 dark:bg-zinc-800/50 dark:text-zinc-300">
      <p role="status">Puedes continuar con una tarjeta nueva. Tus tarjetas guardadas no están disponibles por ahora.</p>
      <button type="button" onClick={() => setRevision(value => value + 1)} className="mt-2 inline-flex min-h-10 items-center gap-2 font-semibold underline underline-offset-2">
        <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> Reintentar tarjetas guardadas
      </button>
    </div>;
  }

  if (!cards.length) return null;

  return (
    <fieldset className="space-y-2.5">
      <legend className="mb-2 text-xs font-semibold text-neutral-700 dark:text-zinc-300">Elige una tarjeta</legend>
      {cards.map(card => {
        const selected = selectedId === card.id;
        return (
          <div key={card.id}>
            <div className="flex items-stretch gap-2">
              <label className={`relative flex min-h-[68px] min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-2xl border p-3.5 transition-colors focus-within:ring-2 focus-within:ring-[var(--accent)]/40 ${
                selected
                  ? 'border-[var(--accent)] bg-[var(--accent)]/[0.06] ring-1 ring-[var(--accent)]/20'
                  : 'border-neutral-200/80 bg-white hover:border-neutral-300 dark:border-white/10 dark:bg-zinc-900 dark:hover:border-white/20'
              }`}>
                <input type="radio" name="saved-payment-card" value={card.id} checked={selected}
                  onChange={() => onSelect(card)} className="sr-only left-0 top-0" aria-label={`${card.paymentMethod.name}, termina en ${card.lastFourDigits}`} />
                <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${selected ? 'bg-[var(--accent)] text-white' : 'bg-neutral-100 text-neutral-600 dark:bg-zinc-800 dark:text-zinc-300'}`}>
                  <CreditCard className="h-5 w-5" strokeWidth={1.7} aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-bold text-neutral-900 dark:text-white">{card.paymentMethod.name} <span className="font-medium text-neutral-500 dark:text-zinc-400">•••• {card.lastFourDigits}</span></span>
                  <span className="mt-0.5 block text-[11px] text-neutral-500 dark:text-zinc-400">
                    {card.expirationMonth && card.expirationYear ? `Vence ${String(card.expirationMonth).padStart(2, '0')}/${String(card.expirationYear).slice(-2)}` : 'Tarjeta guardada en Mercado Pago'}
                  </span>
                </span>
                <span aria-hidden="true" className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border ${selected ? 'border-[var(--accent)] bg-[var(--accent)] text-white' : 'border-neutral-300 dark:border-zinc-600'}`}>
                  {selected && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
                </span>
              </label>
                <button type="button" onClick={() => { setRemoveError(''); setPendingRemoval(card.id); }}
                  aria-label={`Quitar ${card.paymentMethod.name} que termina en ${card.lastFourDigits}`}
                  title="Quitar tarjeta"
                  className="inline-flex h-11 w-11 shrink-0 self-center items-center justify-center rounded-xl border border-rose-500 bg-white text-rose-600 transition-colors hover:border-rose-700 hover:bg-rose-50 hover:text-rose-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 focus-visible:ring-offset-2 dark:border-rose-500 dark:bg-zinc-900 dark:text-rose-400 dark:hover:border-rose-400 dark:hover:bg-rose-950/40 dark:focus-visible:ring-offset-zinc-900">
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
            </div>
            {pendingRemoval === card.id ? (
              <RemoveCardDialog card={card} removing={removing} error={removeError}
                onCancel={() => setPendingRemoval(null)} onConfirm={() => void removeCard(card)} />
            ) : null}
          </div>
        );
      })}
      <button type="button" onClick={() => onSelect(null)} aria-pressed={!selectedId}
        className={`flex min-h-[64px] w-full items-center gap-3 rounded-2xl border px-3.5 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2 dark:focus-visible:ring-offset-neutral-900 ${
          !selectedId ? 'border-[var(--accent)] bg-[var(--accent)]/[0.06] text-neutral-900 dark:text-white' : 'border-neutral-200/80 bg-white text-neutral-700 hover:bg-neutral-50 dark:border-white/10 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-white/5'
        }`}>
        <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${!selectedId ? 'bg-[var(--accent)] text-white' : 'bg-neutral-100 text-neutral-600 dark:bg-zinc-800 dark:text-zinc-300'}`}>
          <Plus className="h-5 w-5" aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-bold">Pagar con otra tarjeta</span>
        </span>
        <span aria-hidden="true" className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border ${!selectedId ? 'border-[var(--accent)] bg-[var(--accent)] text-white' : 'border-neutral-300 dark:border-zinc-600'}`}>
          {!selectedId && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
        </span>
      </button>
    </fieldset>
  );
}
