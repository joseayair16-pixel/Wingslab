import {
  actionLabel, availableActions, createConfirmationState, doneLabel, errorMessageOf,
  MANUAL_REVIEW_ENDPOINTS, formatAmount, formatDate, isRowBusy,
  normalizeManualReviewList, normalizeManualReviewPayment, parseManualReviewPage,
  parseManualReviewResponse, parseResolveResponse, reduceConfirmation, shortReference, stateLabel,
  summarizeManualReview, type ConfirmationState, type ManualReviewPayment,
} from './manual-review';

const rawPayment = (overrides: Record<string, unknown> = {}) => ({
  id: 'intent-1',
  amountCents: 15450,
  currency: 'MXN',
  createdAt: '2026-12-13T10:30:00.000Z',
  state: 'MANUAL_REVIEW',
  providerOrderId: 'provider-123456789',
  declineReason: 'SCHEDULED_TIME_ELAPSED',
  ...overrides,
});

describe('contrato esperado de la bandeja de revisión de pagos', () => {
  it('documenta las rutas acordadas sin inventar una de reembolso', () => {
    expect(MANUAL_REVIEW_ENDPOINTS.list).toBe('/restaurant-panel/pagos-en-revision');
    expect(MANUAL_REVIEW_ENDPOINTS.resolve('a/b')).toBe('/restaurant-panel/pagos-en-revision/a%2Fb/resolver');
    expect(Object.keys(MANUAL_REVIEW_ENDPOINTS)).toEqual(['list', 'resolve']);
  });
});

describe('normalización de pagos', () => {
  it('conserva fecha, importe y referencia de un pago válido', () => {
    expect(normalizeManualReviewPayment(rawPayment())).toEqual({
      id: 'intent-1',
      reference: 'provider-123456789',
      amountCents: 15450,
      currency: 'MXN',
      createdAt: '2026-12-13T10:30:00.000Z',
      state: 'MANUAL_REVIEW',
      reason: 'SCHEDULED_TIME_ELAPSED',
      providerOrderId: 'provider-123456789',
    });
  });

  it('usa el id como referencia cuando no hay providerOrderId', () => {
    const payment = normalizeManualReviewPayment(rawPayment({ providerOrderId: null, reference: undefined }));
    expect(payment?.reference).toBe('intent-1');
  });

  it('rechaza datos incompletos, importes inválidos y fechas imposibles', () => {
    expect(normalizeManualReviewPayment(null)).toBeNull();
    expect(normalizeManualReviewPayment('pago')).toBeNull();
    expect(normalizeManualReviewPayment(rawPayment({ id: '   ' }))).toBeNull();
    expect(normalizeManualReviewPayment(rawPayment({ amountCents: -1 }))).toBeNull();
    expect(normalizeManualReviewPayment(rawPayment({ amountCents: 1.5 }))).toBeNull();
    expect(normalizeManualReviewPayment(rawPayment({ amountCents: Number.NaN }))).toBeNull();
    expect(normalizeManualReviewPayment(rawPayment({ createdAt: 'no-es-fecha' }))).toBeNull();
  });

  it('un estado ausente nunca habilita acciones (fail closed)', () => {
    const payment = normalizeManualReviewPayment(rawPayment({ state: undefined }));
    expect(payment?.state).toBe('UNKNOWN');
    expect(availableActions(payment!.state)).toEqual([]);
  });

  it('acepta importes en cadena de enteros y normaliza la moneda', () => {
    const payment = normalizeManualReviewPayment(rawPayment({ amountCents: '900', currency: 'usd' }));
    expect(payment?.amountCents).toBe(900);
    expect(payment?.currency).toBe('USD');
  });

  it('acepta el alias intentId y un estado asumido solo si se declara', () => {
    const { id: _id, ...withoutId } = rawPayment();
    const payment = normalizeManualReviewPayment({ ...withoutId, intentId: 'intent-9', state: undefined, providerOrderId: null });
    expect(payment?.id).toBe('intent-9');
    expect(payment?.state).toBe('UNKNOWN');
    expect(availableActions(payment!.state)).toEqual([]);
    const assumed = normalizeManualReviewPayment({ ...withoutId, intentId: 'intent-9', state: undefined }, { assumedState: 'MANUAL_REVIEW' });
    expect(assumed?.state).toBe('MANUAL_REVIEW');
    expect(availableActions(assumed!.state)).toEqual(['resolve', 'refund']);
  });
});

