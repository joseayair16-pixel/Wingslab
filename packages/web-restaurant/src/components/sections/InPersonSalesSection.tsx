'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Award, Check, CircleAlert, CircleCheck, Gift, History, QrCode, ScanLine, X } from 'lucide-react';
import { ApiRequestError, getRequestErrorMessage } from '@sadel/shared';
import { useRestaurantRequestJson } from '../../lib/restaurant-authenticated-context';
import styles from './SectionSurfaces.module.css';

type Preview = {
  customerName: string;
  stamps: number;
  goal: number;
  completesCard: boolean;
  previewKey: string;
  rewardDescription: string;
  rewardKind: 'AMOUNT' | 'PERCENT' | 'PRODUCT';
  rewardValue: number | null;
  rewardBlockedReason: string | null;
};
type Receipt = { stamps: number; goal: number; completed: boolean; rewardDelivered: boolean; rewardDescription: string };
type Confirmation = {
  kind: 'stamp' | 'completed' | 'delivered';
  title: string;
  description: string;
  stamps?: number;
  goal?: number;
  rewardDescription?: string;
};
type Visit = {
  id: string; amountCents: number; totalCents: number | null; paymentMethod: string | null;
  items: Array<{ quantity: number; name: string }>; rewardAppliedCents: number; rewardDescription: string | null;
  customerName: string; voidedAt: string | null; createdAt: string;
};
type Detector = new (options: { formats: string[] }) => { detect: (video: HTMLVideoElement) => Promise<Array<{ rawValue?: string }>> };

const localMoney = new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' });
const visitDate = new Intl.DateTimeFormat('es-MX', { dateStyle: 'medium', timeStyle: 'short' });
const expiryCodes = ['LOYALTY_CODE_INVALID', 'VISIT_ALREADY_VOIDED', 'LOYALTY_PREVIEW_CHANGED', 'LOYALTY_PROGRAM_OFF'];
const isSale = (visit: Visit) => !!visit.paymentMethod || visit.totalCents !== null || visit.amountCents > 0;

