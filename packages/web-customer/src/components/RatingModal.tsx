'use client';

import { memo, useState } from 'react';
import { Loader2, Star } from 'lucide-react';
import redWordmark from '../assets/wingslab-wordmark-red.png';
import redWordmarkAvif400 from '../assets/wingslab-wordmark-red-400.avif';
import redWordmarkAvif600 from '../assets/wingslab-wordmark-red-600.avif';
import redWordmarkWebp400 from '../assets/wingslab-wordmark-red-400.webp';
import redWordmarkWebp600 from '../assets/wingslab-wordmark-red-600.webp';

type RatingModalProps = {
  open: boolean;
  isPickup: boolean;
  restaurantRating: number;
  onRestaurantRatingChange: (value: number) => void;
  comment: string;
  onCommentChange: (value: string) => void;
  submitting: boolean;
  onSkip: () => void;
  onSubmit: () => void;
};

const RATING_LABELS = ['', 'Muy malo', 'Malo', 'Regular', 'Bueno', 'Excelente'];

function RatingStars({ label, value, onChange, disabled }: { label: string; value: number; onChange: (value: number) => void; disabled: boolean }) {
  const [hovered, setHovered] = useState(0);
  const preview = hovered || value;

  return (
    <div className="rounded-2xl border border-black/5 bg-neutral-50/80 p-4 dark:border-white/10 dark:bg-white/[0.04]">
      <p className="text-center text-sm font-extrabold text-neutral-900 dark:text-white">{label}</p>
      <div
        role="group"
        aria-label={label}
        className="mt-2 flex justify-center gap-1 sm:gap-1.5"
        onMouseLeave={() => setHovered(0)}
      >
        {[1, 2, 3, 4, 5].map((star) => {
          const active = preview >= star;
          const selected = value >= star;
          return (
            <button
              key={star}
              type="button"
              aria-label={`${star} ${star === 1 ? 'estrella' : 'estrellas'}`}
              aria-pressed={value === star}
              disabled={disabled}
              onMouseEnter={() => { if (!disabled) setHovered(star); }}
              onFocus={() => { if (!disabled) setHovered(star); }}
              onBlur={() => setHovered(0)}
              onClick={() => onChange(star)}
              className={`flex h-11 w-11 items-center justify-center rounded-2xl transition-all duration-150 active:scale-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#bb0a0e] disabled:cursor-not-allowed disabled:opacity-60 sm:h-12 sm:w-12 ${
                active
                  ? 'text-amber-400 drop-shadow-[0_3px_8px_rgba(251,191,36,0.35)]'
                  : 'text-neutral-300 hover:bg-amber-50/70 dark:text-zinc-600 dark:hover:bg-amber-500/10'
              }`}
            >
              <Star
                aria-hidden="true"
                className={`h-8 w-8 transition-transform duration-150 sm:h-9 sm:w-9 ${selected ? 'scale-100 fill-current' : 'fill-transparent'}`}
                strokeWidth={1.8}
              />
            </button>
          );
        })}
      </div>
      <p
        aria-live="polite"
        className={`mt-1 min-h-4 text-center text-[11px] font-bold ${
          value > 0 ? 'text-amber-700 dark:text-amber-300' : 'text-neutral-400 dark:text-zinc-500'
        }`}
      >
        {value > 0 ? RATING_LABELS[value] : 'Toca una estrella para calificar'}
      </p>
    </div>
  );
}

