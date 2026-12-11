import { FastifyPluginAsync } from 'fastify';
import type { rotateAccountSession, revokeAccountSession } from '../services/account-session.service';

type Dependencies = {
  rotate: typeof rotateAccountSession;
  revoke: typeof revokeAccountSession;
  /** Must issue an access token bound to both the user and session. */
  signAccessToken: (session: { id: string; userId: string }) => Promise<string>;
};

function credential(body: unknown): string | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const fields = Object.keys(body);
  const token = (body as Record<string, unknown>).refreshToken;
  return fields.length === 1 && fields[0] === 'refreshToken' &&
    typeof token === 'string' && /^[A-Za-z0-9_-]{64}$/.test(token) ? token : null;
}

/** Preparatory plugin; the application must not register it until rollout is ready. */
export function createAccountSessionFutureRoutes(deps: Dependencies): FastifyPluginAsync {
  return async fastify => {
    fastify.post('/refresh', async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      const token = credential(request.body);
      if (!token) return reply.code(400).send({ success: false, error: { code: 'INVALID_PAYLOAD' } });
      try {
        const rotated = await deps.rotate(token);
        if (!rotated) return reply.code(401).send({ success: false, error: { code: 'INVALID_REFRESH_TOKEN' } });
        const accessToken = await deps.signAccessToken({ id: rotated.id, userId: rotated.userId });
        return reply.send({ success: true, data: { token: accessToken, refreshToken: rotated.refreshToken } });
      } catch {
        return reply.code(503).send({ success: false, error: { code: 'SESSION_UNAVAILABLE' } });
      }
    });

    fastify.post('/logout', async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      const token = credential(request.body);
      if (!token) return reply.code(400).send({ success: false, error: { code: 'INVALID_PAYLOAD' } });
      try {
        await deps.revoke(token);
        return reply.send({ success: true });
      } catch {
        return reply.code(503).send({ success: false, error: { code: 'SESSION_UNAVAILABLE' } });
      }
    });
  };
}
