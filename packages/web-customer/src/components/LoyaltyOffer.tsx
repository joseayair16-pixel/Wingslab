'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { ArrowRight, Gift, Info, Tag, X } from 'lucide-react';
import styles from './LoyaltyOffer.module.css';

export type LoyaltyOfferReward = {
  type: 'gift' | 'discount';
  description: string;
  image?: string | null;
};

export type LoyaltyOfferStatus = 'earned' | 'completing';

type OfferDetails = {
  reward: LoyaltyOfferReward;
  status: LoyaltyOfferStatus;
  disabled?: boolean;
};

export type LoyaltyOfferModalProps = OfferDetails & {
  open: boolean;
  onApply: () => void;
  onClose: () => void;
};

export type LoyaltyOfferLineProps = OfferDetails & {
  applied: boolean;
  onApply: () => void;
  onRemove: () => void;
  customization?: {
    lines: string[];
    canEdit?: boolean;
    onEdit?: () => void;
  };
};

function statusCopy(status: LoyaltyOfferStatus): string {
  return status === 'earned'
    ? 'Ya ganaste esta recompensa. Puedes aplicarla ahora o guardarla para después.'
    : 'Este pedido completa tu tarjeta. Puedes aplicar tu recompensa ahora o guardarla para después.';
}

function lineStatusCopy(status: LoyaltyOfferStatus, applied: boolean): string {
  if (applied) return 'En este pedido';
  return status === 'earned' ? 'Disponible' : 'Disponible en esta compra';
}

function RewardIcon({ type }: { type: LoyaltyOfferReward['type'] }) {
  return type === 'gift' ? <Gift aria-hidden="true" /> : <Tag aria-hidden="true" />;
}

export function LoyaltyOfferModal({ open, reward, status, disabled = false, onApply, onClose }: LoyaltyOfferModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => { setImageFailed(false); }, [reward.image]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      className={styles.dialog}
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      onCancel={event => { event.preventDefault(); onClose(); }}
    >
      <div className={styles.modalContent}>
        <button type="button" className={styles.close} aria-label="Cerrar" onClick={onClose}><X aria-hidden="true" /></button>
        <span className={styles.heroIcon}><RewardIcon type={reward.type} /></span>
        <p className={styles.eyebrow}>Tu recompensa</p>
        <h2 id={titleId}>{status === 'earned' ? (reward.type === 'gift' ? 'Tienes un regalo' : 'Tienes un descuento') : 'Este pedido tiene premio'}</h2>
        <p id={descriptionId}>{statusCopy(status)}</p>
        <div className={styles.reward}>
          <span className={styles.rewardIcon}><RewardIcon type={reward.type} /></span>
          <div className={styles.rewardCopy}><strong>{reward.type === 'gift' ? reward.description.replace(/\s*·\s*Gratis$/i, '') : reward.description}</strong>{reward.type === 'gift' && <span>Gratis</span>}</div>
          {reward.type === 'gift' && reward.image && !imageFailed && <img className={styles.rewardImage} src={reward.image} alt="" onError={() => setImageFailed(true)} />}
        </div>
        <p className={styles.notice}><Info aria-hidden="true" /><span>Se reserva al confirmar el pedido y vuelve a estar disponible si se cancela o rechaza. No se combina con promociones.</span></p>
        <div className={styles.actions}>
          <button type="button" className={styles.primary} disabled={disabled} onClick={onApply}><Gift aria-hidden="true" /> Aplicar recompensa <ArrowRight aria-hidden="true" /></button>
          <button type="button" className={styles.secondary} onClick={onClose}>Guardar para después</button>
        </div>
      </div>
    </dialog>
  );
}

export function LoyaltyOfferLine({ reward, status, applied, disabled = false, onApply, onRemove, customization }: LoyaltyOfferLineProps) {
  const [imageFailed, setImageFailed] = useState(false);
  useEffect(() => { setImageFailed(false); }, [reward.image]);
  const customizationLines = customization?.lines ?? [];
  const hasCustomization = customizationLines.length > 0 || Boolean(customization?.canEdit && customization.onEdit);
  return (
    <div className={`${styles.line} ${applied ? styles.lineApplied : ''}`}>
      {reward.type === 'gift' && reward.image && !imageFailed
        ? <img className={styles.lineImage} src={reward.image} alt="" onError={() => setImageFailed(true)} />
        : <span className={styles.lineImageFallback}><RewardIcon type={reward.type} /></span>}
      <div className={styles.lineBody}>
        <div className={styles.lineTop}>
          <div className={styles.lineText}>
            <div className={styles.lineTitle}>
              <strong>{reward.type === 'gift' ? reward.description.replace(/\s*·\s*Gratis$/i, '') : reward.description}</strong>
              {reward.type === 'gift' && <span className={styles.linePrice}>Gratis</span>}
            </div>
            <span className={styles.lineLabel}><Gift aria-hidden="true" /> {reward.type === 'gift' ? 'Regalo de fidelidad' : 'Recompensa de fidelidad'}</span>
          </div>
          <button
            type="button"
            className={`${styles.lineAction} ${applied ? styles.lineActionRemove : styles.lineActionAdd}`}
            disabled={disabled}
            onClick={applied ? onRemove : onApply}
          >
            {applied ? 'Quitar' : 'Agregar'}
          </button>
        </div>
        <div className={styles.lineBottom}>
          <span>{lineStatusCopy(status, applied)}</span>
          {hasCustomization && (
            <div className={styles.lineCustomization}>
              {customizationLines.length > 0 && (
                <p className={styles.lineCustomizationText}>{customizationLines.join(' · ')}</p>
              )}
              {customization?.canEdit && customization.onEdit && (
                <button type="button" className={styles.lineEdit} disabled={disabled} onClick={customization.onEdit}>
                  Editar
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