export default memo(function RatingModal({
  open,
  isPickup,
  restaurantRating,
  onRestaurantRatingChange,
  comment,
  onCommentChange,
  submitting,
  onSkip,
  onSubmit,
}: RatingModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-neutral-950/60 p-4 backdrop-blur-sm sm:p-5"
      onClick={(e) => e.stopPropagation()}
      role="dialog"
      aria-modal="true"
      aria-labelledby="rating-title"
      aria-describedby="rating-thanks"
    >
      <div
        className="max-h-[calc(100dvh-2rem)] w-full max-w-sm overflow-y-auto overscroll-contain rounded-[28px] border border-black/5 bg-white p-5 shadow-[0_28px_90px_-20px_rgba(15,15,15,0.45)] dark:border-zinc-800 dark:bg-zinc-950 sm:max-h-[calc(100dvh-3rem)] sm:p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="text-center">
          <picture>
            <source
              type="image/avif"
              srcSet={`${redWordmarkAvif400.src} 400w, ${redWordmarkAvif600.src} 600w`}
              sizes="190px"
            />
            <source
              type="image/webp"
              srcSet={`${redWordmarkWebp400.src} 400w, ${redWordmarkWebp600.src} 600w`}
              sizes="190px"
            />
            <img
              src={redWordmark.src}
              alt="WingsLab"
              width={783}
              height={229}
              decoding="async"
              draggable={false}
              className="mx-auto h-12 w-auto max-w-[190px] object-contain dark:brightness-0 dark:invert"
            />
          </picture>
          <h3 id="rating-title" className="mt-3 text-xl font-black tracking-[-0.03em] text-neutral-950 dark:text-white">
            {isPickup ? '¡Pedido recogido!' : '¡Tu pedido ha llegado!'}
          </h3>
          <p id="rating-thanks" className="mt-1 text-sm text-neutral-500 dark:text-zinc-400">
            Gracias por elegir wingslab.
          </p>
        </div>

        <div className="mt-5 grid gap-3">
          <RatingStars
            label="¿Qué te pareció nuestro servicio?"
            value={restaurantRating}
            onChange={onRestaurantRatingChange}
            disabled={submitting}
          />

          <label className="block">
            <span className="flex items-center justify-between gap-3 text-sm font-extrabold text-neutral-900 dark:text-white">
              <span>Comentario <span className="font-medium text-neutral-400 dark:text-zinc-500">(opcional)</span></span>
              <span className="text-[10px] font-semibold tabular-nums text-neutral-400 dark:text-zinc-500">{comment.length}/500</span>
            </span>
            <textarea
              value={comment}
              onChange={e => onCommentChange(e.target.value)}
              disabled={submitting}
              maxLength={500}
              rows={3}
              placeholder="Cuéntanos cómo fue tu experiencia..."
              className="mt-2 block w-full resize-none rounded-2xl border border-black/10 bg-neutral-50 px-3.5 py-3 text-base font-normal text-neutral-900 outline-none transition placeholder:text-neutral-400 focus:border-[#bb0a0e]/40 focus:bg-white focus:ring-4 focus:ring-[#bb0a0e]/10 disabled:opacity-60 dark:border-zinc-700 dark:bg-zinc-900 dark:text-white dark:placeholder:text-zinc-600 dark:focus:bg-zinc-900"
            />
          </label>
          <p className="-mt-1 text-[11px] leading-relaxed text-neutral-400 dark:text-zinc-500">
            Solo el equipo de WingsLab verá tu reseña.
          </p>

          <div className="flex gap-2.5 pt-1">
            <button
              type="button"
              onClick={onSkip}
              disabled={submitting}
              className="min-h-12 flex-1 rounded-2xl border border-black/10 bg-white px-4 text-sm font-bold text-neutral-700 transition hover:bg-neutral-50 active:scale-[0.98] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#bb0a0e] disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
            >
              Saltar
            </button>
            <button
              type="button"
              onClick={onSubmit}
              disabled={restaurantRating === 0 || submitting}
              className="inline-flex min-h-12 flex-[1.4] items-center justify-center gap-2 rounded-2xl bg-[#bb0a0e] px-4 text-sm font-bold text-white shadow-[0_8px_20px_-8px_rgba(187,10,14,0.65)] transition hover:bg-[#94070b] active:scale-[0.98] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#bb0a0e] disabled:cursor-not-allowed disabled:bg-neutral-200 disabled:text-neutral-400 disabled:shadow-none dark:bg-red-700 dark:hover:bg-red-800 dark:disabled:bg-zinc-800 dark:disabled:text-zinc-500"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  Enviando...
                </>
              ) : 'Enviar calificación'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
});
