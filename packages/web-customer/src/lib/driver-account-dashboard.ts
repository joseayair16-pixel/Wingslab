import { actOnDriverDelivery, claimDriverDelivery, driverReleaseCapability, releaseDriverDelivery, DriverDeliveryError, getDriverDelivery, listDriverDeliveries, type DriverDeliveryAction, type DriverDeliveryDetail } from './driver-delivery-account';
import { clearDriverSession, driverSessionReplaced, readDriverSession, sameDriverSession, type DriverSession } from './driver-session';
import { extractTokenFromRaw } from './route-optimizer';

export type AccountDashboardState = {
  status: 'loading' | 'ready' | 'error' | 'unauthorized';
  deliveries: DriverDeliveryDetail[];
  message: string;
  claiming: boolean;
  actionBusy: boolean;
  locationMessage?: string;
};

/** Estado aislado: no lee ni escribe entregas o credenciales QR en almacenamiento. */
export class DriverAccountDashboard {
  private state: AccountDashboardState = { status: 'loading', deliveries: [], message: '', claiming: false, actionBusy: false };
  private generation = 0;
  private disposed = false;
  private session: DriverSession | null;
  private locationPending = new Set<string>();
  private needsRefresh = false;

  constructor(private storage: Storage, private update: (state: AccountDashboardState) => void, private onUnauthorized: () => void) {
    this.session = readDriverSession(storage);
  }

  private publish(patch: Partial<AccountDashboardState>) {
    if (this.disposed) return;
    this.state = { ...this.state, ...patch };
    this.update(this.state);
  }

  private currentSession(): DriverSession {
    const current = readDriverSession(this.storage);
    if (!this.session || !current || !sameDriverSession(current, this.session)) {
      throw new DriverDeliveryError('unauthorized', 401, 'Sesión inválida.');
    }
    return current;
  }

  private fail(error: unknown, claim = false) {
    if (this.disposed) return;
    if (driverSessionReplaced(this.storage, this.session)) {
      this.generation++;
      this.session = null;
      this.publish({ status: 'error', deliveries: [], message: 'La sesión cambió. Recarga el panel para verificar la cuenta actual.', claiming: false, actionBusy: false, locationMessage: '' });
      return;
    }
    if (error instanceof DriverDeliveryError && error.kind === 'unauthorized') {
      // No borrar una sesión más nueva abierta durante una solicitud anterior.
      const current = readDriverSession(this.storage);
      if (this.session && current && sameDriverSession(current, this.session)) clearDriverSession(this.storage);
      this.session = null;
      this.generation++;
      this.publish({ status: 'unauthorized', deliveries: [], message: '', claiming: false, actionBusy: false });
      this.onUnauthorized();
      return;
    }
    const message = error instanceof DriverDeliveryError && error.kind === 'unavailable'
      ? 'El servicio de reparto o la entrega no está disponible. Intenta de nuevo más tarde.'
      : error instanceof DriverDeliveryError && error.kind === 'forbidden'
        ? 'El servidor rechazó esta cuenta de reparto. Cierra sesión y vuelve a entrar; si continúa, pide al restaurante que revise el acceso.'
      : error instanceof DriverDeliveryError && error.kind === 'conflict'
        ? 'La entrega cambió o ya no está disponible. Actualiza la lista antes de reintentar.'
        : error instanceof DriverDeliveryError && error.kind === 'invalid-input'
          ? 'El código de reparto no es válido.'
          : claim
            ? 'No se pudo confirmar el reclamo. Consulta la lista antes de volver a intentarlo.'
            : 'No se pudieron consultar las entregas. Comprueba tu conexión e intenta de nuevo.';
    this.publish(claim ? { claiming: false, message } : { status: 'error', deliveries: [], message });
  }

  async refresh(options: { background?: boolean; onNewAssignments?: (count: number) => void } = {}): Promise<void> {
    if (this.state.actionBusy || this.state.claiming || this.disposed || (options.background && (this.needsRefresh || this.state.status === 'loading'))) return;
    const generation = ++this.generation;
    if (!options.background) this.publish({ status: 'loading', deliveries: [], message: '' });
    try {
      const session = this.currentSession();
      const ids = await listDriverDeliveries(session);
      this.currentSession();
      const deliveries = await Promise.all(ids.map(id => getDriverDelivery(session, id)));
      this.currentSession();
      if (!this.disposed && generation === this.generation) {
        const previousIds = new Set(this.state.deliveries.map(delivery => delivery.id));
        const newCount = options.background && this.state.status === 'ready'
          ? deliveries.filter(delivery => !previousIds.has(delivery.id)).length : 0;
        this.needsRefresh = false;
        this.publish({ status: 'ready', deliveries, message: '' });
        if (newCount) options.onNewAssignments?.(newCount);
      }
    } catch (error) {
      if (!this.disposed && generation === this.generation) this.fail(error);
    }
  }

  async claim(raw: string): Promise<boolean> {
    if (this.state.claiming || this.state.actionBusy || this.disposed) return false;
    this.publish({ claiming: true, message: '' });
    try {
      const session = this.currentSession();
      const qr = extractTokenFromRaw(raw);
      await claimDriverDelivery(session, qr);
      this.currentSession();
      if (this.disposed) return false;
      this.publish({ claiming: false });
      await this.refresh();
      return true;
    } catch (error) {
      this.fail(error, true);
      return false;
    }
  }

