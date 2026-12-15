'use client';
import { BadgePercent, Bike, CalendarDays, Check, ChevronLeft, ChevronRight, Clock3, DollarSign, Minus, Plus, Receipt, ShoppingBag, Store, Trash2, Utensils, Wallet, X } from 'lucide-react';

import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { formatCurrency as formatSharedCurrency } from '@sadel/shared';
import redWordmark from '../assets/wingslab-wordmark-red.png';
import whiteWordmark from '../assets/wingslab-wordmark.png';
import { useCartStore } from '../store/cartStore';
import { CartIcon } from './CartIcon';
import { SnapWheelPicker } from './SnapWheelPicker';
import { nextScheduledTime, scheduledDateFromLocalInput, scheduledLocalInputValue, scheduledTimeError, scheduledTimeOptions, type ScheduleShift } from '../lib/scheduled-order';
import { getAllowedScheduledDateKeys } from '@sadel/shared';

function formatCurrency(amount: number) {
  return formatSharedCurrency(amount, 'MXN', 'es-MX');
}

type CartItemLike = {
  price: number | string;
  discountPrice?: number | string | null;
  quantity: number;
  selectedOptions?: { price: number | string }[];
  promoType?: string | null;
  promoBuyQuantity?: number | null;
  promoPayQuantity?: number | null;
  sellBy?: string | null;
};

function getPaidUnits(item: CartItemLike) {
  const buy = item.promoBuyQuantity ?? 0;
  const pay = item.promoPayQuantity ?? 0;
  const valid =
    item.promoType === 'MULTI_BUY' &&
    item.sellBy !== 'WEIGHT' &&
    buy > 0 &&
    pay > 0 &&
    pay < buy &&
    item.quantity >= buy;
  if (!valid) return item.quantity;
  const groups = Math.floor(item.quantity / buy);
  const remainder = item.quantity % buy;
  return groups * pay + remainder;
}

function getBasePrice(item: CartItemLike) {
  const price = Number(item.price) || 0;
  const base = item.discountPrice ? Number(item.discountPrice) || 0 : price;
  return base;
}

function getListLineTotal(item: CartItemLike) {
  const price = Number(item.price) || 0;
  const optionsSum = (item.selectedOptions || []).reduce((s, o) => s + (Number(o.price) || 0), 0);
  return (price + optionsSum) * Math.max(0, item.quantity);
}

function getLineTotal(item: CartItemLike) {
  const optionsSum = (item.selectedOptions || []).reduce((s, o) => s + (Number(o.price) || 0), 0);
  return getBasePrice(item) * getPaidUnits(item) + optionsSum * Math.max(0, item.quantity);
}

type CartDrawerProps = {
  isOpen: boolean;
  onClose: () => void;
  onProceedToCheckout: (scheduledDeliveryAt?: string) => void;
  fulfillmentType: 'DELIVERY' | 'PICKUP';
  onFulfillmentTypeChange: (type: 'DELIVERY' | 'PICKUP') => void;
  isRestaurantOpen?: boolean;
  overrideDeliveryFee?: number;
  deliveryFeePending?: boolean;
  overrideServiceFee?: number;
  pickupOnly?: boolean;
  freeDeliveryThreshold?: number | null;
  restaurantId?: string | null;
  nextOpenTime?: string | null;
  operatingHours?: ScheduleShift[];
  loyaltyContent?: ReactNode;
  loyaltyDiscount?: number;
  loyaltyExtras?: number;
};

const EMPTY_SHIFTS: ScheduleShift[] = [];

function formatScheduleDay(dateKey: string, now: number) {
  const date = new Date(`${dateKey}T00:00:00Z`);
  const todayKey = scheduledLocalInputValue(new Date(now)).slice(0, 10);
  const tomorrow = new Date(`${todayKey}T00:00:00Z`);
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  if (dateKey === todayKey) return { title: 'Hoy', detail: new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(date) };
  if (dateKey === tomorrow.toISOString().slice(0, 10)) return { title: 'Mañana', detail: new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(date) };
  return {
    title: new Intl.DateTimeFormat('es-MX', { weekday: 'short', timeZone: 'UTC' }).format(date),
    detail: new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(date),
  };
}

function formatScheduleTime(time: string) {
  const [hour, minute] = time.split(':').map(Number);
  const date = new Date(Date.UTC(2020, 0, 1, hour, minute));
  return new Intl.DateTimeFormat('es-MX', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }).format(date);
}