describe('parseo de la respuesta del GET', () => {
  const expected: ManualReviewPayment[] = [normalizeManualReviewPayment(rawPayment())!];

  it('acepta el envelope { data: { items } }, { data: [] }, { items } y un array', () => {
    expect(parseManualReviewResponse({ success: true, data: { items: [rawPayment()] } })).toEqual(expected);
    expect(parseManualReviewResponse({ success: true, data: [rawPayment()] })).toEqual(expected);
    expect(parseManualReviewResponse({ items: [rawPayment()] })).toEqual(expected);
    expect(parseManualReviewResponse([rawPayment()])).toEqual(expected);
  });

  it('devuelve lista vacía ante formas desconocidas o items inválidos', () => {
    expect(parseManualReviewResponse(undefined)).toEqual([]);
    expect(parseManualReviewResponse(null)).toEqual([]);
    expect(parseManualReviewResponse({ data: null })).toEqual([]);
    expect(parseManualReviewResponse({ data: { items: 'no-array' } })).toEqual([]);
    expect(parseManualReviewResponse([null, 'pago', rawPayment({ id: '' })])).toEqual([]);
  });

  it('normaliza una respuesta sin state ni reference cuando el adaptador lo declara', () => {
    const backendLike = {
      success: true,
      data: [{
        intentId: '11111111-2222-3333-4444-555555555555',
        customerId: 'cliente-1',
        amountCents: 7800,
        providerOrderId: 'prov-987',
        declineReason: 'SCHEDULED_TIME_ELAPSED',
        createdAt: '2026-12-13T10:30:00.000Z',
      }],
    };
    expect(parseManualReviewResponse(backendLike)).toEqual([expect.objectContaining({ state: 'UNKNOWN' })]);
    expect(parseManualReviewResponse(backendLike, { assumedState: 'MANUAL_REVIEW' })).toEqual([expect.objectContaining({
      id: '11111111-2222-3333-4444-555555555555',
      reference: 'prov-987',
      amountCents: 7800,
      state: 'MANUAL_REVIEW',
    })]);
  });

  it('descarta duplicados por id y conserva el orden', () => {
    const list = normalizeManualReviewList([
      rawPayment(),
      rawPayment({ id: 'intent-2' }),
      rawPayment({ id: 'intent-1', amountCents: 1 }),
    ]);
    expect(list.map(payment => payment.id)).toEqual(['intent-1', 'intent-2']);
    expect(list[0].amountCents).toBe(15450);
  });

  it('acepta ambos shapes paginados y conserva un cursor válido (fail closed)', () => {
    const paginated = { success: true, data: { items: [rawPayment()], nextCursor: 'cursor-opaco' } };
    expect(parseManualReviewPage(paginated)).toEqual({ items: expected, nextCursor: 'cursor-opaco' });
    expect(parseManualReviewPage({ items: [rawPayment()], nextCursor: 'otro-cursor' })).toEqual({
      items: expected, nextCursor: 'otro-cursor',
    });
    // El array legacy sigue siendo legible y no inventa cursor.
    expect(parseManualReviewPage({ success: true, data: [rawPayment()] })).toEqual({
      items: expected, nextCursor: null,
    });
    expect(parseManualReviewPage([rawPayment()])).toEqual({ items: expected, nextCursor: null });
    // parseManualReviewResponse sigue devolviendo solo la lista en los cuatro casos.
    expect(parseManualReviewResponse(paginated)).toEqual(expected);
    expect(parseManualReviewResponse({ items: [rawPayment()], nextCursor: 'x' })).toEqual(expected);
  });

  it('nunca confía en un cursor ausente, vacío, no string o huérfano de items', () => {
    expect(parseManualReviewPage({ data: { items: [], nextCursor: '   ' } }).nextCursor).toBeNull();
    expect(parseManualReviewPage({ data: { items: [], nextCursor: 123 } }).nextCursor).toBeNull();
    expect(parseManualReviewPage({ items: [], nextCursor: { valor: 'x' } }).nextCursor).toBeNull();
    expect(parseManualReviewPage({ success: true, nextCursor: 'x', data: { items: [] } }).nextCursor).toBeNull();
    expect(parseManualReviewPage({ success: true, data: { nextCursor: 'x' } })).toEqual({ items: [], nextCursor: null });
    expect(parseManualReviewPage({ data: { items: 'no-array', nextCursor: 'x' } })).toEqual({ items: [], nextCursor: null });
    expect(parseManualReviewPage(null)).toEqual({ items: [], nextCursor: null });
  });

  it('mantienen fail closed con items inválidos en cualquier shape paginado', () => {
    const malformed = { success: true, data: { items: [null, 'pago', rawPayment({ id: '' })], nextCursor: 'x' } };
    expect(parseManualReviewPage(malformed)).toEqual({ items: [], nextCursor: 'x' });
    const withoutState = { success: true, data: { items: [{ intentId: 'i-1', amountCents: 100, createdAt: '2026-12-13T10:30:00Z' }], nextCursor: 'x' } };
    expect(parseManualReviewPage(withoutState).items[0].state).toBe('UNKNOWN');
    expect(availableActions(parseManualReviewPage(withoutState).items[0].state)).toEqual([]);
  });

  it('lee el nuevo estado de la respuesta del POST de resolución', () => {
    expect(parseResolveResponse({ success: true, data: { state: 'RESOLVED' } })).toBe('RESOLVED');
    expect(parseResolveResponse({ state: 'RESOLVED' })).toBe('RESOLVED');
    expect(parseResolveResponse({ data: {} })).toBeNull();
    expect(parseResolveResponse(null)).toBeNull();
  });
});

