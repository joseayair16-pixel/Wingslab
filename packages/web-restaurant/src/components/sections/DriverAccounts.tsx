'use client';

import { ApiRequestError, getRequestErrorMessage } from '@sadel/shared';
import { useRestaurantRequestJson } from '../../lib/restaurant-authenticated-context';
import { Bike, Check, ChevronLeft, ChevronRight, Clock, Eye, EyeOff, PackageCheck, Plus, RefreshCw, ShieldCheck, UserCheck, UserPlus, Users, UserX, WifiOff, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import styles from './DriverAccounts.module.css';

type Driver = {
  id: string;
  status: string;
  availability?: 'AVAILABLE' | 'BUSY' | 'OFFLINE';
  createdAt?: string;
  deliveriesConfirmed?: number;
  lastDeliveryAt?: string | null;
  user: { name: string; lastName: string | null; email: string | null; phone: string | null; status: string };
};

type Response<T> = { success: true; data: T };
type Delivery = { id: string; reference: string; dailyCounter: number | null; confirmedAt: string };
type DeliveryPage = { deliveries: Delivery[]; nextCursor: string | null };
type HistoryPage = { deliveries: Delivery[]; nextCursor: string | null };
const path = '/wingslab/restaurant/drivers';
const emptyForm = { name: '', lastName: '', phone: '', password: '' };
const availabilityLabels = { AVAILABLE: 'Disponible', BUSY: 'En reparto', OFFLINE: 'Sin conexión' } as const;
const formatDateTime = (value: string) => new Intl.DateTimeFormat('es-MX', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'America/Mexico_City' }).format(new Date(value));
const formatHistoryDate = (value: string) => new Intl.DateTimeFormat('es-MX', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Mexico_City' }).format(new Date(value));

export function DriverAccounts({ apiBase, token }: { apiBase: string; token: string }) {
  const requestJson = useRestaurantRequestJson();
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [form, setForm] = useState(emptyForm);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [notice, setNotice] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [created, setCreated] = useState(false);
  const [selected, setSelected] = useState<Driver | null>(null);
  const [editForm, setEditForm] = useState({ name: '', lastName: '', phone: '' });
  const [editError, setEditError] = useState('');
  const [uncertain, setUncertain] = useState(false);
  const [historyPages, setHistoryPages] = useState<Array<HistoryPage | undefined>>([]);
  const [historyPage, setHistoryPage] = useState(0);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const historyRequest = useRef(0);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const successRef = useRef<HTMLDialogElement>(null);
  const detailRef = useRef<HTMLDialogElement>(null);
  const historyRef = useRef<HTMLDialogElement>(null);
  const loadingRef = useRef(false);

  function openCreate() {
    setError('');
    setNotice('');
    setModalOpen(true);
    dialogRef.current?.showModal();
  }

  const load = useCallback(async () => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    setLoading(true);
    setLoadError('');
    try {
      const result = await requestJson<Response<Driver[]>>({ apiBase, path, token });
      setDrivers(result.data);
    } catch (e) {
      setLoadError(getRequestErrorMessage(e, 'No se pudo cargar la lista de repartidores.'));
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  }, [apiBase, token, requestJson]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!created) return;
    const dialog = successRef.current;
    dialog?.showModal();
    const timer = window.setTimeout(() => {
      dialog?.close();
      setCreated(false);
    }, 2000);
    return () => { window.clearTimeout(timer); if (dialog?.open) dialog.close(); };
  }, [created]);
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible' && !busy && !modalOpen && !selected) void load();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [load, busy, modalOpen, selected]);

  const loadHistoryPage = useCallback(async (driverId: string, pageIndex: number, cursor?: string) => {
    const requestId = ++historyRequest.current;
    setHistoryLoading(true);
    setHistoryError('');
    try {
      const result = await requestJson<Response<DeliveryPage>>({
        apiBase, token, path: `${path}/${encodeURIComponent(driverId)}/deliveries${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`,
      });
      if (historyRequest.current !== requestId) return;
      setHistoryPages(current => {
        const next = [...current];
        next[pageIndex] = result.data;
        return next;
      });
    } catch (e) {
      if (historyRequest.current === requestId) setHistoryError(getRequestErrorMessage(e, 'No se pudo cargar el historial.'));
    } finally {
      if (historyRequest.current === requestId) setHistoryLoading(false);
    }
  }, [apiBase, token, requestJson]);

  function closeHistory() {
    historyRef.current?.close();
  }

  function openHistory() {
    if (!selected) return;
    setHistoryPages([]);
    setHistoryPage(0);
    setHistoryError('');
    historyRef.current?.showModal();
    void loadHistoryPage(selected.id, 0);
  }

  function goToHistoryPage(target: number) {
    if (!selected || historyLoading || target < 0) return;
    if (historyPages[target]) {
      setHistoryPage(target);
      setHistoryError('');
      return;
    }
    if (target !== historyPage + 1) return;
    const cursor = historyPages[historyPage]?.nextCursor;
    if (!cursor) return;
    setHistoryPage(target);
    setHistoryError('');
    void loadHistoryPage(selected.id, target, cursor);
  }

  function retryHistory() {
    if (!selected || historyLoading) return;
    const cursor = historyPage > 0 ? historyPages[historyPage - 1]?.nextCursor || undefined : undefined;
    void loadHistoryPage(selected.id, historyPage, cursor);
  }

  function openDetail(driver: Driver) {
    if (historyRef.current?.open) historyRef.current.close();
    setSelected(driver);
    setEditForm({ name: driver.user.name, lastName: driver.user.lastName || '', phone: driver.user.phone || '' });
    setEditError('');
    setUncertain(false);
    setNotice('');
    setHistoryPages([]);
    setHistoryPage(0);
    setHistoryError('');
    detailRef.current?.showModal();
  }

  async function saveDetail(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || busy || uncertain) return;
    const name = editForm.name.trim();
    const lastName = editForm.lastName.trim();
    if (name.length < 2 || !/^\d{10}$/.test(editForm.phone)) {
      setEditError('Verifica el nombre y el teléfono de 10 dígitos.');
      return;
    }
    if (selected.user.lastName && !lastName) {
      setEditError('Por ahora no es posible eliminar el apellido. Conserva el actual o escribe otro.');
      return;
    }
    setBusy(true);
    setEditError('');
    try {
      const result = await requestJson<Response<Driver>>({
        apiBase, path: `${path}/${encodeURIComponent(selected.id)}`, token, retry: { attempts: 0 },
        options: { method: 'PATCH', body: JSON.stringify({
          name, ...(lastName ? { lastName } : {}), phone: editForm.phone,
        }) },
      });
      setDrivers(current => current.map(driver => driver.id === result.data.id ? result.data : driver));
      detailRef.current?.close();
      setNotice('Datos del repartidor actualizados.');
    } catch (e) {
      if (e instanceof ApiRequestError && e.status && e.status >= 400 && e.status < 500) {
        setEditError(getRequestErrorMessage(e, 'No se pudieron guardar los cambios.'));
      } else {
        setUncertain(true);
        setEditError('No se pudo confirmar si se guardaron los cambios. Cierra la ficha y actualiza la lista antes de volver a intentar.');
      }
    } finally {
      setBusy(false);
    }
  }

  async function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || loading) return;
    if (form.name.trim().length < 2 || !/^\d{10}$/.test(form.phone) ||
        form.password.length < 5 || new TextEncoder().encode(form.password).length > 72) {
      setError('Verifica el nombre, el teléfono de 10 dígitos y la contraseña de al menos 5 caracteres y máximo 72 bytes.');
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = await requestJson<Response<Driver>>({
        apiBase, path, token, retry: { attempts: 0 },
        options: { method: 'POST', body: JSON.stringify({
          name: form.name.trim(), ...(form.lastName.trim() ? { lastName: form.lastName.trim() } : {}),
          phone: form.phone, password: form.password,
        }) },
      });
      setDrivers(current => [result.data, ...current.filter(driver => driver.id !== result.data.id)]);
      setForm(emptyForm);
      dialogRef.current?.close();
      setCreated(true);
    } catch (e) {
      setError(getRequestErrorMessage(e, 'No se pudo crear la cuenta. Revisa la lista antes de volver a intentar.'));
    } finally {
      setBusy(false);
    }
  }

  async function deactivate(driver: Driver) {
    if (busy || !window.confirm(`¿Desactivar la cuenta de ${[driver.user.name, driver.user.lastName].filter(Boolean).join(' ')} (${driver.user.phone || 'Sin teléfono'})?`)) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await requestJson({ apiBase, path: `${path}/${encodeURIComponent(driver.id)}`, token,
        retry: { attempts: 0 }, options: { method: 'DELETE' } });
      setDrivers(current => current.map(item => item.id === driver.id
        ? { ...item, status: 'INACTIVE', user: { ...item.user, status: 'INACTIVE' } } : item));
      setNotice('Cuenta desactivada.');
    } catch (e) {
      setError(getRequestErrorMessage(e, 'No se pudo desactivar la cuenta. Revisa la lista antes de volver a intentar.'));
      void load();
    } finally {
      setBusy(false);
    }
  }

  const activeDrivers = drivers.filter(driver => driver.status === 'ACTIVE' && driver.user.status === 'ACTIVE');
  const availableCount = activeDrivers.filter(driver => driver.availability === 'AVAILABLE').length;
  const busyCount = activeDrivers.filter(driver => driver.availability === 'BUSY').length;
  const offlineCount = activeDrivers.filter(driver => !driver.availability || driver.availability === 'OFFLINE').length;
  const inactiveCount = drivers.length - activeDrivers.length;
  const totalDeliveries = drivers.reduce((sum, driver) => sum + (driver.deliveriesConfirmed ?? 0), 0);
  const driversWithDeliveries = drivers.filter(driver => (driver.deliveriesConfirmed ?? 0) > 0).length;
  const newDrivers30 = drivers.filter(driver => driver.createdAt && Date.now() - new Date(driver.createdAt).getTime() <= 30 * 24 * 60 * 60 * 1000).length;
  const latestDelivery = drivers.map(driver => driver.lastDeliveryAt).filter((value): value is string => Boolean(value)).sort((a, b) => new Date(b).getTime() - new Date(a).getTime())[0] || null;
  const currentHistory = historyPages[historyPage];
  const selectedName = selected ? [selected.user.name, selected.user.lastName].filter(Boolean).join(' ') : '';
  const selectedDeliveries = selected?.deliveriesConfirmed ?? 0;

  return (
    <div className={styles.root}>
      <header className={styles.header}>
        <span className={styles.headerIcon}><Bike size={22} aria-hidden="true" /></span>
        <div><h2>Repartidores</h2><p>Administra el acceso de las personas que realizan tus entregas.</p></div>
      </header>

      <section className={styles.dashboard} aria-label="Resumen del equipo de reparto">
        <div className={styles.kpis}>
          <div className={`${styles.kpi} ${styles.kpiTotal}`}>
            <div className={styles.kpiHead}><span>Equipo total</span><span className={styles.kpiIcon} aria-hidden="true"><Users /></span></div>
            <strong>{loading ? '—' : drivers.length}</strong>
            <small>{loading ? 'Cargando equipo…' : `${activeDrivers.length} activos`}</small>
          </div>
          <div className={`${styles.kpi} ${styles.kpiAvailable}`}>
            <div className={styles.kpiHead}><span>Disponibles ahora</span><span className={styles.kpiIcon} aria-hidden="true"><UserCheck /></span></div>
            <strong>{loading ? '—' : availableCount}</strong>
            <small>Listos para asignar</small>
          </div>
          <div className={`${styles.kpi} ${styles.kpiBusy}`}>
            <div className={styles.kpiHead}><span>En reparto</span><span className={styles.kpiIcon} aria-hidden="true"><Bike /></span></div>
            <strong>{loading ? '—' : busyCount}</strong>
            <small>{busyCount === 1 ? 'Repartidor en ruta' : 'Repartidores en ruta'}</small>
          </div>
          <div className={`${styles.kpi} ${styles.kpiDeliveries}`}>
            <div className={styles.kpiHead}><span>Entregas confirmadas</span><span className={styles.kpiIcon} aria-hidden="true"><PackageCheck /></span></div>
            <strong>{loading ? '—' : totalDeliveries}</strong>
            <small>{loading ? 'Historial de entregas' : latestDelivery ? `Última: ${formatDateTime(latestDelivery)}` : 'Sin entregas registradas'}</small>
          </div>
        </div>
        <div className={styles.insights} aria-label="Estado del equipo">
          <div className={styles.insight}><span className={styles.insightIcon} aria-hidden="true"><PackageCheck /></span><div><small>Con entregas</small><strong>{loading ? '—' : driversWithDeliveries}</strong></div></div>
          <div className={styles.insight}><span className={styles.insightIcon} aria-hidden="true"><WifiOff /></span><div><small>Sin conexión</small><strong>{loading ? '—' : offlineCount}</strong></div></div>
          <div className={styles.insight}><span className={styles.insightIcon} aria-hidden="true"><UserX /></span><div><small>Inactivas</small><strong>{loading ? '—' : inactiveCount}</strong></div></div>
          <div className={styles.insight}><span className={styles.insightIcon} aria-hidden="true"><UserPlus /></span><div><small>Nuevas · 30 días</small><strong>{loading ? '—' : newDrivers30}</strong></div></div>
        </div>
      </section>
      <dialog ref={dialogRef} className={styles.modal} aria-labelledby="driver-create-title"
        onCancel={event => { if (busy) event.preventDefault(); }}
        onClose={() => { if (error) void load(); setModalOpen(false); setForm(emptyForm); setShowPassword(false); setError(''); }}>
      <form onSubmit={create} className={styles.modalForm}>
        <div className={styles.modalHeading}>
          <div className={styles.sectionHeading}><h4 id="driver-create-title">Agregar repartidor</h4><p>Crea su cuenta de acceso.</p></div>
          <button type="button" className={styles.closeButton} aria-label="Cerrar" disabled={busy} onClick={() => dialogRef.current?.close()}><X size={20} aria-hidden="true" /></button>
        </div>
        <div className={styles.fields}>
          <label className={styles.field}>Nombre
            <input required minLength={2} maxLength={100} autoComplete="off" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} />
          </label>
          <label className={styles.field}>Apellido <span className={styles.optional}>(opcional)</span>
            <input maxLength={100} autoComplete="off" value={form.lastName} onChange={e => setForm({ ...form, lastName: e.target.value })} />
          </label>
          <label className={styles.field}>Teléfono
            <input type="tel" required inputMode="numeric" pattern="[0-9]{10}" maxLength={10} autoComplete="off" aria-describedby="driver-phone-help" value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })} />
            <span id="driver-phone-help" className={styles.hint}>Ingresa 10 dígitos, sin espacios.</span>
          </label>
          <label className={styles.field}>Contraseña
            <span className={styles.passwordField}><input type={showPassword ? 'text' : 'password'} required minLength={5} autoComplete="new-password" aria-describedby="driver-password-help" value={form.password} onChange={e => setForm({ ...form, password: e.target.value })} /><button type="button" className={styles.passwordToggle} aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'} aria-pressed={showPassword} onClick={() => setShowPassword(current => !current)}>{showPassword ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}</button></span>
            <span id="driver-password-help" className={styles.hint}>Mínimo 5 caracteres.</span>
          </label>
        </div>
        {modalOpen && error && <p role="alert" className={styles.error}>{error}</p>}
        <div className={styles.formFooter}><p><ShieldCheck size={16} aria-hidden="true" /> Comparte las credenciales de forma segura.</p><button className={styles.primaryButton} disabled={busy || loading} type="submit"><Plus size={16} aria-hidden="true" />{busy ? 'Procesando…' : 'Crear cuenta'}</button></div>
      </form>
      </dialog>
      <dialog ref={detailRef} className={styles.modal} aria-labelledby="driver-detail-title"
        onCancel={event => { if (busy) event.preventDefault(); }}
        onClose={() => { if (historyRef.current?.open) historyRef.current.close(); setSelected(null); setEditError(''); if (uncertain) void load(); }}>
        {selected && <form onSubmit={saveDetail} className={styles.modalForm}>
          <div className={styles.modalHeading}>
            <div className={styles.sectionHeading}><h4 id="driver-detail-title">Ficha del repartidor</h4><p>Consulta y actualiza sus datos.</p></div>
            <button type="button" className={styles.closeButton} aria-label="Cerrar ficha" disabled={busy} onClick={() => detailRef.current?.close()}><X size={20} aria-hidden="true" /></button>
          </div>
          <div className={styles.detailSummary}>
            <p><strong>Nombre:</strong> {[selected.user.name, selected.user.lastName].filter(Boolean).join(' ')}</p>
            <p><strong>Teléfono:</strong> {selected.user.phone || 'Sin teléfono'}</p>
            <p><strong>Estado:</strong> {selected.status === 'ACTIVE' && selected.user.status === 'ACTIVE' ? 'Activa' : 'Inactiva'}</p>
          </div>
          <div className={styles.sectionHeading}><h4>Editar datos</h4></div>
          <div className={styles.fields}>
            <label className={styles.field}>Nombre
              <input required minLength={2} maxLength={100} value={editForm.name} onChange={e => setEditForm({ ...editForm, name: e.target.value })} />
            </label>
            <label className={styles.field}>Apellido <span className={styles.optional}>(opcional)</span>
              <input maxLength={100} aria-describedby="driver-edit-lastname-help" value={editForm.lastName} onChange={e => setEditForm({ ...editForm, lastName: e.target.value })} />
              <span id="driver-edit-lastname-help" className={styles.hint}>Si ya tiene apellido, por ahora no se puede eliminar.</span>
            </label>
            <label className={styles.field}>Teléfono
              <input type="tel" required inputMode="numeric" pattern="[0-9]{10}" maxLength={10} aria-describedby="driver-edit-phone-help" value={editForm.phone} onChange={e => setEditForm({ ...editForm, phone: e.target.value })} />
              <span id="driver-edit-phone-help" className={styles.hint}>Ingresa 10 dígitos, sin espacios.</span>
            </label>
          </div>
          {editError && <p role="alert" className={styles.error}>{editError}</p>}
          <button type="button" className={styles.historyOpenButton} onClick={openHistory}>
            <span className={styles.historyOpenIcon} aria-hidden="true"><PackageCheck size={18} /></span>
            <span className={styles.historyOpenText}>
              <strong>Ver pedidos completados</strong>
              <small>{selectedDeliveries === 1 ? '1 entrega confirmada' : `${selectedDeliveries} entregas confirmadas`}</small>
            </span>
            <ChevronRight size={18} aria-hidden="true" />
          </button>
          <div className={styles.formFooter}><span /><button className={styles.primaryButton} disabled={busy || uncertain} type="submit">{busy ? 'Guardando…' : 'Guardar cambios'}</button></div>
        </form>}
      </dialog>
      <dialog ref={historyRef} className={styles.historyModal} aria-labelledby="driver-history-title"
        onCancel={event => { event.preventDefault(); closeHistory(); }}
        onClose={() => { historyRequest.current += 1; setHistoryLoading(false); setHistoryError(''); }}>
        <div className={styles.historySheet}>
          <span className={styles.historyHandle} aria-hidden="true" />
          <header className={styles.historyModalHeader}>
            <div className={styles.historyModalTitle}>
              <span className={styles.historyModalIcon} aria-hidden="true"><PackageCheck size={19} /></span>
              <div>
                <h4 id="driver-history-title">Pedidos completados</h4>
                <p>{selectedName || 'Repartidor'} · {selectedDeliveries === 1 ? '1 entrega confirmada' : `${selectedDeliveries} entregas confirmadas`}</p>
              </div>
            </div>
            <button type="button" className={styles.closeButton} aria-label="Cerrar pedidos completados" onClick={closeHistory}><X size={20} aria-hidden="true" /></button>
          </header>
          <div className={styles.historyModalBody} aria-busy={historyLoading}>
            {historyLoading && !currentHistory && !historyError && (
              <div className={styles.historyState} role="status">
                <span className={styles.historySpinner} aria-hidden="true" />
                <p>Cargando pedidos…</p>
              </div>
            )}
            {historyError && (
              <div className={styles.historyState} role="alert">
                <p className={styles.error}>{historyError}</p>
                <button type="button" className={styles.secondaryButton} disabled={historyLoading} onClick={retryHistory}><RefreshCw size={15} aria-hidden="true" />Reintentar</button>
              </div>
            )}
            {!historyError && !historyLoading && currentHistory && currentHistory.deliveries.length === 0 && (
              <div className={styles.historyState} role="status">
                <span className={styles.historyStateIcon} aria-hidden="true"><PackageCheck size={22} /></span>
                <strong>Sin pedidos completados</strong>
                <p>Aún no hay entregas confirmadas registradas desde esta cuenta.</p>
              </div>
            )}
            {!historyError && currentHistory && currentHistory.deliveries.length > 0 && (
              <ul className={styles.historyItems}>
                {currentHistory.deliveries.map(delivery => (
                  <li key={delivery.id} className={styles.historyItem}>
                    <span className={styles.historyItemIcon} aria-hidden="true"><Check size={15} strokeWidth={2.6} /></span>
                    <div className={styles.historyItemInfo}>
                      <strong>Pedido {delivery.dailyCounter != null ? `#${delivery.dailyCounter}` : delivery.reference}</strong>
                      <time dateTime={delivery.confirmedAt}>{formatHistoryDate(delivery.confirmedAt)}</time>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <footer className={styles.historyModalFooter}>
            <span className={styles.historyPageInfo}>Página {historyPage + 1} · 20 por página</span>
            <div className={styles.historyPager}>
              <button type="button" className={styles.secondaryButton} disabled={historyLoading || historyPage === 0} onClick={() => goToHistoryPage(historyPage - 1)}><ChevronLeft size={16} aria-hidden="true" />Anterior</button>
              <button type="button" className={styles.secondaryButton} disabled={historyLoading || !currentHistory?.nextCursor} onClick={() => goToHistoryPage(historyPage + 1)}>Siguiente<ChevronRight size={16} aria-hidden="true" /></button>
            </div>
          </footer>
        </div>
      </dialog>
      <dialog ref={successRef} className={styles.successModal} aria-label="Cuenta creada"
        onCancel={event => event.preventDefault()}>
        <div role="status" className={styles.successContent}>
          <span><Check size={26} strokeWidth={2.5} aria-hidden="true" /></span>
          <p>Cuenta creada</p>
        </div>
      </dialog>
      {!modalOpen && error && <p role="alert" className={styles.error}>{error}</p>}
      {notice && <p role="status" className={styles.notice}>{notice}</p>}
      <section aria-labelledby="driver-list-heading" aria-busy={loading} className={styles.panel}>
        <div className={styles.listHeading}>
          <div className={styles.sectionHeading}><h4 id="driver-list-heading">Equipo de reparto</h4><p>Consulta y administra las cuentas de tu equipo.</p></div>
          <div className={styles.listControls}>
            <button type="button" className={styles.primaryButton} disabled={loading || busy || Boolean(loadError)} onClick={openCreate}><Plus size={16} aria-hidden="true" />Agregar repartidor</button>
          </div>
        </div>
        {loadError && <div className={styles.loadError}><p role="alert">{loadError} {drivers.length > 0 && 'La lista podría estar desactualizada.'}</p><button type="button" className={styles.secondaryButton} disabled={loading || busy} onClick={() => void load()}><RefreshCw size={15} aria-hidden="true" />Reintentar</button></div>}
        {loading ? <p className={styles.loading} role="status">Cargando cuentas…</p> : drivers.length === 0 && !loadError ? <div className={styles.empty}><span><Users size={22} aria-hidden="true" /></span><h5>Aún no hay repartidores</h5><p>Crea una cuenta para comenzar a organizar tu equipo de reparto.</p></div> : null}
        <div className={styles.list}>
        {drivers.map(driver => {
          const active = driver.status === 'ACTIVE' && driver.user.status === 'ACTIVE';
          const fullName = [driver.user.name, driver.user.lastName].filter(Boolean).join(' ');
          const availability = driver.availability || 'OFFLINE';
          const deliveries = driver.deliveriesConfirmed ?? 0;
          return <div key={driver.id} className={styles.driver}>
            <div className={styles.driverInfo}>
              <span className={styles.avatar} aria-hidden="true">{driver.user.name.trim().charAt(0).toUpperCase() || 'R'}</span>
              <div className={styles.driverDetails}>
                <div className={styles.driverTitleRow}>
                  <p className={styles.driverName}>{fullName}</p>
                  <span className={active ? styles.active : styles.inactive}>{active ? 'Activa' : 'Inactiva'}</span>
                </div>
                <p className={styles.driverPhone}>{driver.user.phone || 'Sin teléfono'}</p>
                <div className={styles.driverMetaRow}>
                  {active && <span className={`${styles.availability} ${availability === 'AVAILABLE' ? styles.availAvailable : availability === 'BUSY' ? styles.availBusy : styles.availOffline}`}><i aria-hidden="true" />{availabilityLabels[availability]}</span>}
                  <span className={styles.driverStat}><PackageCheck aria-hidden="true" />{deliveries} {deliveries === 1 ? 'entrega' : 'entregas'}</span>
                  {driver.lastDeliveryAt && <span className={styles.driverStat}><Clock aria-hidden="true" />Última: {formatDateTime(driver.lastDeliveryAt)}</span>}
                </div>
              </div>
            </div>
            <div className={styles.driverActions}>
            <button type="button" disabled={busy || loading || Boolean(loadError)} className={styles.secondaryButton} onClick={() => openDetail(driver)} aria-label={`Ver ficha de ${fullName}`}>Ver ficha</button>
            {active && <button type="button" disabled={busy || loading || Boolean(loadError)} className={styles.dangerButton} onClick={() => void deactivate(driver)}>Desactivar</button>}</div>
          </div>;
        })}
        </div>
      </section>
    </div>
  );
}
