import {
  CUSTOMER_PUSH_PROMPT_SNOOZE_KEY,
  CUSTOMER_PUSH_PROMPT_SNOOZE_MS,
  clearCustomerPushPromptSnooze,
  isCustomerPushPromptPath,
  readCustomerPushPromptSnooze,
  shouldShowCustomerPushPrompt,
  snoozeCustomerPushPrompt,
} from './pushPrompt';

function memoryStorage(initial: Record<string, string> = {}) {
  const values = { ...initial };
  return {
    getItem: (key: string) => (key in values ? values[key] : null),
    setItem: (key: string, value: string) => { values[key] = value; },
    removeItem: (key: string) => { delete values[key]; },
  };
}

describe('modal proactivo de notificaciones del comensal', () => {
  const base = {
    hasCustomerSession: true,
    ready: true,
    subscribed: false,
    supported: true,
    pathname: '/restaurantes/wingslab',
    blockedByOtherDialog: false,
    snoozedUntil: 0,
    now: 100_000,
  };

  it('se muestra a un cliente con sesión cuando no tiene notificaciones activas', () => {
    expect(shouldShowCustomerPushPrompt(base)).toBe(true);
  });

  it('no se muestra mientras reconcilia, ya está suscrito o no hay sesión de cliente', () => {
    expect(shouldShowCustomerPushPrompt({ ...base, ready: false })).toBe(false);
    expect(shouldShowCustomerPushPrompt({ ...base, subscribed: true })).toBe(false);
    expect(shouldShowCustomerPushPrompt({ ...base, hasCustomerSession: false })).toBe(false);
  });

  it('no se encima de otro diálogo ni aparece en rutas de reparto o legales', () => {
    expect(shouldShowCustomerPushPrompt({ ...base, blockedByOtherDialog: true })).toBe(false);
    for (const pathname of ['/reparto', '/reparto/ver/token', '/terminos', '/privacidad']) {
      expect(isCustomerPushPromptPath(pathname)).toBe(false);
      expect(shouldShowCustomerPushPrompt({ ...base, pathname })).toBe(false);
    }
    expect(isCustomerPushPromptPath('/cuenta')).toBe(true);
  });

  it('respeta el “Más tarde” por 30 minutos y lo asocia al usuario', () => {
    const storage = memoryStorage();
    const until = snoozeCustomerPushPrompt(storage, 'user-1', 100_000);
    expect(until).toBe(100_000 + CUSTOMER_PUSH_PROMPT_SNOOZE_MS);
    expect(readCustomerPushPromptSnooze(storage, 'user-1', 100_000)).toBe(until);
    expect(readCustomerPushPromptSnooze(storage, 'user-2', 100_000)).toBe(0);
    expect(readCustomerPushPromptSnooze(storage, 'user-1', until)).toBe(0);
    expect(shouldShowCustomerPushPrompt({ ...base, snoozedUntil: until })).toBe(false);
    clearCustomerPushPromptSnooze(storage);
    expect(storage.getItem(CUSTOMER_PUSH_PROMPT_SNOOZE_KEY)).toBeNull();
  });
});
