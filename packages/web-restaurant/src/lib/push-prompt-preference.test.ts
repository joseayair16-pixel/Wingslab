import {
  PUSH_PROMPT_ACK_KEY,
  readPushPromptAcknowledgment,
  savePushPromptAcknowledgment,
  shouldShowPushPrompt,
} from './push-prompt-preference';

describe('preferencia del modal de notificaciones', () => {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
  };

  beforeEach(() => values.clear());

  it('inicia sin reconocimiento cuando no hay valor guardado', () => {
    expect(readPushPromptAcknowledgment(storage)).toBeNull();
  });

  it('persiste y lee aceptación o descarte', () => {
    savePushPromptAcknowledgment('accepted', storage);
    expect(values.get(PUSH_PROMPT_ACK_KEY)).toBe('accepted');
    expect(readPushPromptAcknowledgment(storage)).toBe('accepted');

    savePushPromptAcknowledgment('dismissed', storage);
    expect(readPushPromptAcknowledgment(storage)).toBe('dismissed');
  });

  it('ignora valores corruptos o desconocidos', () => {
    values.set(PUSH_PROMPT_ACK_KEY, '{invalido');
    expect(readPushPromptAcknowledgment(storage)).toBeNull();
    values.set(PUSH_PROMPT_ACK_KEY, 'maybe');
    expect(readPushPromptAcknowledgment(storage)).toBeNull();
  });

  it('tolera almacenamiento ausente o que lanza errores', () => {
    const broken = {
      getItem: () => { throw new Error('bloqueado'); },
      setItem: () => { throw new Error('bloqueado'); },
    };
    expect(readPushPromptAcknowledgment(broken)).toBeNull();
    expect(() => savePushPromptAcknowledgment('accepted', broken)).not.toThrow();
    expect(readPushPromptAcknowledgment(null)).toBeNull();
    expect(() => savePushPromptAcknowledgment('accepted', null)).not.toThrow();
  });

  const base = {
    visible: true,
    initialized: true,
    subscribed: false,
    permission: 'default' as const,
    acknowledged: null,
    insecureContext: false,
    iosTooOld: false,
  };

  it('solo muestra el modal cuando el permiso aún está pendiente y no hay reconocimiento', () => {
    expect(shouldShowPushPrompt(base)).toBe(true);
  });

  it.each([
    ['permiso concedido', { permission: 'granted' as const }],
    ['permiso denegado', { permission: 'denied' as const }],
    ['navegador sin soporte', { permission: 'unsupported' as const }],
    ['ya suscrito', { subscribed: true }],
    ['ya aceptó', { acknowledged: 'accepted' as const }],
    ['ya descartó', { acknowledged: 'dismissed' as const }],
    ['sin sesión visible', { visible: false }],
    ['aún inicializando', { initialized: false }],
    ['contexto inseguro', { insecureContext: true }],
    ['iOS demasiado antiguo', { iosTooOld: true }],
  ])('no lo muestra con %s', (_label, overrides) => {
    expect(shouldShowPushPrompt({ ...base, ...overrides })).toBe(false);
  });
});
