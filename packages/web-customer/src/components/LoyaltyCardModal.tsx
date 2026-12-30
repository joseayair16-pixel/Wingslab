'use client';

import { useEffect, useRef, useState } from 'react';
import { getWingslabApiUrl, readStoredSession, requestJson } from '@sadel/shared';
import { Award, Gift, QrCode, X } from 'lucide-react';
import logo from '../assets/wingslab-wordmark.png';
import { LoyaltyCard } from '../../../shared/src/loyalty-card';
import { LoyaltyQrPanel } from './LoyaltyQrPanel';

type Card = { enabled: boolean; stamps: number; stampGoal: number; rewardDescription: string; stampTerms: string; redemptionEnabled: boolean; availableRewards?: number; eligibleForNextOrder?: boolean; reserved?: boolean; brand?: { name: string; logo: string | null } };
export function LoyaltyCardModal({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [card, setCard] = useState<Card | null>(null);
  const [error, setError] = useState('');
  const [guest, setGuest] = useState(false);
  const [showQr, setShowQr] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  useEffect(() => {
    const session = readStoredSession('sadel.customer');
    if (!session?.token) { setGuest(true); return; }
    let alive = true;
    void requestJson<{ data: Card }>({ apiBase: getWingslabApiUrl(), path: '/customer/lealtad', token: session.token }).then(result => {
      if (alive) { setCard(result.data); setError(''); }
    }).catch(() => { if (alive) setError('No pudimos actualizar tu tarjeta. Cierra y vuelve a intentarlo.'); });
    return () => { alive = false; };
  }, [revision]);
  const goal = card ? Math.min(30, Math.max(2, card.stampGoal)) : 0;
  return <dialog ref={dialog} className="wl-loyalty-dialog wl-premium-dialog" aria-labelledby="loyalty-title" onClose={onClose} onClick={event => { if (event.target === event.currentTarget) dialog.current?.close(); }}>
    <div className="wl-dialog-top"><div><span className="wl-kicker">Siempre es un gusto verte</span><h2 id="loyalty-title">Tu tarjeta WingsLab</h2></div><button type="button" aria-label="Cerrar tarjeta" onClick={() => dialog.current?.close()}><X /></button></div>
    {guest ? <div className="wl-premium-empty"><Award /><h3>Tu próxima visita cuenta</h3><p>Inicia sesión para consultar tu tarjeta y el estado del programa.</p><a href="/cuenta#perfil" className="wl-primary-action">Ir a mi perfil</a></div> : !card ? <p role={error ? 'alert' : 'status'}>{error || 'Consultando tu tarjeta…'}</p> : showQr ? (
      <LoyaltyQrPanel onClose={() => setShowQr(false)} onRefresh={() => setRevision(value => value + 1)} brand={card.brand} fallbackLogoUrl={logo.src} />
    ) : !card.enabled && !card.redemptionEnabled ? <div className="wl-premium-empty"><Award /><h3>Programa no disponible</h3><p>El restaurante aún no ha activado su tarjeta de fidelidad.</p></div> : <>
      {error && <p role="status">{error}</p>}
      {!card.enabled && <p role="status">Programa en pausa. Tus sellos y premios se conservan.</p>}
      {card.enabled && <button type="button" className="wl-loyalty-qr-trigger" onClick={() => setShowQr(true)}><QrCode aria-hidden="true"/><span><strong>Mostrar QR en caja</strong><small>Recibe un sello por tu compra en el local</small></span></button>}
      <LoyaltyCard logoUrl={card.brand?.logo || logo.src} fallbackLogoUrl={logo.src} name={card.brand?.name} logoOnDark={!card.brand?.logo} goal={goal} stamps={card.stamps} reward={card.rewardDescription} terms={card.stampTerms} />
      <div className="wl-reward-summary"><Gift aria-hidden="true" /><div><span className="wl-kicker">Tu recompensa</span><h3>{card.rewardDescription || 'Consulta la recompensa con el restaurante'}</h3><p>{card.stamps >= goal ? '¡Tarjeta completada! Tu recompensa está guardada.' : `Completa ${goal} compras para alcanzar la meta.`}</p></div></div>
      <div className="wl-card-explanation" aria-labelledby="loyalty-modal-how-title">
        <h3 id="loyalty-modal-how-title">Cómo funciona</h3>
        <ol className="wl-card-explanation-steps">
          <li><strong>Sellos:</strong> ganas 1 por cada pedido completado. Los cancelados no cuentan.</li>
          <li><strong>Recompensa:</strong> al completar la tarjeta puedes usarla en el carrito o guardarla.</li>
          <li><strong>Canje:</strong> una recompensa por pedido. Las demás quedan guardadas y no se combina con promociones.</li>
        </ol>
        {!!card.availableRewards && (
          <p className="wl-card-explanation-note is-highlight">
            <strong>Tienes {card.availableRewards === 1 ? '1 recompensa disponible' : `${card.availableRewards} recompensas disponibles`}.</strong>{' '}
            Puedes usar una ahora y guardar las demás.
          </p>
        )}
        {card.reserved && (
          <p className="wl-card-explanation-note">
            <strong>Recompensa en uso.</strong> Está reservada en un pedido en curso; si se cancela, volverá a estar disponible.
          </p>
        )}
        {card.eligibleForNextOrder && (
          <p className="wl-card-explanation-note is-highlight">
            <strong>Tu próxima compra puede llevar premio.</strong> No se combina con promociones.
          </p>
        )}
        {!card.redemptionEnabled && (
          <p className="wl-card-explanation-note">
            El canje aún no está disponible. Tus sellos y recompensas se conservan.
          </p>
        )}
      </div>
    </>}
  </dialog>;
}
