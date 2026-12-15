/**
 * Capa de datos/tipos para la bandeja de revisión de pagos del panel de restaurante.
 *
 * Este módulo normaliza el contrato HTTP de la bandeja de pagos y expone
 * helpers puros; las peticiones se realizan desde ManualReviewPanel.
 *
 *Esta pantalla nunca ejecuta cobros ni reembolsos reales: "Solicitar
 * reembolso" únicamente registra/encola una decisión que el backend resolverá.
 */

/** Rutas HTTP actualmente servidas por el backend. */
export const MANUAL_REVIEW_ENDPOINTS = Object.freeze({
  list: '/restaurant-panel/pagos-en-revision',
  resolve: (id: string) => `/restaurant-panel/pagos-en-revision/${encodeURIComponent(id)}/resolver`,
});

export type ManualReviewPayment = {
  id: string;
  reference: string;
  amountCents: number;
  currency: string;
  createdAt: string;
  state: string;
  reason: string | null;
  providerOrderId: string | null;
};

export type ReviewAction = 'resolve' | 'refund';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function readTimestamp(value: unknown): string | null {
  const text = readString(value);
  if (!text) return null;
  return Number.isFinite(Date.parse(text)) ? text : null;
}

function readAmountCents(value: unknown): number | null {
  const amount = typeof value === 'number'
    ? value
    : typeof value === 'string' && /^\d+$/.test(value.trim())
      ? Number(value.trim())
      : Number.NaN;
  return Number.isSafeInteger(amount) && amount >= 0 ? amount : null;
}

export type NormalizeOptions = {
  /**
   * Estado a asumir cuando el endpoint garantiza que toda su respuesta está en
   * revisión. Por defecto no se asume nada (fail closed). Quien conecte el
   * adaptador decide explícitamente si el contrato lo garantiza.
   */
  assumedState?: string;
};

/** Normaliza un pago. Devuelve null cuando faltan datos imprescindibles. */
export function normalizeManualReviewPayment(raw: unknown, options: NormalizeOptions = {}): ManualReviewPayment | null {
  if (!isRecord(raw)) return null;
  const id = readString(raw.id) ?? readString(raw.intentId);
  const amountCents = readAmountCents(raw.amountCents);
  const createdAt = readTimestamp(raw.createdAt);
  if (!id || amountCents === null || !createdAt) return null;
  const providerOrderId = readString(raw.providerOrderId);
  const reference = readString(raw.reference) ?? providerOrderId ?? id;
  const currency = (readString(raw.currency) ?? 'MXN').toUpperCase();
  return {
    id,
    reference,
    amountCents,
    currency,
    createdAt,
    // Un estado ausente nunca habilita acciones salvo declaración explícita.
    state: readString(raw.state) ?? options.assumedState ?? 'UNKNOWN',
    reason: readString(raw.declineReason ?? raw.reason),
    providerOrderId,
  };
}

/** Acepta un array plano. Descarta inválidos y duplicados por id. */
export function normalizeManualReviewList(raw: unknown, options: NormalizeOptions = {}): ManualReviewPayment[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const result: ManualReviewPayment[] = [];
  for (const item of raw) {
    const payment = normalizeManualReviewPayment(item, options);
    if (!payment || seen.has(payment.id)) continue;
    seen.add(payment.id);
    result.push(payment);
  }
  return result;
}

/**
 * Resultado de la bandeja. `items` siempre es una lista normalizada; el cursor
 * es informativo: esta capa nunca dispara peticiones por su cuenta.
 */
export type ManualReviewPage = { items: ManualReviewPayment[]; nextCursor: string | null };

/** Lee `nextCursor` solo del objeto que realmente contiene `items` (fail closed). */
function readNextCursor(source: Record<string, unknown>): string | null {
  return readString(source.nextCursor);
}

/**
 * Normaliza la respuesta del GET en sus dos formas: la legacy (`data` es un
 * array) y las paginadas (`{ data: { items, nextCursor } }` o `{ items, nextCursor }`).
 * Cualquier otra forma produce una lista vacía y un cursor nulo, nunca datos
 * inventados ni acciones habilitadas por defecto.
 */
export function parseManualReviewPage(raw: unknown, options: NormalizeOptions = {}): ManualReviewPage {
  if (Array.isArray(raw)) return { items: normalizeManualReviewList(raw, options), nextCursor: null };
  if (!isRecord(raw)) return { items: [], nextCursor: null };
  const data = raw.data;
  if (Array.isArray(data)) return { items: normalizeManualReviewList(data, options), nextCursor: null };
  if (isRecord(data) && Array.isArray(data.items)) {
    return { items: normalizeManualReviewList(data.items, options), nextCursor: readNextCursor(data) };
  }
  if (Array.isArray(raw.items)) {
    return { items: normalizeManualReviewList(raw.items, options), nextCursor: readNextCursor(raw) };
  }
  return { items: [], nextCursor: null };
}

/** Compatibilidad: la forma plana sigue devolviendo solo la lista de pagos. */
export function parseManualReviewResponse(raw: unknown, options: NormalizeOptions = {}): ManualReviewPayment[] {
  return parseManualReviewPage(raw, options).items;
}

/** Devuelve el nuevo estado tras el POST de resolución, si el backend lo informa. */
export function parseResolveResponse(raw: unknown): string | null {
  if (!isRecord(raw)) return null;
  const data = raw.data;
  if (isRecord(data)) {
    const state = readString(data.state);
    if (state) return state;
  }
  return readString(raw.state);
}

