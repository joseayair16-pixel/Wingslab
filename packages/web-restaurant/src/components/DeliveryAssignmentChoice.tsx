'use client';

import { Bike, QrCode } from 'lucide-react';
import { useEffect, useId, useRef } from 'react';

export type DeliveryAssignmentChoiceProps = {
  onChooseDriver: () => void;
  onGenerateQr: () => void;
  onClose: () => void;
  qrAvailable?: boolean;
  showQrOption?: boolean;
  qrUnavailableReason?: string | null;
  qrBusy: boolean;
};

/** Mount to open; the parent controls closing and the chosen action. */
export function DeliveryAssignmentChoice({
  onChooseDriver,
  onGenerateQr,
  onClose,
  qrAvailable = false,
  showQrOption = true,
  qrUnavailableReason = null,
  qrBusy,
}: DeliveryAssignmentChoiceProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => { if (element?.open) element.close(); };
  }, []);

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      onCancel={event => { event.preventDefault(); if (!qrBusy) onClose(); }}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-[28px] border border-neutral-200 bg-white p-6 text-neutral-900 shadow-xl backdrop:bg-black/60 dark:border-zinc-700 dark:bg-zinc-900 dark:text-white"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id={titleId} className="text-lg font-bold">Asignar repartidor</h2>
          <p id={descriptionId} className="mt-1 text-sm text-neutral-500 dark:text-zinc-300">Elige cómo asignar el pedido.</p>
        </div>
        <button type="button" onClick={onClose} disabled={qrBusy} aria-label="Cerrar" className="min-h-11 min-w-11 rounded-xl text-2xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-500 disabled:opacity-50">×</button>
      </div>

      <div className="mt-5 grid gap-3">
        <button type="button" onClick={onChooseDriver} disabled={qrBusy} className="flex min-h-14 items-center gap-3 rounded-xl bg-red-600 px-4 py-3 text-left font-bold text-white hover:bg-red-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-400 disabled:cursor-not-allowed disabled:opacity-50">
          <Bike className="h-5 w-5 shrink-0" aria-hidden="true" />
          Elegir repartidor
        </button>
        {showQrOption ? (
          <button type="button" onClick={onGenerateQr} disabled={!qrAvailable || qrBusy} className="flex min-h-14 items-center gap-3 rounded-xl border border-neutral-200 bg-neutral-50 px-4 py-3 text-left font-bold text-neutral-900 hover:bg-neutral-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600 disabled:cursor-not-allowed disabled:opacity-50 dark:border-zinc-600 dark:bg-zinc-800 dark:text-white dark:hover:bg-zinc-700">
            <QrCode className="h-5 w-5 shrink-0" aria-hidden="true" />
            {qrBusy ? 'Generando QR…' : 'Generar código QR'}
          </button>
        ) : (
          <div className="flex items-start gap-3 rounded-xl border border-neutral-200 bg-neutral-50 px-4 py-3 text-sm text-neutral-600 dark:border-zinc-700 dark:bg-zinc-800/70 dark:text-neutral-300">
            <QrCode className="mt-0.5 h-5 w-5 shrink-0 text-neutral-400" aria-hidden="true" />
            <div>
              <p className="font-bold text-neutral-800 dark:text-neutral-100">Código QR no disponible todavía</p>
              <p className="mt-0.5 leading-5">{qrUnavailableReason || 'El QR requiere un pedido listo y sin repartidor asignado.'}</p>
            </div>
          </div>
        )}
      </div>
      {showQrOption && (
        <>
          <p className="mt-3 text-sm text-neutral-500 dark:text-zinc-300">El repartidor escanea el QR para recibir la entrega.</p>
          {!qrAvailable && (
            <p role="status" className="mt-1 text-sm text-amber-700 dark:text-amber-300">
              {qrUnavailableReason || 'El QR requiere un pedido listo y sin repartidor asignado.'}
            </p>
          )}
        </>
      )}
    </dialog>
  );
}