describe('acciones por estado', () => {
  it('solo el estado MANUAL_REVIEW permite decidir', () => {
    expect(availableActions('MANUAL_REVIEW')).toEqual(['resolve', 'refund']);
    for (const state of ['RESOLVED', 'REFUND_REQUESTED', 'REFUNDED', 'UNKNOWN', '', 'MANUAL_REVIEW ']) {
      expect(availableActions(state)).toEqual([]);
    }
  });

  it('etiquetas claras para estados y acciones', () => {
    expect(stateLabel('MANUAL_REVIEW')).toBe('En revisión');
    expect(stateLabel('REFUND_REQUESTED')).toBe('Reembolso solicitado');
    expect(stateLabel('OTRO')).toBe('Estado no disponible');
    expect(actionLabel('resolve')).toBe('Marcar resuelto');
    expect(actionLabel('refund')).toBe('Solicitar reembolso');
    expect(doneLabel('resolve')).toBe('Marcado como resuelto');
    expect(doneLabel('refund')).toBe('Reembolso solicitado');
  });
});

describe('formato y resumen', () => {
  it('formatea importes desde cents sin depender del ICU', () => {
    expect(formatAmount(0)).toBe('$0.00');
    expect(formatAmount(5)).toBe('$0.05');
    expect(formatAmount(123456, 'MXN')).toBe('$1,234.56');
    expect(formatAmount(500, 'USD')).toBe('US$5.00');
    expect(formatAmount(999, 'XXX')).toBe('9.99 XXX');
    expect(formatAmount(Number.NaN)).toBe('—');
    expect(formatAmount(-50)).toBe('$0.00');
  });

  it('formatea fechas y referencias con fallbacks', () => {
    expect(formatDate('no-es-fecha')).toBe('—');
    expect(formatDate('2026-12-13T10:30:00.000Z')).toContain('2026');
    expect(shortReference('ABC-123456789012345678', 10)).toBe('ABC-12345…');
    expect(shortReference('ABC-123', 10)).toBe('ABC-123');
    expect(shortReference('')).toBe('—');
  });

  it('resume conteo y total en cents', () => {
    const payments = [normalizeManualReviewPayment(rawPayment())!, normalizeManualReviewPayment(rawPayment({ id: 'i2', amountCents: 550 }))!];
    expect(summarizeManualReview(payments)).toEqual({ count: 2, totalCents: 16000 });
    expect(summarizeManualReview([])).toEqual({ count: 0, totalCents: 0 });
  });

  it('extrae mensajes de error sin confiar en el tipo', () => {
    expect(errorMessageOf(new Error('Falló el servidor'))).toBe('Falló el servidor');
    expect(errorMessageOf('Sin conexión')).toBe('Sin conexión');
    expect(errorMessageOf({ message: 'Conflicto' })).toBe('Conflicto');
    expect(errorMessageOf(null, 'Fallback')).toBe('Fallback');
    expect(errorMessageOf({})).toBe('No se pudo completar la acción.');
  });
});