const ACTIONABLE_STATES = new Set<string>(['MANUAL_REVIEW']);

/** Solo el estado explícitamente actionable permite decisiones destructivas. */
export function availableActions(state: string): ReviewAction[] {
  return ACTIONABLE_STATES.has(state) ? ['resolve', 'refund'] : [];
}

export function stateLabel(state: string): string {
  switch (state) {
    case 'MANUAL_REVIEW': return 'En revisión';
    case 'RESOLVED': return 'Resuelto';
    case 'REFUND_PENDING':
    case 'REFUND_REQUESTED': return 'Reembolso solicitado';
    case 'REFUNDED': return 'Reembolsado';
    default: return 'Estado no disponible';
  }
}

export function actionLabel(action: ReviewAction): string {
  return action === 'resolve' ? 'Marcar resuelto' : 'Solicitar reembolso';
}

export function doneLabel(action: ReviewAction): string {
  return action === 'resolve' ? 'Marcado como resuelto' : 'Reembolso solicitado';
}

const CURRENCY_SYMBOLS: Record<string, string> = { MXN: '$', USD: 'US$', EUR: '€' };

/** Formateador determinista (los cents son la única fuente de verdad). */
export function formatAmount(cents: number, currency = 'MXN'): string {
  if (!Number.isFinite(cents)) return '—';
  const safe = Math.max(0, Math.trunc(cents));
  const integer = Math.floor(safe / 100);
  const decimals = String(safe % 100).padStart(2, '0');
  const grouped = String(integer).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const code = (currency || 'MXN').toUpperCase();
  const symbol = CURRENCY_SYMBOLS[code];
  return symbol ? `${symbol}${grouped}.${decimals}` : `${grouped}.${decimals} ${code}`;
}

export function formatDate(iso: string): string {
  const timestamp = Date.parse(iso);
  if (!Number.isFinite(timestamp)) return '—';
  return new Intl.DateTimeFormat('es-MX', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(timestamp));
}

export function shortReference(value: string, max = 18): string {
  if (!value) return '—';
  if (value.length <= max) return value;
  return `${value.slice(0, Math.max(1, max - 1))}…`;
}

export function summarizeManualReview(payments: readonly ManualReviewPayment[]): { count: number; totalCents: number } {
  return {
    count: payments.length,
    totalCents: payments.reduce((total, payment) => total + payment.amountCents, 0),
  };
}

export function errorMessageOf(error: unknown, fallback = 'No se pudo completar la acción.'): string {
  if (error instanceof Error && error.message.trim()) return error.message;
  if (typeof error === 'string' && error.trim()) return error;
  if (isRecord(error) && typeof error.message === 'string' && error.message.trim()) return error.message;
  return fallback;
}

/** Máquina de estados de la confirmación en dos pasos de cada fila. */
export type RowPhase =
  | { kind: 'idle' }
  | { kind: 'confirming'; action: ReviewAction }
  | { kind: 'submitting'; action: ReviewAction }
  | { kind: 'done'; action: ReviewAction }
  | { kind: 'error'; action: ReviewAction; message: string };

export type ConfirmationState = Record<string, RowPhase>;

export type ConfirmationEvent =
  | { type: 'ASK'; id: string; action: ReviewAction }
  | { type: 'CANCEL'; id: string }
  | { type: 'SUBMIT'; id: string }
  | { type: 'SUCCESS'; id: string }
  | { type: 'FAILURE'; id: string; message: string }
  | { type: 'RESET'; id: string }
  | { type: 'SYNC'; payments: readonly ManualReviewPayment[] };

export function createConfirmationState(payments: readonly ManualReviewPayment[]): ConfirmationState {
  const state: ConfirmationState = {};
  for (const payment of payments) state[payment.id] = { kind: 'idle' };
  return state;
}

export function reduceConfirmation(state: ConfirmationState, event: ConfirmationEvent): ConfirmationState {
  if (event.type === 'SYNC') {
    const wanted = new Set(event.payments.map(payment => payment.id));
    let changed = false;
    const next: ConfirmationState = {};
    for (const [id, phase] of Object.entries(state)) {
      if (wanted.has(id)) next[id] = phase;
      else changed = true;
    }
    for (const payment of event.payments) {
      if (!(payment.id in next)) {
        next[payment.id] = { kind: 'idle' };
        changed = true;
      }
    }
    return changed ? next : state;
  }
  const current = state[event.id];
  if (!current) return state; // id desconocido: fail closed
  switch (event.type) {
    case 'ASK':
      if (current.kind !== 'idle' && current.kind !== 'error') return state;
      return { ...state, [event.id]: { kind: 'confirming', action: event.action } };
    case 'CANCEL':
      if (current.kind !== 'confirming' && current.kind !== 'error') return state;
      return { ...state, [event.id]: { kind: 'idle' } };
    case 'SUBMIT':
      if (current.kind !== 'confirming') return state;
      return { ...state, [event.id]: { kind: 'submitting', action: current.action } };
    case 'SUCCESS':
      if (current.kind !== 'submitting') return state;
      return { ...state, [event.id]: { kind: 'done', action: current.action } };
    case 'FAILURE':
      if (current.kind !== 'submitting') return state;
      return { ...state, [event.id]: { kind: 'error', action: current.action, message: event.message } };
    case 'RESET':
      return current.kind === 'idle' ? state : { ...state, [event.id]: { kind: 'idle' } };
    default:
      return state;
  }
}

export function isRowBusy(phase: RowPhase | undefined): boolean {
  return phase?.kind === 'submitting' || phase?.kind === 'done';
}
