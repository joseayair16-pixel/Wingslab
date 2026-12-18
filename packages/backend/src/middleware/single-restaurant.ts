import type { FastifyInstance } from 'fastify';
import { prisma } from '../config/database';
import { assertRestaurantId, businessPrincipalAllowed, RESTAURANT_ID } from '../config/single-restaurant';
import { AppError } from '../errors/app-error';

export function marketplaceRouteBlocked(path: string): boolean {
  return /^\/(admin(?:\/|$)|driver-panel(?:\/|$)|restaurant\/featured(?:\/|$))/.test(path) ||
    path === '/auth/driver-login' || /^\/restaurant-panel\/repartidores(?:\/|$)/.test(path) ||
    /^\/restaurant-panel\/pedidos\/[^/]+\/repartidor$/.test(path) ||
    ['/restaurantes', '/store-categories', '/public/solicitudes', '/public/featured', '/public/ofertas',
      '/public/billboards', '/public/promotions', '/public/zonas-activas', '/auth/admin-login'].includes(path) ||
    /^\/restaurant-panel\/(?:facturacion|soporte-red|pedidos-apoyo)(?:\/|$)/.test(path) ||
    /\/(?:solicitar-apoyo|aceptar-apoyo|rechazar-apoyo|asignar-repartidor|buscar-repartidor|notificar-repartidores)$/.test(path);
}

function isDriverDeliveryRoute(method: string, path: string): boolean {
  return (method === 'POST' && (path === '/wingslab/driver/delivery/claim' ||
    /^\/wingslab\/driver\/delivery\/orders\/[^/]+\/claim$/.test(path) ||
    /^\/wingslab\/driver\/delivery\/orders\/[^/]+\/(?:start|arrive|location|deliver|release)$/.test(path))) ||
    (method === 'POST' && path === '/notifications/subscribe') ||
    (method === 'GET' && (path === '/wingslab/driver/delivery/available' || path === '/wingslab/driver/delivery/count-today' ||
      path === '/wingslab/driver/delivery/history' || path === '/wingslab/driver/delivery/release-capability' ||
      path === '/wingslab/driver/delivery/history/summary' ||
      /^\/wingslab\/driver\/delivery\/orders(?:\/[^/]+)?$/.test(path)));
}

export function registerSingleRestaurantBoundary(app: FastifyInstance): void {
  app.addHook('preHandler', async (request) => {
    const path = request.url.split('?')[0];
    if (marketplaceRouteBlocked(path)) throw new AppError(404, 'FEATURE_NOT_AVAILABLE', 'Esta función no forma parte de WingsLab.');
    if (path.startsWith('/restaurantes/')) assertRestaurantId((request.params as any)?.id);
    // Check before any handler uses a relation identifier. Missing ID is allowed:
    // the authoritative identity comes from server configuration.
    const assignmentBody = request.method === 'POST' &&
      /^\/wingslab\/restaurant\/delivery\/orders\/[^/]+\/(?:assign|reassign)$/.test(path);
    const visit = async (value: any, allowDriverId = false): Promise<void> => {
      if (!value || typeof value !== 'object') return;
      if (Array.isArray(value)) { for (const item of value) await visit(item); return; }
      if ('restaurantId' in value) assertRestaurantId(value.restaurantId);
      if (value.hasOwnDelivery === false || value.supportsNetworkDelivery === true || value.supportRestaurantId ||
          (value.driverId && !allowDriverId)) {
        throw new AppError(403, 'OWN_DELIVERY_REQUIRED', 'Solo se admite reparto propio de WingsLab.');
      }
      for (const [key, val] of Object.entries(value)) {
        if ((key === 'productId' || key === 'categoryId') && typeof val === 'string') {
          const model = key === 'productId' ? prisma.product : prisma.menuCategory;
          const row = await (model as any).findFirst({ where: { id: val, restaurantId: RESTAURANT_ID }, select: { id: true } });
          if (!row) throw new AppError(403, 'BUSINESS_SCOPE_VIOLATION', 'Producto o categoría ajenos a WingsLab.');
        }
        await visit(val);
      }
    };
    await visit(request.query);
    await visit(request.body, assignmentBody);
    // Los endpoints de autenticación usan tokens de flujo (register_confirm,
    // password_reset) que no representan un principal de WingsLab todavía: se
    // validan en su propio handler. Aplicar el scope aquí bloquearía el registro.
    if (request.headers.authorization && !path.startsWith('/auth/')) {
      let auth: { sub: string; role: string; scope?: unknown } | undefined;
      try { auth = await request.jwtVerify<{ sub: string; role: string; scope?: unknown }>(); } catch { return; } // Existing authentication handles invalid credentials.
      if (auth && !await businessPrincipalAllowed(prisma, auth, isDriverDeliveryRoute(request.method, path))) throw new AppError(403, 'BUSINESS_SCOPE_VIOLATION', 'Sesión no autorizada para WingsLab.');
    }
  });
}
