'use client';

import { useEffect, useRef } from 'react';
import { LogOut, X } from 'lucide-react';

const AUTO_CLOSE_MS = 2200;
const SESSION_CLOSED_NOTICE_KEY = 'wingslab.customer.sessionClosedNotice';

export function markSessionClosedNotice() {
  try { window.sessionStorage.setItem(SESSION_CLOSED_NOTICE_KEY, '1'); } catch {}
}

export function consumeSessionClosedNotice(): boolean {
  try {
    const pending = window.sessionStorage.getItem(SESSION_CLOSED_NOTICE_KEY) === '1';
    if (pending) window.sessionStorage.removeItem(SESSION_CLOSED_NOTICE_KEY);
    return pending;
  } catch {
    return false;
  }
}

export function SessionClosedModal({ open, onClose, onLogin }: { open: boolean; onClose: () => void; onLogin: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => onCloseRef.current(), AUTO_CLOSE_MS);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    closeRef.current?.focus();
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  if (!open) return null;

  return (
    <div
      className="wl-session-feedback"
      role="dialog"
      aria-modal="true"
      aria-labelledby="wl-session-closed-title"
      onClick={event => { if (event.target === event.currentTarget) onClose(); }}
    >
      <section className="wl-session-feedback-card">
        <button type="button" className="wl-session-feedback-close" aria-label="Cerrar aviso" onClick={onClose}><X aria-hidden="true" /></button>
        <span className="wl-session-feedback-icon" aria-hidden="true"><LogOut /></span>
        <p className="wl-session-feedback-kicker">WingsLab</p>
        <h2 id="wl-session-closed-title">Sesión cerrada</h2>
        <p>Cerraste sesión correctamente. ¡Vuelve pronto!</p>
        <button
          ref={closeRef}
          type="button"
          className="wl-primary-action"
          onClick={() => { onClose(); onLogin(); }}
        >
          Iniciar sesión
        </button>
        <span className="wl-session-feedback-progress" aria-hidden="true"><i /></span>
      </section>
    </div>
  );
}