  async act(id: string, command: DriverDeliveryAction): Promise<boolean> {
    if (this.disposed || this.needsRefresh || this.state.actionBusy || this.state.claiming || this.state.status !== 'ready') return false;
    const delivery = this.state.deliveries.find(item => item.id === id);
    if (!delivery) return false;
    const permitted = command.action === 'start' ? delivery.status === 'READY'
      : command.action === 'arrive' ? delivery.status === 'IN_TRANSIT' && !delivery.driverArrivedAtCustomer
        : command.action === 'location' ? delivery.status === 'IN_TRANSIT'
          : command.action === 'deliver' && delivery.status === 'IN_TRANSIT' && !!delivery.driverArrivedAtCustomer &&
            (delivery.paymentMethod === 'CASH' ? command.cashReceived === true : typeof command.pin === 'string' && !!command.pin);
    if (!permitted) return false;

    // Una respuesta de una consulta anterior no puede reactivar controles obsoletos.
    this.generation++;
    this.publish({ actionBusy: true, message: '' });
    try {
      const session = this.currentSession();
      await actOnDriverDelivery(session, id, command, delivery.claimVersion);
      this.currentSession();
      if (this.disposed) return false;
      this.publish({ actionBusy: false });
      // El listado y detalle son la fuente de verdad; no aplicar cambios optimistas.
      await this.refresh();
      return true;
    } catch (error) {
      if (this.disposed) return false;
      try { this.currentSession(); } catch (sessionError) {
        this.fail(sessionError);
        return false;
      }
      if (error instanceof DriverDeliveryError && error.kind === 'unauthorized') {
        this.fail(error);
        return false;
      }
      const message = error instanceof DriverDeliveryError && error.kind === 'conflict'
        ? 'La entrega cambió. Actualiza la lista antes de volver a intentarlo.'
        : error instanceof DriverDeliveryError && error.kind === 'forbidden'
          ? 'El servidor rechazó esta acción para la cuenta. Actualiza la lista o pide al restaurante que revise el acceso.'
        : error instanceof DriverDeliveryError && error.status === 400
          ? error.message
          : 'No se pudo confirmar la acción. Consulta la lista antes de volver a intentarlo; pudo haberse aplicado.';
      this.needsRefresh = true;
      this.publish({ actionBusy: false, message });
      return false;
    }
  }

  async release(id: string, expectedVersion?: string): Promise<boolean> {
    if (this.disposed || this.needsRefresh || this.state.actionBusy || this.state.claiming || this.state.status !== 'ready') return false;
    const delivery = this.state.deliveries.find(item => item.id === id);
    if (!delivery?.claimVersion || (expectedVersion && delivery.claimVersion !== expectedVersion) || !['PREPARING', 'READY'].includes(delivery.status)) return false;
    this.generation++;
    this.publish({ actionBusy: true, message: '' });
    try {
      const session = this.currentSession();
      if (!await driverReleaseCapability(session)) throw new DriverDeliveryError('unavailable', 503, 'No disponible.');
      this.currentSession();
      await releaseDriverDelivery(session, id, delivery.claimVersion);
      this.currentSession();
      if (this.disposed) return false;
      this.publish({ actionBusy: false });
      await this.refresh();
      return true;
    } catch (error) {
      if (this.disposed) return false;
      try { this.currentSession(); } catch (sessionError) { this.fail(sessionError); return false; }
      if (error instanceof DriverDeliveryError && error.kind === 'unauthorized') { this.fail(error); return false; }
      this.needsRefresh = true;
      this.publish({ actionBusy: false, message: 'No se pudo confirmar la liberación. Actualiza la lista antes de reintentar; pudo haberse aplicado.' });
      return false;
    }
  }

  /** Seguimiento en memoria: nunca usa rutas públicas ni persiste coordenadas. */
  async sendLocation(id: string, coords: [number, number]): Promise<boolean> {
    if (this.disposed || this.state.status !== 'ready' || this.state.actionBusy || this.locationPending.has(id) ||
        !this.state.deliveries.some(item => item.id === id && item.status === 'IN_TRANSIT')) return false;
    this.locationPending.add(id);
    const generation = this.generation;
    try {
      const session = this.currentSession();
      const delivery = this.state.deliveries.find(item => item.id === id)!;
      await actOnDriverDelivery(session, id, { action: 'location', coords }, delivery.claimVersion);
      this.currentSession();
      if (this.state.locationMessage) this.publish({ locationMessage: '' });
      return !this.disposed;
    } catch (error) {
      if (!this.disposed) {
        if (error instanceof DriverDeliveryError && error.kind === 'unauthorized') this.fail(error);
        else if (generation !== this.generation) return false;
        else if (error instanceof DriverDeliveryError && error.kind === 'conflict') {
          this.generation++;
          this.publish({ status: 'error', deliveries: [], message: 'El reparto cambió. Actualiza la lista para continuar.' });
        } else this.publish({ locationMessage: 'No se pudo compartir la ubicación. Comprueba la conexión.' });
      }
      return false;
    } finally {
      this.locationPending.delete(id);
    }
  }

  dispose() {
    this.disposed = true;
    this.generation++;
  }
}
