export const PUSH_PROMPT_ACK_KEY = 'wingslab.restaurant.pushPrompt.v1';

export type PushPromptAcknowledgment = 'accepted' | 'dismissed';
export type PushPermissionState = 'default' | 'granted' | 'denied' | 'unsupported';

type ReadableStorage = Pick<Storage, 'getItem'>;
type WritableStorage = Pick<Storage, 'setItem'>;

function defaultStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function readPushPromptAcknowledgment(
  storage: ReadableStorage | null = defaultStorage(),
): PushPromptAcknowledgment | null {
  if (!storage) return null;
  try {
    const value = storage.getItem(PUSH_PROMPT_ACK_KEY);
    return value === 'accepted' || value === 'dismissed' ? value : null;
  } catch {
    return null;
  }
}

export function savePushPromptAcknowledgment(
  value: PushPromptAcknowledgment,
  storage: WritableStorage | null = defaultStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(PUSH_PROMPT_ACK_KEY, value);
  } catch {
    // El almacenamiento puede estar deshabilitado; el estado en memoria sigue funcionando.
  }
}

/**
 * El modal de activación es una invitación única:
 * - nunca se muestra si el permiso ya está concedido, denegado o hay suscripción;
 * - nunca se repite si el usuario ya aceptó o descartó la invitación;
 * - no se muestra en contextos donde no se puede activar (HTTP o iOS antiguo).
 */
export function shouldShowPushPrompt(params: {
  visible: boolean;
  initialized: boolean;
  subscribed: boolean;
  permission: PushPermissionState;
  acknowledged: PushPromptAcknowledgment | null;
  insecureContext: boolean;
  iosTooOld: boolean;
}): boolean {
  return params.visible
    && params.initialized
    && !params.subscribed
    && params.acknowledged === null
    && params.permission === 'default'
    && !params.insecureContext
    && !params.iosTooOld;
}