export function InPersonSalesSection({ apiBase, token }: { apiBase: string; token: string }) {
  const requestJson = useRestaurantRequestJson();
  const [code, setCode] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [retryChoice, setRetryChoice] = useState<boolean | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [visits, setVisits] = useState<Visit[]>([]);
  const [historyError, setHistoryError] = useState(false);
  const [revision, setRevision] = useState(0);
  const [showScanner, setShowScanner] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const flight = useRef(false);
  const confirmRef = useRef<HTMLButtonElement>(null);

  const call = useCallback(<T,>(path: string, options?: RequestInit) => requestJson<{ data: T }>({
    apiBase, token, path, options, retry: { attempts: 0 }, fallbackMessage: 'No se pudo completar la operación.',
  }), [apiBase, token, requestJson]);

  useEffect(() => {
    let active = true;
    void call<Visit[]>('/restaurant-panel/lealtad/visitas?limit=20')
      .then(({ data }) => { if (active) { setVisits(data); setHistoryError(false); } })
      .catch(() => { if (active) setHistoryError(true); });
    return () => { active = false; };
  }, [call, revision]);

  const verify = useCallback(async (rawCode: string) => {
    if (flight.current) return;
    const scanned = rawCode.trim();
    if (!/^[\w-]{6,32}$/.test(scanned)) {
      setError('No es un código de fidelidad válido. Pide al cliente su código de WingsLab.');
      return;
    }
    flight.current = true;
    setShowScanner(false);
    setCode(scanned);
    setPreview(null);
    setRetryChoice(null);
    setBusy(true);
    setError('');
    setNotice('');
    setConfirmation(null);
    try {
      const { data } = await call<Preview>('/restaurant-panel/lealtad/verificar', {
        method: 'POST', body: JSON.stringify({ code: scanned }),
      });
      setPreview(data);
    } catch (reason) {
      setError(getRequestErrorMessage(reason, 'No se pudo verificar el código.'));
    } finally {
      flight.current = false;
      setBusy(false);
    }
  }, [call]);

  useEffect(() => {
    if (preview) confirmRef.current?.focus();
  }, [preview]);

  useEffect(() => {
    if (!confirmation) return;
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') setConfirmation(null); };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [confirmation]);

  async function confirm(deliverReward: boolean) {
    if (!preview || flight.current || (retryChoice !== null && retryChoice !== deliverReward)) return;
    flight.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const { data } = await call<Receipt>('/restaurant-panel/lealtad/sellos', {
        method: 'POST', body: JSON.stringify({ code, previewKey: preview.previewKey, deliverReward }),
      });
      setConfirmation(data.rewardDelivered
        ? { kind: 'delivered', title: 'Recompensa entregada', description: 'La tarjeta se completó y entregaste el premio.', rewardDescription: data.rewardDescription, stamps: data.stamps, goal: data.goal }
        : data.completed
          ? { kind: 'completed', title: 'Tarjeta completada', description: 'El premio quedó disponible para entregarlo después.', rewardDescription: data.rewardDescription, stamps: data.stamps, goal: data.goal }
          : { kind: 'stamp', title: 'Sello agregado', description: 'El cliente ya puede verlo en su tarjeta.', stamps: data.stamps, goal: data.goal });
      setPreview(null);
      setCode('');
      setRetryChoice(null);
      setRevision(value => value + 1);
    } catch (reason) {
      setError(getRequestErrorMessage(reason, 'No se pudo confirmar el sello.'));
      if (reason instanceof ApiRequestError && expiryCodes.includes(reason.code ?? '')) {
        setPreview(null);
        setRetryChoice(null);
      } else if (reason instanceof ApiRequestError && ['LOYALTY_GIFT_UNAVAILABLE', 'LOYALTY_REWARD_UNAVAILABLE'].includes(reason.code ?? '')) {
        setRetryChoice(null);
        setPreview({ ...preview, rewardBlockedReason: reason.message });
      } else if (retryChoice !== null || !(reason instanceof ApiRequestError) || reason.status == null || reason.status >= 500 || reason.kind === 'network' || reason.kind === 'timeout') {
        // If the response was lost, replay exactly the same decision for this QR.
        setRetryChoice(deliverReward);
        setRevision(value => value + 1);
      }
    } finally {
      flight.current = false;
      setBusy(false);
    }
  }

  async function voidVisit(visit: Visit) {
    if (flight.current || retryChoice !== null) return;
    const sale = isSale(visit);
    if (!window.confirm(sale
      ? '¿Anular esta venta? Se revertirán el sello, la recompensa y las existencias afectadas. El reembolso se gestiona por separado.'
      : '¿Anular este sello? También se revertirá la recompensa registrada, si corresponde.')) return;
    flight.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await call(`/restaurant-panel/lealtad/visitas/${encodeURIComponent(visit.id)}/anular`, { method: 'POST', body: '{}' });
      setNotice(sale ? 'Venta anulada.' : 'Sello anulado.');
      setRevision(value => value + 1);
    } catch (reason) {
      setError(getRequestErrorMessage(reason, 'No se pudo anular el registro.'));
    } finally {
      flight.current = false;
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!showScanner) return;
    const BarcodeDetector = (window as Window & { BarcodeDetector?: Detector }).BarcodeDetector;
    if (!BarcodeDetector || !navigator.mediaDevices?.getUserMedia) {
      setError('La cámara para escanear no está disponible en este navegador. Usa el código manual.');
      setShowScanner(false);
      return;
    }
    let active = true;
    let stream: MediaStream | undefined;
    let frame = 0;
    const video = videoRef.current;
    if (!video) return;
    void (async () => {
      try {
        const detector = new BarcodeDetector({ formats: ['qr_code'] });
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        if (!active) { stream.getTracks().forEach(track => track.stop()); return; }
        video.srcObject = stream;
        await video.play();
        let lastScan = 0;
        const scan = async (now: number) => {
          if (!active) return;
          if (now - lastScan >= 150 && video.readyState >= 2) {
            lastScan = now;
            const codes = await detector.detect(video).catch(() => []);
            if (!active) return;
            if (codes[0]?.rawValue) {
              setShowScanner(false);
              void verify(codes[0].rawValue);
              return;
            }
          }
          frame = requestAnimationFrame(scan);
        };
        if (active) frame = requestAnimationFrame(scan);
      } catch {
        if (active) {
          setError('No pudimos abrir la cámara. Usa el código manual.');
          setShowScanner(false);
        }
      }
    })();
    return () => {
      active = false;
      cancelAnimationFrame(frame);
      stream?.getTracks().forEach(track => track.stop());
      video.srcObject = null;
    };
  }, [showScanner, verify]);

  return <section className={`wl-campaigns wl-inperson ${styles.inPerson}`} aria-labelledby="inperson-title">
    <header className="wl-orders-heading">
      <div className="wl-orders-heading-copy">
        <span className="wl-orders-heading-icon" aria-hidden="true"><Award /></span>
        <div><h1 id="inperson-title">Ventas en el local</h1><p>Registra sellos y consulta la actividad reciente.</p></div>
      </div>
    </header>
    {error && <div role="alert" className="wl-inperson-feedback is-error"><CircleAlert aria-hidden="true" /><span>{error}</span></div>}
    {notice && <div role="status" className="wl-inperson-feedback is-success"><CircleCheck aria-hidden="true" /><span>{notice}</span></div>}

    <div className="wl-inperson-grid">
      <div className="wl-inperson-main">
        <div className="wl-inperson-card-head">
          <span className="wl-inperson-card-icon" aria-hidden="true"><ScanLine /></span>
          <div><h2>Sellos en el local</h2><p>Escanea el QR del cliente o escribe su código.</p></div>
        </div>
        <form className="wl-inperson-code" onSubmit={event => { event.preventDefault(); void verify(code); }}>
          <label className="wl-inperson-field">
            <span>Código de fidelidad</span>
            <span className="wl-inperson-field-input">
              <QrCode aria-hidden="true" />
              <input value={code} disabled={busy || retryChoice !== null} autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={32}
                onChange={event => { setPreview(null); setCode(event.target.value); setError(''); }}
                placeholder="Ingresar código manual" aria-label="Código de fidelidad" />
            </span>
          </label>
          <div className="wl-inperson-actions">
            <button type="submit" className="wl-inperson-verify" disabled={busy || !code.trim() || retryChoice !== null}><Check aria-hidden="true" />Verificar código</button>
            <button type="button" className={`wl-inperson-scan ${showScanner ? 'is-active' : ''}`} disabled={busy || retryChoice !== null} onClick={() => {
              setError('');
              if (!showScanner) { setPreview(null); setCode(''); setNotice(''); setConfirmation(null); }
              setShowScanner(!showScanner);
            }}>
              <ScanLine aria-hidden="true" />{showScanner ? 'Cerrar cámara' : 'Escanear QR'}
            </button>
          </div>
        </form>
        {showScanner && <video ref={videoRef} className="wl-inperson-scanner" playsInline muted aria-label="Cámara para escanear el código" />}
        {preview && <div className="wl-inperson-preview">
          <div className="wl-inperson-person">
            <span className="wl-customers-avatar" aria-hidden="true">{preview.customerName.slice(0, 1).toUpperCase()}</span>
            <div><h3>{preview.customerName}</h3><p>{preview.stamps} de {preview.goal} sellos</p></div>
          </div>
          <progress className="wl-inperson-progress" value={preview.stamps} max={preview.goal} aria-label="Progreso de la tarjeta" />
          <div className="wl-inperson-reward" data-final={preview.completesCard}>
            <Gift size={18} aria-hidden="true" />
            <div>
              <small>{preview.completesCard ? 'Último sello · compra con recompensa' : 'Recompensa de esta tarjeta'}</small>
              <strong>{preview.rewardDescription}</strong>
              {preview.completesCard && preview.rewardKind !== 'PRODUCT' && preview.rewardValue != null && (
                <small>Aplica {preview.rewardKind === 'PERCENT' ? `${preview.rewardValue}%` : localMoney.format(preview.rewardValue / 100)} de descuento en caja antes de confirmar la entrega.</small>
              )}
              {preview.rewardBlockedReason && <small>{preview.rewardBlockedReason}</small>}
            </div>
          </div>
          <div className="wl-inperson-confirm">
            {retryChoice !== null ? (
              <>
                <button ref={confirmRef} type="button" className="wl-inperson-confirm-primary" disabled={busy} onClick={() => void confirm(retryChoice)}>Reintentar confirmación</button>
                <button type="button" className="wl-inperson-confirm-secondary" disabled={busy} onClick={() => {
                  setPreview(null); setCode(''); setRetryChoice(null); setError('');
                  setNotice('Revisa la actividad reciente antes de usar otro QR para esta compra.');
                  setRevision(value => value + 1);
                }}>Salir y revisar actividad</button>
              </>
            ) : preview.completesCard && !preview.rewardBlockedReason ? <>
              <button ref={confirmRef} type="button" className="wl-inperson-confirm-primary" disabled={busy} onClick={() => void confirm(true)}>
                <Gift aria-hidden="true" />{busy ? 'Registrando…' : 'Confirmar entrega y sellar'}
              </button>
              <button type="button" className="wl-inperson-confirm-secondary" disabled={busy} onClick={() => void confirm(false)}>Solo agregar sello</button>
            </> : (
              <button ref={confirmRef} type="button" className="wl-inperson-confirm-primary" disabled={busy} onClick={() => void confirm(false)}>
                <Check aria-hidden="true" />{busy ? 'Registrando…' : 'Agregar sello'}
              </button>
            )}
          </div>
        </div>}
      </div>

      <aside className="wl-inperson-guide">
        <div className="wl-inperson-card-head">
          <span className="wl-inperson-card-icon" aria-hidden="true"><Award /></span>
          <div><h2>Un QR, un sello</h2><p>Así funciona en el mostrador.</p></div>
        </div>
        <ol className="wl-inperson-steps">
          <li><span aria-hidden="true">1</span><p>Escanea el QR o escribe el código del cliente.</p></li>
          <li><span aria-hidden="true">2</span><p>Confirma el sello. Si se completa la tarjeta, entrega la recompensa.</p></li>
        </ol>
      </aside>
    </div>

    <div className="wl-inperson-history">
      <div className="wl-inperson-history-head">
        <span className="wl-inperson-card-icon" aria-hidden="true"><History /></span>
        <h2>Actividad reciente</h2>
        {!historyError && visits.length > 0 && <span className="wl-inperson-history-count">{visits.length}</span>}
      </div>
      {historyError && <p role="status" className="wl-inperson-history-error">No se pudo actualizar el historial. <button type="button" className="underline" onClick={() => setRevision(value => value + 1)}>Reintentar</button></p>}
      {!visits.length && !historyError && <div className="wl-inperson-empty"><History aria-hidden="true" /><strong>Sin actividad todavía</strong><span>Los sellos y ventas registrados aparecerán aquí.</span></div>}
      {!!visits.length && <div className="wl-inperson-list">{visits.map(visit => (
        <article key={visit.id} className={visit.voidedAt ? 'is-voided' : ''}>
          <span className="wl-inperson-history-avatar" aria-hidden="true">{visit.customerName.trim().charAt(0).toLocaleUpperCase('es') || 'C'}</span>
          <div className="wl-inperson-history-copy">
            <strong>{visit.customerName}</strong>
            <small>{visitDate.format(new Date(visit.createdAt))}</small>
            <p>{isSale(visit) ? `${visit.items.map(item => `${item.quantity}× ${item.name}`).join(', ') || 'Venta'} · ${localMoney.format((visit.totalCents ?? visit.amountCents - visit.rewardAppliedCents) / 100)}` : 'Sello en tienda'}</p>
          </div>
          <div className="wl-inperson-history-side">
            <span className={`wl-inperson-history-status ${visit.voidedAt ? 'is-voided' : isSale(visit) ? 'is-sale' : 'is-stamp'}`}>{visit.voidedAt ? 'Anulado' : visit.rewardDescription || (isSale(visit) ? 'Venta con sello' : 'Sello registrado')}</span>
            {!visit.voidedAt && <button type="button" className="wl-inperson-void" disabled={busy || retryChoice !== null} onClick={() => void voidVisit(visit)}><X aria-hidden="true" />Anular</button>}
          </div>
        </article>
      ))}</div>}
    </div>

    {confirmation && <div className="wl-inperson-success-overlay" onClick={() => setConfirmation(null)}>
      <section role="dialog" aria-modal="true" aria-labelledby="wl-inperson-success-title" className="wl-inperson-success-card" onClick={event => event.stopPropagation()}>
        <button type="button" autoFocus className="wl-inperson-success-close" aria-label="Cerrar confirmación" onClick={() => setConfirmation(null)}><X aria-hidden="true" /></button>
        <span className={`wl-inperson-success-icon is-${confirmation.kind}`}>{confirmation.kind === 'stamp' ? <Check aria-hidden="true" /> : <Gift aria-hidden="true" />}</span>
        <span className="wl-kicker">Fidelidad · compra en el local</span>
        <h2 id="wl-inperson-success-title">{confirmation.title}</h2>
        <p>{confirmation.description}</p>
        {!!confirmation.goal && <div className="wl-inperson-success-progress">
          <div className="wl-inperson-success-progress-top"><strong>Sellos de tu cliente</strong><span>{confirmation.stamps} / {confirmation.goal}</span></div>
          <div className="wl-inperson-success-track" role="progressbar" aria-label="Sellos de la tarjeta" aria-valuemin={0} aria-valuemax={confirmation.goal} aria-valuenow={confirmation.stamps}><span style={{ width: `${Math.min(100, (confirmation.stamps! / confirmation.goal) * 100)}%` }} /></div>
        </div>}
        {confirmation.rewardDescription && <p className="wl-inperson-success-reward"><Gift aria-hidden="true" />{confirmation.rewardDescription}</p>}
        <button type="button" className="wl-campaign-button is-primary" onClick={() => setConfirmation(null)}>Entendido</button>
      </section>
    </div>}
  </section>;
}