describe('confirmación en dos pasos', () => {
  const payments = [normalizeManualReviewPayment(rawPayment())!, normalizeManualReviewPayment(rawPayment({ id: 'intent-2' }))!];
  const initial = createConfirmationState(payments);

  it('inicia en idle y nunca crea estados para ids desconocidos', () => {
    expect(initial).toEqual({ 'intent-1': { kind: 'idle' }, 'intent-2': { kind: 'idle' } });
    expect(reduceConfirmation(initial, { type: 'ASK', id: 'inexistente', action: 'resolve' })).toBe(initial);
    expect(isRowBusy(undefined)).toBe(false);
  });

  it('pide confirmación, permite cancelar y vuelve a idle', () => {
    const confirming = reduceConfirmation(initial, { type: 'ASK', id: 'intent-1', action: 'refund' });
    expect(confirming['intent-1']).toEqual({ kind: 'confirming', action: 'refund' });
    expect(reduceConfirmation(confirming, { type: 'CANCEL', id: 'intent-1' })['intent-1']).toEqual({ kind: 'idle' });
  });

  it('confirma, marca ocupado y registra el éxito con la acción correcta', () => {
    const confirming = reduceConfirmation(initial, { type: 'ASK', id: 'intent-1', action: 'resolve' });
    const submitting = reduceConfirmation(confirming, { type: 'SUBMIT', id: 'intent-1' });
    expect(submitting['intent-1']).toEqual({ kind: 'submitting', action: 'resolve' });
    expect(isRowBusy(submitting['intent-1'])).toBe(true);
    const done = reduceConfirmation(submitting, { type: 'SUCCESS', id: 'intent-1' });
    expect(done['intent-1']).toEqual({ kind: 'done', action: 'resolve' });
    expect(isRowBusy(done['intent-1'])).toBe(true);
  });

  it('no permite enviar dos veces ni cambiar de acción mientras se procesa', () => {
    const confirming = reduceConfirmation(initial, { type: 'ASK', id: 'intent-1', action: 'resolve' });
    const submitting = reduceConfirmation(confirming, { type: 'SUBMIT', id: 'intent-1' });
    expect(reduceConfirmation(submitting, { type: 'SUBMIT', id: 'intent-1' })).toBe(submitting);
    expect(reduceConfirmation(submitting, { type: 'ASK', id: 'intent-1', action: 'refund' })).toBe(submitting);
  });

  it('registra fallos, permite reintentar y limpia el error', () => {
    const confirming = reduceConfirmation(initial, { type: 'ASK', id: 'intent-1', action: 'refund' });
    const submitting = reduceConfirmation(confirming, { type: 'SUBMIT', id: 'intent-1' });
    const failed: ConfirmationState = reduceConfirmation(submitting, { type: 'FAILURE', id: 'intent-1', message: 'Sin conexión' });
    expect(failed['intent-1']).toEqual({ kind: 'error', action: 'refund', message: 'Sin conexión' });
    expect(isRowBusy(failed['intent-1'])).toBe(false);
    expect(reduceConfirmation(failed, { type: 'ASK', id: 'intent-1', action: 'refund' })['intent-1']).toEqual({ kind: 'confirming', action: 'refund' });
    expect(reduceConfirmation(failed, { type: 'CANCEL', id: 'intent-1' })['intent-1']).toEqual({ kind: 'idle' });
    expect(reduceConfirmation(failed, { type: 'RESET', id: 'intent-1' })['intent-1']).toEqual({ kind: 'idle' });
  });

  it('sincroniza la lista recargada sin perder filas en curso y sin estados huérfanos', () => {
    const confirming = reduceConfirmation(initial, { type: 'ASK', id: 'intent-1', action: 'resolve' });
    const synced = reduceConfirmation(confirming, { type: 'SYNC', payments });
    expect(synced).toBe(confirming);
    const reduced = reduceConfirmation(confirming, { type: 'SYNC', payments: [payments[0]] });
    expect(reduced).toEqual({ 'intent-1': { kind: 'confirming', action: 'resolve' } });
    const added = reduceConfirmation(reduced, { type: 'SYNC', payments: [...payments, normalizeManualReviewPayment(rawPayment({ id: 'intent-3' }))!] });
    expect(added['intent-3']).toEqual({ kind: 'idle' });
  });
});
