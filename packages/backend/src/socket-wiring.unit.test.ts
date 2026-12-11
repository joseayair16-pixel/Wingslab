import { buildApp } from './app';
import * as sockets from './services/socket.service';
import * as sessions from './services/account-session.service';

describe('account socket wiring', () => {
  it('forwards signed session claims and checks the matching account session', async () => {
    const setup = jest.spyOn(sockets, 'setupSocketIO').mockImplementation(() => {});
    const verifySession = jest.spyOn(sessions, 'verifySocketAccountSession').mockResolvedValue(true);
    const app = await buildApp({ enableRateLimit: false, enableSocketIO: true, enableJobs: false });
    try {
      const [, verify, options] = setup.mock.calls[0];
      const token = app.jwt.sign({ sub: 'u1', role: 'CUSTOMER', sid: 'session-id' }, { expiresIn: 60 });
      const auth = verify!(token)!;
      expect(auth).toEqual(expect.objectContaining({ sub: 'u1', sid: 'session-id', exp: expect.any(Number) }));
      expect(await options!.checkSession(auth)).toBe('valid');
      expect(verifySession).toHaveBeenCalledWith('session-id', 'u1', 'CUSTOMER');
      verifySession.mockResolvedValueOnce(false);
      expect(await options!.checkSession(auth)).toBe('invalid');
      verifySession.mockRejectedValueOnce(new Error('database unavailable'));
      await expect(options!.checkSession(auth)).rejects.toThrow('database unavailable');
      verifySession.mockClear();
      // Legacy access tokens sin `sid` ya no se admiten: la verificación se
      // ejecuta y devuelve inválido salvo que exista una sesión real.
      verifySession.mockResolvedValueOnce(false);
      expect(await options!.checkSession({ sub: 'u1', role: 'CUSTOMER' })).toBe('invalid');
      expect(verifySession).toHaveBeenCalledWith(undefined, 'u1', 'CUSTOMER');
      verifySession.mockResolvedValueOnce(false);
      expect(await options!.checkSession({ sub: 'u1', role: 'CUSTOMER', sid: null })).toBe('invalid');
      expect(verifySession).toHaveBeenCalledWith(null, 'u1', 'CUSTOMER');
      expect(options!.intervalMs).toBe(30_000);
    } finally {
      await app.close();
      jest.restoreAllMocks();
    }
  });
});
