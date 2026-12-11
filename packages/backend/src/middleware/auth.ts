import { UserRole } from '@prisma/client';
import { FastifyReply, FastifyRequest } from 'fastify';
import { prisma } from '../config/database';
import { getOrCreateRequestContext } from '../utils/request-context';
import { verifyAccountSession } from '../services/account-session.service';

type AuthenticatedUser = {
  sub: string;
  phone: string;
  role: UserRole;
  scope?: string;
  sid?: string;
  intent?: string;
};

export async function authenticate(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  try {
    await request.jwtVerify();
  } catch {
    const requestContext = getOrCreateRequestContext(request);
    return reply.status(401).send({
      success: false,
      meta: {
        requestId: requestContext.requestId,
      },
      error: {
        code: 'UNAUTHORIZED',
        message: 'Debes iniciar sesion para continuar.',
      },
    });
  }

  const authenticatedUser = request.user as AuthenticatedUser | undefined;

  // The experimental driver-account token is accepted only by endpoints that
  // explicitly validate its scope and current driver membership. A signed JWT
  // alone must not grant access to the legacy role-based routes.
  if (!authenticatedUser?.sub || authenticatedUser.scope || authenticatedUser.intent) {
    const requestContext = getOrCreateRequestContext(request);
    return reply.status(401).send({
      success: false,
      meta: {
        requestId: requestContext.requestId,
      },
      error: {
        code: 'UNAUTHORIZED',
        message: 'Sesión inválida o expirada.',
      },
    });
  }

  try {
    const dbUser = await prisma.user.findUnique({
      where: { id: authenticatedUser.sub },
      select: { status: true, role: true },
    });
    const status = dbUser?.status ?? null;

    if (dbUser && (dbUser.role !== authenticatedUser.role ||
      ((dbUser.role === UserRole.CUSTOMER || dbUser.role === UserRole.RESTAURANT) &&
        !await verifyAccountSession(authenticatedUser.sid, authenticatedUser.sub)))) {
      const requestContext = getOrCreateRequestContext(request);
      return reply.status(401).send({
        success: false, meta: { requestId: requestContext.requestId },
        error: { code: 'UNAUTHORIZED', message: 'Sesión inválida o expirada.' },
      });
    }

    if (status === null) {
      // El usuario ya no existe en la BD (fue eliminado). La sesión ya no es válida.
      const requestContext = getOrCreateRequestContext(request);
      return reply.status(401).send({
        success: false,
        meta: { requestId: requestContext.requestId },
        error: {
          code: 'UNAUTHORIZED',
          message: 'Tu sesión ya no es válida. Inicia sesión nuevamente.',
        },
      });
    }

    if (status === 'INACTIVE') {
      // Baja lógica: sin acceso a la cuenta. Las cuentas SUSPENDED sí pueden
      // iniciar sesión y consultar su cuenta (perfil, deuda, pagar), pero sus
      // operaciones (pedir, repartir, abrir negocio) quedan bloqueadas en cada
      // ruta con checks específicos.
      const requestContext = getOrCreateRequestContext(request);
      return reply.status(403).send({
        success: false,
        meta: { requestId: requestContext.requestId },
        error: {
          code: 'ACCOUNT_DISABLED',
          message: 'Tu cuenta no se encuentra activa. Contacta al administrador.',
        },
      });
    }
  } catch (error) {
    // La BD falló al verificar el estado (no son credenciales inválidas):
    // 503 para que el cliente lo trate como transitorio y reintente en vez
    // de cerrar la sesión. Un 401 aquí mentiría sobre la validez del token.
    const requestContext = getOrCreateRequestContext(request);
    return reply.status(503).send({
      success: false,
      meta: { requestId: requestContext.requestId },
      error: {
        code: 'AUTH_VALIDATION_ERROR',
        message: 'No se pudo verificar el estado de la cuenta. Intente nuevamente.',
      },
    });
  }
}

export function authorize(allowedRoles: UserRole[]) {
  return async function ensureRole(request: FastifyRequest, reply: FastifyReply): Promise<void> {
    const user = request.user as AuthenticatedUser | undefined;

    if (!user) {
      const requestContext = getOrCreateRequestContext(request);
      return reply.status(401).send({
        success: false,
        meta: { requestId: requestContext.requestId },
        error: {
          code: 'UNAUTHORIZED',
          message: 'No se encontro una sesion valida.',
        },
      });
    }

    if (!allowedRoles.includes(user.role)) {
      const requestContext = getOrCreateRequestContext(request);
      return reply.status(403).send({
        success: false,
        meta: { requestId: requestContext.requestId },
        error: {
          code: 'FORBIDDEN',
          message: 'No tienes permisos para realizar esta accion.',
        },
      });
    }
  };
}

export function getAuthenticatedUser(request: FastifyRequest): AuthenticatedUser {
  return request.user as AuthenticatedUser;
}

export type OptionalAuthenticatedUser = AuthenticatedUser | null;

export async function tryAuthenticate(request: FastifyRequest): Promise<OptionalAuthenticatedUser> {
  let user: AuthenticatedUser | undefined;
  try {
    await request.jwtVerify();
    user = request.user as AuthenticatedUser | undefined;
  } catch {
    return null;
  }
  if (!user?.sub || user.scope || user.intent) return null;
  const dbUser = await prisma.user.findUnique({ where: { id: user.sub }, select: { role: true, status: true } });
  if (!dbUser || dbUser.status === 'INACTIVE' || dbUser.role !== user.role) return null;
  if ((dbUser.role === UserRole.CUSTOMER || dbUser.role === UserRole.RESTAURANT) &&
    !await verifyAccountSession(user.sid, user.sub)) return null;
  return user;
}
