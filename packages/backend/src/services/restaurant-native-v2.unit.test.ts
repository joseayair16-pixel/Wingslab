jest.mock('@sadel/shared', () => ({ finishPushRegistration: jest.fn().mockResolvedValue(true) }));
import { finishPushRegistration } from '@sadel/shared';
import { registerNativePush } from '../../../web-restaurant/src/lib/native';

describe('registro FCM con transporte de sesión', () => {
  afterEach(() => {
    delete (globalThis as any).window;
    jest.clearAllMocks();
  });

  it('usa el transporte y verificador inyectados para v2', async () => {
    const handlers: Record<string, (event: any) => unknown> = {};
    const memory = new Map<string, string>();
    (globalThis as any).window = {
      setTimeout, clearTimeout,
      localStorage: { getItem: (key: string) => memory.get(key) ?? null, setItem: (key: string, value: string) => memory.set(key, value) },
      Capacitor: { Plugins: { PushNotifications: {
        addListener: (event: string, handler: (value: any) => unknown) => { handlers[event] = handler; return { remove() {} }; },
        register() {},
      } } },
    };
    const verifier = () => true;
    const request = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ bindingId: 'binding' }) });
    const pending = registerNativePush('/api', 'token', verifier, request);
    await handlers.registration({ value: 'synthetic-fcm' });
    expect(await pending).toEqual({ ok: true, reason: undefined });
    expect(request).toHaveBeenCalledWith('/notifications/fcm-token', expect.objectContaining({ method: 'POST' }));
    expect(finishPushRegistration).toHaveBeenCalledWith(expect.objectContaining({ isSessionCurrent: verifier, identifier: 'synthetic-fcm' }));
  });
});