export default memo(function CartDrawer({
  isOpen,
  onClose,
  onProceedToCheckout,
  fulfillmentType,
  onFulfillmentTypeChange,
  isRestaurantOpen = true,
  overrideDeliveryFee,
  deliveryFeePending = false,
  overrideServiceFee,
  pickupOnly = false,
  freeDeliveryThreshold,
  restaurantId,
  nextOpenTime = null,
  operatingHours = EMPTY_SHIFTS,
  loyaltyContent,
  loyaltyDiscount = 0,
  loyaltyExtras = 0,
}: CartDrawerProps) {
  const [scheduledLocal, setScheduledLocal] = useState('');
  const [scheduleError, setScheduleError] = useState('');
  const [scheduleModalOpen, setScheduleModalOpen] = useState(false);
  const scheduleDialog = useRef<HTMLDialogElement>(null);
  const [scheduleNow, setScheduleNow] = useState(() => Date.now());
  const scheduleEdited = useRef(false);
  useEffect(() => {
    const dialog = scheduleDialog.current;
    if (!dialog) return;
    if (isOpen && scheduleModalOpen && !dialog.open) dialog.showModal();
    if ((!isOpen || !scheduleModalOpen) && dialog.open) dialog.close();
  }, [isOpen, scheduleModalOpen]);
  useEffect(() => {
    if (!isOpen || isRestaurantOpen) setScheduleModalOpen(false);
  }, [isOpen, isRestaurantOpen]);
  useEffect(() => {
    if (!isOpen || isRestaurantOpen) { scheduleEdited.current = false; return; }
    if (scheduleEdited.current) return;
    const next = nextScheduledTime(operatingHours);
    setScheduledLocal(next ? scheduledLocalInputValue(next) : '');
    setScheduleError(next ? '' : 'No hay horarios disponibles para programar. Intenta más tarde.');
  }, [isOpen, isRestaurantOpen, operatingHours]);
  useEffect(() => {
    if (!isOpen || isRestaurantOpen) return;
    const refresh = () => setScheduleNow(Date.now());
    refresh();
    const timer = window.setInterval(refresh, 30_000);
    document.addEventListener('visibilitychange', refresh);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, [isOpen, isRestaurantOpen]);
  const scheduleDateKeys = useMemo(
    () => getAllowedScheduledDateKeys(operatingHours, new Date(scheduleNow)),
    [operatingHours, scheduleNow],
  );
  const selectedScheduleDate = scheduledLocal.slice(0, 10);
  const selectedScheduleTime = scheduledLocal.slice(11, 16);
  const availableScheduleTimes = useMemo(
    () => selectedScheduleDate ? scheduledTimeOptions(selectedScheduleDate, operatingHours, new Date(scheduleNow)) : [],
    [selectedScheduleDate, operatingHours, scheduleNow],
  );
  const availableScheduleHours = useMemo(
    () => [...new Set(availableScheduleTimes.map(time => time.slice(0, 2)))],
    [availableScheduleTimes],
  );
  const selectedScheduleHour = selectedScheduleTime.slice(0, 2);
  const availableScheduleMinutes = useMemo(
    () => availableScheduleTimes
      .filter(time => time.slice(0, 2) === selectedScheduleHour)
      .map(time => time.slice(3, 5)),
    [availableScheduleTimes, selectedScheduleHour],
  );
  const liveScheduleError = !isRestaurantOpen && scheduledLocal
    ? (() => {
      const scheduled = scheduledDateFromLocalInput(scheduledLocal);
      return scheduled ? scheduledTimeError(scheduled.toISOString(), operatingHours, scheduleNow) : 'Selecciona una fecha y hora válida.';
    })()
    : null;
  const closeButton = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    if (!isOpen) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeButton.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape' && !document.querySelector('dialog[open]')) onCloseRef.current(); };
    document.addEventListener('keydown', onKeyDown);
    return () => { document.removeEventListener('keydown', onKeyDown); previous?.focus(); };
  }, [isOpen]);
  const allItems = useCartStore(state => state.items);
  const storeRestaurantId = useCartStore(state => state.restaurantId);
  const cart = useMemo(
    () => (restaurantId && storeRestaurantId === restaurantId ? allItems : []),
    [allItems, storeRestaurantId, restaurantId]
  );
  const updateCartItem = useCartStore(state => state.updateItem);
  const adjustItemQuantity = useCartStore(state => state.adjustItemQuantity);
  const storeServiceFee = useCartStore(state => state.serviceFee);
  const storeDeliveryFee = useCartStore(state => state.deliveryFee);

  const serviceFee = overrideServiceFee ?? storeServiceFee;
  const deliveryFee = overrideDeliveryFee ?? storeDeliveryFee;

  const cartSubtotal = useMemo(
    () => cart.reduce((sum, item) => sum + getLineTotal(item), 0),
    [cart]
  );

  const totalProducts = useMemo(
    () => cart.reduce((sum, item) => sum + Math.max(0, item.quantity), 0),
    [cart]
  );

  const savingsTotal = useMemo(
    () => cart.reduce((sum, item) => sum + Math.max(0, getListLineTotal(item) - getLineTotal(item)), 0),
    [cart]
  );

  const effectiveDeliveryFee =
    overrideDeliveryFee === undefined &&
    fulfillmentType !== 'PICKUP' &&
    !pickupOnly &&
    freeDeliveryThreshold &&
    freeDeliveryThreshold > 0 &&
    cartSubtotal >= freeDeliveryThreshold
      ? 0
      : deliveryFee;

  const orderTotal = Math.max(0, cartSubtotal - loyaltyDiscount + loyaltyExtras + serviceFee + (fulfillmentType === 'PICKUP' ? 0 : effectiveDeliveryFee));
  const showDelivery = fulfillmentType !== 'PICKUP' && !pickupOnly;
  const showBreakdown = showDelivery || serviceFee > 0 || savingsTotal > 0 || loyaltyDiscount > 0 || loyaltyExtras > 0;
  const freeDelivery = showDelivery && !deliveryFeePending && effectiveDeliveryFee === 0;

  const fulfillmentControl = pickupOnly ? (
    <div className="flex min-h-11 items-center justify-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3 text-xs font-semibold text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200">
      <ShoppingBag className="h-4 w-4" strokeWidth={1.7} /> Solo recoger en tienda
    </div>
  ) : (
    <div className="grid grid-cols-2 gap-2" role="group" aria-label="Cómo recibir el pedido">
      <button
        type="button"
        onClick={() => onFulfillmentTypeChange('DELIVERY')}
        aria-pressed={fulfillmentType === 'DELIVERY'}
        className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border px-2.5 text-xs font-semibold transition-colors active:scale-[0.98] ${
          fulfillmentType === 'DELIVERY'
            ? 'border-[var(--wl-action)] bg-red-50 text-red-900 dark:bg-red-950/40 dark:text-red-200 shadow-sm shadow-orange-900/5'
            : 'border-neutral-200 bg-white text-neutral-600 hover:bg-neutral-50 hover:text-neutral-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800'
        }`}
      >
        <Bike className="h-4 w-4 shrink-0" strokeWidth={1.7} />
        Enviar a domicilio
        <span className={`grid size-4 shrink-0 place-items-center rounded-full border ${fulfillmentType === 'DELIVERY' ? 'border-red-600 bg-[var(--wl-action)] text-white' : 'border-neutral-300 text-transparent'}`}>
          <Check className="h-3 w-3" strokeWidth={3} />
        </span>
      </button>
      <button
        type="button"
        onClick={() => onFulfillmentTypeChange('PICKUP')}
        aria-pressed={fulfillmentType === 'PICKUP'}
        className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border px-2.5 text-xs font-semibold transition-colors active:scale-[0.98] ${
          fulfillmentType === 'PICKUP'
            ? 'border-[var(--wl-action)] bg-red-50 text-red-900 dark:bg-red-950/40 dark:text-red-200 shadow-sm shadow-orange-900/5'
            : 'border-neutral-200 bg-white text-neutral-600 hover:bg-neutral-50 hover:text-neutral-900 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800'
        }`}
      >
        <Store className="h-4 w-4 shrink-0" strokeWidth={1.7} />
        Recoger en tienda
        <span className={`grid size-4 shrink-0 place-items-center rounded-full border ${fulfillmentType === 'PICKUP' ? 'border-red-600 bg-[var(--wl-action)] text-white' : 'border-neutral-300 text-transparent'}`}>
          <Check className="h-3 w-3" strokeWidth={3} />
        </span>
      </button>
    </div>
  );

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 transition-all duration-300">
      <div className="absolute inset-0 bg-black/40 backdrop-blur-[1px]" onClick={onClose} />
      <aside role="dialog" aria-modal="true" aria-labelledby="wl-cart-title"
        className={`wl-cart-drawer absolute right-0 top-0 flex h-full w-full max-w-[520px] flex-col overflow-hidden bg-[#fffdf9] shadow-[0_0_0_1px_rgba(41,34,29,0.08),0_40px_100px_rgba(41,34,29,0.22)] sm:rounded-l-[24px] transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] ${isOpen ? 'translate-x-0' : 'translate-x-full'}`}
      >
        <section className="flex h-full flex-col">
          {/* ── Header ── */}
          <div className="wl-cart-heading sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-black/[0.04] bg-white px-5 py-4 dark:bg-[#202124] dark:border-[#4a4745] sm:px-6">
            <div className="flex items-center gap-3.5">
              <div className="wl-cart-heading-icon relative flex h-12 w-12 items-center justify-center rounded-[18px] bg-[#29221d] text-white shadow-lg shadow-neutral-900/20">
                <CartIcon className="h-5 w-5" strokeWidth={1.8} />
                {totalProducts > 0 && (
                  <span className="absolute -right-1.5 -top-1.5 flex h-5 min-w-[20px] items-center justify-center rounded-full bg-accent px-1 text-[10px] font-bold text-white shadow-md shadow-accent/30">
                    {totalProducts}
                  </span>
                )}
              </div>
              <div>
                <div className="wl-cart-brand" aria-label="WingsLab">
                  <img className="wl-logo-on-light" src={redWordmark.src} alt="WingsLab" />
                  <img className="wl-logo-on-dark" src={whiteWordmark.src} alt="" aria-hidden="true" />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 id="wl-cart-title" className="text-lg font-bold tracking-[-0.03em] text-neutral-950 dark:text-white">Carrito</h2>
                  {!isRestaurantOpen && (
                    <span role="status" className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900 dark:bg-amber-950/60 dark:text-amber-200">
                      <Clock3 className="h-3 w-3" aria-hidden="true" />
                      Cerrado
                    </span>
                  )}
                </div>
              </div>
            </div>
            <button
              ref={closeButton}
              type="button"
              onClick={onClose}
              className="flex h-10 w-10 items-center justify-center rounded-full bg-neutral-100 text-neutral-500 transition-all hover:bg-neutral-200 hover:text-neutral-700 active:scale-90"
              aria-label="Cerrar carrito"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          {/* ── Product List ── */}
          <div className="wl-cart-content flex-1 overflow-y-auto px-4 py-5 sm:px-5">
            {cart.length ? (
              <div className="space-y-3">
                {cart.map((item, idx) => {
                  const itemUnitPrice = getBasePrice(item) + (item.selectedOptions || []).reduce((s, o) => s + Number(o.price), 0);
                  const originalUnitPrice = Number(item.price) || 0;
                  const originalLineTotal = getListLineTotal(item);
                  const lineTotal = getLineTotal(item);
                  const hasDirectDiscount = item.discountPrice != null && Number(item.discountPrice) < originalUnitPrice;
                  const isWeightItem = item.sellBy === 'WEIGHT';
                  const stockLimitReached = false;

                  return (
                    <div
                      key={item.cartItemId}
                      className="wl-cart-item group rounded-[22px] border border-black/[0.04] bg-white p-4 dark:bg-[#2c2d30] dark:border-[#4a4745] shadow-[0_1px_3px_rgba(0,0,0,0.04)] transition-all hover:shadow-[0_4px_16px_rgba(0,0,0,0.06)]"
                      style={{ animation: `fadeInUp 0.3s ease-out ${idx * 0.05}s both` }}
                    >
                      <div className="flex items-start gap-3.5">
                        {item.image ? (
                          <img src={item.image} className="h-14 w-14 shrink-0 rounded-2xl object-cover" alt={item.name} loading="lazy" decoding="async" />
                        ) : (
                          <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-red-50 text-red-500 dark:bg-red-950/40 dark:text-red-300">
                            <Utensils className="h-6 w-6" />
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-start justify-between gap-2">
                            <p className="font-semibold leading-snug text-neutral-900 dark:text-zinc-100">{item.name}</p>
                            <div className="flex shrink-0 flex-col items-end gap-1">
                              <span className="rounded-lg bg-neutral-900 px-2.5 py-1 text-xs font-bold text-white shadow-sm">
                                {formatCurrency(lineTotal)}
                              </span>
                              {hasDirectDiscount && (
<span className="text-[11px] font-semibold text-neutral-500 line-through decoration-[1.5px] decoration-rose-400/70">
                                {formatCurrency(originalLineTotal)}
                              </span>
                              )}
                            </div>
                          </div>
                          {item.selectedOptions && item.selectedOptions.length > 0 && (
                            <div className="mt-2 flex flex-wrap gap-1.5">
                              {item.selectedOptions.map((opt) => (
                                <span
                                  key={opt.id}
                                  className="inline-flex items-center rounded-full bg-accent-soft px-2.5 py-0.5 text-[11px] font-medium text-accent-hover"
                                >
                                  {opt.name} {opt.price > 0 ? `+${formatCurrency(opt.price)}` : ''}
                                </span>
                              ))}
                            </div>
                          )}
                          {isWeightItem && item.weightG ? (
                            <p className="mt-1.5 text-[11px] font-semibold text-neutral-600 dark:text-zinc-300">
                              {item.weightG >= 1000 ? `${item.weightG / 1000}kg` : `${item.weightG}g`} · {formatCurrency(item.unitPrice || 0)}/kg
                            </p>
                          ) : (
                            <p className="mt-1.5 text-[11px] font-bold text-neutral-700 dark:text-zinc-300">
                              {formatCurrency(itemUnitPrice)} c/u
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="wl-cart-item-controls mt-3.5 flex items-center gap-2">
                          <div className="wl-cart-quantity flex shrink-0 items-center gap-0.5 rounded-full border border-black/[0.06] bg-neutral-50 p-0.5">
                          <button
                            type="button"
                            onClick={() => void adjustItemQuantity(item.cartItemId, -1)}
                            className="flex items-center justify-center rounded-full transition-colors active:scale-90"
                            aria-label={`Quitar una unidad de ${item.name}`}
                          >
                            {item.quantity === 1 ? (
                              <Trash2 className="h-4 w-4 text-red-500" />
                            ) : (
                              <Minus className="h-4 w-4" strokeWidth={2.5} />
                            )}
                          </button>
                          <span className="wl-cart-quantity-value" aria-label={`Cantidad: ${item.quantity}`}>{item.quantity}</span>
                          <button
                            type="button"
                            onClick={() => void adjustItemQuantity(item.cartItemId, 1)}
                            disabled={stockLimitReached}
                            title={stockLimitReached ? 'No hay más unidades disponibles' : undefined}
                            className="flex items-center justify-center rounded-full transition-colors active:scale-90 disabled:cursor-not-allowed disabled:opacity-40"
                            aria-label={`Agregar una unidad de ${item.name}`}
                          >
                            <Plus className="h-4 w-4" strokeWidth={2.5} />
                          </button>
                        </div>

                        {stockLimitReached && <span role="status" className="sr-only">No hay más unidades disponibles de {item.name}.</span>}

                        <input
                          value={item.specialInstructions}
                          onChange={(event) => updateCartItem(item.cartItemId, { specialInstructions: event.target.value })}
                          placeholder="Nota..."
                          aria-label={`Nota para ${item.name}`}
                          className="min-h-11 min-w-0 flex-1 rounded-xl border border-transparent bg-neutral-50 px-2.5 py-1.5 text-xs text-neutral-700 outline-none transition-all placeholder:text-neutral-400 focus:border-red-300 focus:ring-2 focus:ring-red-200/50 dark:bg-zinc-800 dark:text-white dark:focus:border-red-500"
                        />
                      </div>
                    </div>
                  );
                })}
                {loyaltyContent}
              </div>
            ) : (
              <div className="wl-cart-empty">
                <div className="wl-cart-empty-inner">
                  <div className="wl-cart-empty-icon">
                    <CartIcon className="h-10 w-10" strokeWidth={1.5} />
                  </div>
                  <h3>Tu carrito está vacío</h3>
                  <button
                    type="button"
                    onClick={onClose}
                    className="wl-cart-explore"
                  >
                    <span className="relative z-10">Explorar menú</span>
                    <ChevronRight className="relative z-10 h-4 w-4 transition-transform duration-300 group-hover:translate-x-1" strokeWidth={2.5} />
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* ── Summary Footer ── */}
          {cart.length ? (
            <div className="wl-cart-footer sticky bottom-0 z-10 space-y-2.5 border-t border-black/[0.06] bg-white/95 dark:bg-[#202124] dark:border-[#4a4745] px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] shadow-[0_-12px_32px_rgba(15,23,42,0.06)] backdrop-blur-xl sm:px-5">
              {fulfillmentControl}
              <div className="wl-cart-summary rounded-2xl bg-gradient-to-b from-neutral-50 to-neutral-100/60 dark:from-[#2c2d30] dark:to-[#2c2d30] p-3 ring-1 ring-black/[0.04]">
                <div className="space-y-1.5 text-[13px]">
                  {showBreakdown && <div className="flex items-center justify-between text-neutral-500">
                    <span className="flex items-center gap-1.5">
                      <DollarSign className="h-4 w-4" strokeWidth={1.7} /> Subtotal
                    </span>
                    <span className="font-medium text-neutral-700">{formatCurrency(cartSubtotal + savingsTotal)}</span>
                  </div>}
                  {savingsTotal > 0 && (
                    <div className="flex items-center justify-between text-emerald-700">
                      <span className="flex items-center gap-1.5">
                        <BadgePercent className="h-4 w-4" strokeWidth={1.7} /> Descuento
                      </span>
                      <span className="font-semibold">-{formatCurrency(savingsTotal)}</span>
                    </div>
                  )}
                  {loyaltyDiscount > 0 && <div className="flex items-center justify-between text-emerald-700"><span>Recompensa de fidelidad</span><span className="font-semibold">-{formatCurrency(loyaltyDiscount)}</span></div>}
                  {loyaltyExtras > 0 && <div className="flex items-center justify-between"><span>Extras del regalo</span><span className="font-semibold">+{formatCurrency(loyaltyExtras)}</span></div>}
                  {showDelivery && (
                    <div className="flex items-center justify-between text-neutral-500">
                      <span className="flex items-center gap-1.5">
                        <Bike className="h-4 w-4" strokeWidth={1.7} /> Envío
                      </span>
                      {deliveryFeePending ? (
                        <span className="font-medium text-neutral-700">Se calcula con tu dirección</span>
                      ) : freeDelivery ? (
                        <span className="wl-cart-free-delivery">¡Gratis!</span>
                      ) : (
                        <span className="font-medium text-neutral-700">{formatCurrency(deliveryFee)}</span>
                      )}
                    </div>
                  )}
                  {freeDeliveryThreshold && freeDeliveryThreshold > 0 && fulfillmentType !== 'PICKUP' && !pickupOnly && cartSubtotal < freeDeliveryThreshold && (
                    <div className="flex items-center justify-between gap-2 rounded-lg bg-emerald-50 px-2.5 py-2 text-xs font-medium text-emerald-800">
                      <span>Envío gratis desde {formatCurrency(freeDeliveryThreshold)}</span>
                      <span className="shrink-0 font-semibold">Faltan {formatCurrency(freeDeliveryThreshold - cartSubtotal)}</span>
                    </div>
                  )}
                  {serviceFee > 0 && <div className="flex items-center justify-between text-neutral-500">
                    <span className="flex items-center gap-1.5">
                      <Receipt className="h-4 w-4" strokeWidth={1.7} /> Servicio
                    </span>
                    <span className="font-medium text-neutral-700">{formatCurrency(serviceFee)}</span>
                  </div>}
                </div>
                <div className={`flex items-center justify-between ${showBreakdown ? 'mt-2 border-t border-black/[0.07] pt-2.5' : ''}`}>
                  <span className="flex items-center gap-1.5 text-sm font-semibold text-neutral-700">
                    <Wallet className="h-4 w-4" strokeWidth={1.7} />
                    {showDelivery && deliveryFeePending ? 'Total estimado' : 'Total a pagar'}
                  </span>
                  <span className="text-xl font-extrabold tracking-tight text-neutral-950 dark:text-white">{formatCurrency(orderTotal)}</span>
                </div>
              </div>

              {!isRestaurantOpen && (
                <>
                <div role="status" className="flex items-center gap-2 rounded-xl bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-950 dark:bg-amber-950/40 dark:text-amber-100">
                  <Clock3 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Cerrado{nextOpenTime ? ` · Abre ${nextOpenTime}` : ''}</span>
                </div>
                <dialog ref={scheduleDialog} onCancel={event => { event.preventDefault(); setScheduleModalOpen(false); }}
                  aria-labelledby="schedule-modal-title"
                  className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-[22px] border border-neutral-200 bg-white p-0 text-neutral-900 shadow-2xl backdrop:bg-black/60 dark:border-zinc-700 dark:bg-zinc-900 dark:text-white">
                  <div className="flex items-center justify-between gap-3 border-b border-neutral-100 px-4 py-3 dark:border-zinc-700">
                    <h2 id="schedule-modal-title" className="text-base font-bold">Programar pedido</h2>
                    <button type="button" aria-label="Cerrar programación" onClick={() => setScheduleModalOpen(false)}
                      className="grid h-10 w-10 place-items-center rounded-full text-neutral-600 hover:bg-neutral-100 dark:text-zinc-200 dark:hover:bg-zinc-800">
                      <X className="h-5 w-5" aria-hidden="true" />
                    </button>
                  </div>
                <div className="overflow-hidden bg-white dark:bg-zinc-900">
                  <div role="status" className="flex items-center gap-2 border-b border-amber-200/70 bg-gradient-to-r from-amber-50 to-orange-50/70 px-3 py-2 dark:border-amber-900/50 dark:from-amber-950/40 dark:to-zinc-900">
                    <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-white text-amber-700 shadow-sm dark:bg-zinc-800 dark:text-amber-300">
                      <Clock3 className="h-3.5 w-3.5" aria-hidden="true" />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-[11px] font-bold leading-snug text-amber-950 dark:text-amber-100">
                        Cerrado{nextOpenTime ? ` · Abre ${nextOpenTime}` : ''}
                      </span>
                    </span>
                  </div>

                  <div className="space-y-2 p-2.5">
                    <div>
                      <div className="mb-1 flex items-center gap-1.5">
                        <CalendarDays className="h-4 w-4 text-[var(--wl-action)]" aria-hidden="true" />
                        <h3 className="text-[11px] font-bold text-neutral-900 dark:text-white">Día del pedido</h3>
                      </div>
                      {scheduleDateKeys.length > 0 ? (
                        <div className={`grid gap-2 ${scheduleDateKeys.length > 1 ? 'grid-cols-2' : 'grid-cols-1'}`} role="group" aria-label="Día del pedido programado">
                          {scheduleDateKeys.map(dateKey => {
                            const selected = selectedScheduleDate === dateKey;
                            const day = formatScheduleDay(dateKey, scheduleNow);
                            const firstTime = scheduledTimeOptions(dateKey, operatingHours, new Date(scheduleNow))[0];
                            return (
                              <button key={dateKey} type="button" aria-pressed={selected}
                                onClick={() => {
                                  scheduleEdited.current = true;
                                  const first = scheduledTimeOptions(dateKey, operatingHours, new Date(scheduleNow))[0];
                                  setScheduledLocal(first ? `${dateKey}T${first}` : '');
                                  setScheduleError('');
                                }}
                                className={`relative flex min-h-[50px] min-w-0 flex-col items-start justify-center rounded-xl border px-2.5 py-1.5 text-left transition-all active:scale-[0.98] ${
                                  selected
                                    ? 'border-[var(--wl-action)] bg-red-50/80 shadow-[0_0_0_1px_var(--wl-action),0_6px_16px_rgba(187,10,14,0.09)] dark:bg-red-950/30'
                                    : 'border-neutral-200 bg-neutral-50/70 hover:border-neutral-300 hover:bg-neutral-50 dark:border-zinc-700 dark:bg-zinc-800/70 dark:hover:bg-zinc-800'
                                }`}>
                                <span className="flex w-full items-center justify-between gap-2">
                                  <span className={`text-xs font-bold capitalize ${selected ? 'text-red-900 dark:text-red-100' : 'text-neutral-800 dark:text-zinc-100'}`}>{day.title}</span>
                                  {selected && <Check className="h-3.5 w-3.5 shrink-0 text-[var(--wl-action)]" strokeWidth={2.8} aria-hidden="true" />}
                                </span>
                                <span className="mt-0.5 text-[10px] font-medium text-neutral-500 dark:text-zinc-400">
                                  {day.detail}{firstTime ? ` · Desde ${formatScheduleTime(firstTime)}` : ''}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                        <p className="rounded-xl bg-neutral-50 px-3 py-2.5 text-xs leading-relaxed text-neutral-600 dark:bg-zinc-800 dark:text-zinc-300">
                          No hay fechas de apertura disponibles para programar. Intenta más tarde.
                        </p>
                      )}
                    </div>

                    <div>
                      {availableScheduleHours.length > 0 && availableScheduleMinutes.length > 0 ? (
                        <div className="grid grid-cols-2 gap-2">
                          <div className="min-w-0">
                            <p className="mb-1 text-center text-[9px] font-bold uppercase tracking-[0.12em] text-neutral-400">Hora · 24 h</p>
                            <SnapWheelPicker
                              label="Hora del pedido programado, formato 24 horas"
                              items={availableScheduleHours}
                              value={selectedScheduleHour}
                              onPick={hour => {
                                scheduleEdited.current = true;
                                const firstMinute = availableScheduleTimes.find(time => time.slice(0, 2) === hour)?.slice(3, 5);
                                if (!firstMinute) return;
                                setScheduledLocal(`${selectedScheduleDate}T${hour}:${firstMinute}`);
                                setScheduleError('');
                              }}
                              renderItem={hour => hour}
                            />
                          </div>
                          <div className="min-w-0">
                            <p className="mb-1 text-center text-[9px] font-bold uppercase tracking-[0.12em] text-neutral-400">Minutos · 10 min</p>
                            <SnapWheelPicker
                              label="Minutos del pedido programado, en intervalos de diez"
                              items={availableScheduleMinutes}
                              value={selectedScheduleTime.slice(3, 5)}
                              onPick={minute => {
                                scheduleEdited.current = true;
                                setScheduledLocal(`${selectedScheduleDate}T${selectedScheduleHour}:${minute}`);
                                setScheduleError('');
                              }}
                              renderItem={minute => minute}
                            />
                          </div>
                        </div>
                      ) : (
                        <p className="rounded-xl bg-neutral-50 px-3 py-2.5 text-xs leading-relaxed text-neutral-600 dark:bg-zinc-800 dark:text-zinc-300">
                          Elige una fecha disponible para ver sus horarios.
                        </p>
                      )}
                    </div>

                    <p id="scheduled-order-help" className="px-0.5 text-[9px] leading-snug text-neutral-500 dark:text-zinc-400">
                      Desde 30 min después de abrir; el cierre limita las horas disponibles.
                    </p>
                    {(scheduleError || liveScheduleError) && (
                      <p role="alert" className="rounded-xl bg-rose-50 px-3 py-2.5 text-xs font-semibold text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">
                        {scheduleError || liveScheduleError}
                      </p>
                    )}
                  </div>
                </div>
                  <div className="p-4 pt-2">
                    <button type="button" onClick={() => {
                      const scheduled = scheduledDateFromLocalInput(scheduledLocal);
                      const error = scheduled ? scheduledTimeError(scheduled.toISOString(), operatingHours) : 'Selecciona una fecha y hora válida.';
                      if (error) { setScheduleError(error); return; }
                      setScheduleModalOpen(false);
                      onProceedToCheckout(scheduled!.toISOString());
                    }} disabled={!scheduledLocal || Boolean(liveScheduleError)}
                      className="min-h-12 w-full rounded-xl bg-[var(--wl-action)] px-4 text-sm font-bold text-white disabled:cursor-not-allowed disabled:bg-neutral-100 disabled:text-neutral-400 dark:disabled:bg-zinc-800 dark:disabled:text-zinc-500">
                      Continuar con este horario
                    </button>
                  </div>
                </dialog>
                </>
              )}

              <div className="grid gap-2 sm:grid-cols-[0.9fr_1.1fr]">
                <button
                  type="button"
                  onClick={onClose}
                  className="group flex min-h-12 items-center justify-center gap-1.5 rounded-xl border border-black/[0.08] bg-white px-3 text-[13px] font-semibold text-neutral-700 transition-colors hover:bg-neutral-50 active:scale-[0.98] dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
                >
                  <ChevronLeft className="h-3.5 w-3.5 text-neutral-400 transition-transform group-hover:-translate-x-0.5" />
                  Seguir comprando
                </button>
                <button
                  type="button"
                  onClick={() => {
                     if (!isRestaurantOpen) {
                       setScheduleModalOpen(true);
                       return;
                    }
                    onProceedToCheckout();
                  }}
                  className="group flex min-h-12 items-center justify-center gap-2 rounded-xl bg-[var(--wl-action)] px-4 text-sm font-bold text-white shadow-[0_5px_16px_-4px_rgba(187,10,14,0.35)] transition-colors hover:bg-[var(--wl-action-hover)] active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-neutral-100 disabled:text-neutral-400 disabled:shadow-none dark:disabled:bg-zinc-800 dark:disabled:text-zinc-500"
                >
                  <span className="flex items-center justify-center gap-2">
                    {isRestaurantOpen ? 'Completar pedido' : 'Programar pedido'}
                    <ChevronRight className="h-5 w-5 shrink-0 transition-transform group-hover:translate-x-0.5" strokeWidth={2.5} />
                  </span>
                </button>
              </div>
            </div>
          ) : null}
        </section>
        <style>{`
          @keyframes fadeInUp {
            from { opacity: 0; transform: translateY(12px); }
            to { opacity: 1; transform: translateY(0); }
          }
        `}</style>
      </aside>
    </div>
  );
});
