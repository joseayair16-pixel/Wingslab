'use client';

import styles from './CampaignContent.module.css';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CalendarClock, CircleAlert, CircleCheck, Copy, Eye, Layers, Megaphone,
  Pencil, Plus, Save, Search, Send, Tag, Trash2, Users, X,
} from 'lucide-react';
import { restaurantAuthenticatedRequest, type RestaurantAuthenticatedTransport } from '../../lib/restaurant-authenticated-request';
import { useRestaurantAuthenticatedTransport } from '../../lib/restaurant-authenticated-context';

type Campaign = {
  id: string;
  title: string;
  body: string;
  segment: 'subscribed' | 'new' | 'frequent' | 'inactive';
  targetUrl: string;
  promoCode: string | null;
  status: string;
  scheduledAt: string | null;
  recipientCount: number | null;
  blockedReason: string | null;
  createdAt: string;
  metrics: { sent: number; failed: number; opened: number | null; conversions: number | null; measurement: string };
};

const segments = [
  { id: 'subscribed', label: 'Con notificaciones activas', short: 'Suscritos' },
  { id: 'new', label: 'Nuevos · primera compra en 30 días', short: 'Nuevos' },
  { id: 'frequent', label: 'Frecuentes · 3+ compras en 90 días', short: 'Frecuentes' },
  { id: 'inactive', label: 'Inactivos · sin comprar en 30 días', short: 'Inactivos' },
] as const;

const statusLabels: Record<string, string> = {
  DRAFT: 'Borrador',
  SCHEDULED: 'Programada',
  SENDING: 'Enviando',
  SENT: 'Enviada',
  PARTIAL: 'Entrega parcial',
  FAILED: 'Falló',
  WAITING_PROVIDER: 'Proveedor no disponible',
  CANCELLED: 'Cancelada',
};

export function CampaignsSection({ apiBase, token, transport: override }: { apiBase: string; token: string; transport?: RestaurantAuthenticatedTransport }) {
  const transport = useRestaurantAuthenticatedTransport(override);
  const titleRef = useRef<HTMLInputElement>(null);
  const [items, setItems] = useState<Campaign[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [segment, setSegment] = useState<Campaign['segment']>('subscribed');
  const [audience, setAudience] = useState<number | null>(null);
  const [pushAvailable, setPushAvailable] = useState<boolean | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [dateFilter, setDateFilter] = useState('all');
  const [audienceError, setAudienceError] = useState(false);
  const [listLoading, setListLoading] = useState(true);

  const request = useCallback(async (path: string, method = 'GET', payload?: unknown) => {
    const response = await restaurantAuthenticatedRequest(transport, apiBase, token, path, {
      method,
      headers: payload ? { 'Content-Type': 'application/json' } : {},
      ...(payload ? { body: JSON.stringify(payload) } : {}),
    });
    const json = await response.json();
    if (!response.ok) throw Error(json.error?.message || 'No se pudo completar la acción.');
    return json.data;
  }, [apiBase, token, transport]);

  const load = useCallback(async () => {
    try {
      setItems(await request('/restaurant-panel/campanas'));
    } catch (e: any) {
      setError(e.message);
    } finally {
      setListLoading(false);
    }
  }, [request]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    let alive = true;
    setAudience(null);
    setAudienceError(false);
    void request('/restaurant-panel/campanas/preview', 'POST', { segment })
      .then((data) => {
        if (!alive) return;
        setAudience(data.eligibleRecipients);
        setPushAvailable(data.pushEnabled === true);
      })
      .catch(() => { if (alive) setAudienceError(true); });
    return () => { alive = false; };
  }, [segment, request]);

  const save = async () => {
    setSaving(true);
    setError('');
    setNotice('');
    const wasEditing = Boolean(editing);
    try {
      await request(
        editing ? `/restaurant-panel/campanas/${editing}` : '/restaurant-panel/campanas',
        editing ? 'PATCH' : 'POST',
        editing ? { title, body, segment } : { title, body, segment, targetUrl: '/', promoCode: null, scheduledAt: null },
      );
      setTitle('');
      setBody('');
      setEditing(null);
      setNotice(wasEditing ? 'Cambios guardados. No se envió ninguna notificación.' : 'Borrador guardado. No se envió ninguna notificación.');
      await load();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  const edit = (campaign: Campaign) => {
    setEditing(campaign.id);
    setTitle(campaign.title);
    setBody(campaign.body);
    setSegment(campaign.segment);
    setError('');
    setNotice('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    window.setTimeout(() => titleRef.current?.focus(), 250);
  };

  const action = async (id: string, op: string, label: string) => {
    setError('');
    setNotice('');
    try {
      const result = await request(`/restaurant-panel/campanas/${id}/${op}`, 'POST', {});
      setNotice(op === 'preparar-envio'
        ? result.blockedReason === 'PUSH_PROVIDER_NOT_CONFIGURED'
          ? 'Proveedor Web Push no configurado. No se envió nada.'
          : label
        : label);
      await load();
    } catch (e: any) {
      setError(e.message);
    }
  };

  const send = async (campaign: Campaign) => {
    const count = campaign.recipientCount ?? 0;
    if (!window.confirm(`¿Enviar “${campaign.title}” a ${count} clientes con notificaciones activas? Esta acción transmite notificaciones reales.`)) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const result = await request(`/restaurant-panel/campanas/${campaign.id}/enviar`, 'POST', {});
      setNotice(`Envío terminado: ${result.metrics.sent} entregadas y ${result.metrics.failed} fallidas.`);
      await load();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  const filteredItems = items.filter((campaign) => {
    const matchesSearch = `${campaign.title} ${campaign.body}`.toLocaleLowerCase('es').includes(search.trim().toLocaleLowerCase('es'));
    const matchesStatus = statusFilter === 'all' || campaign.status === statusFilter;
    const matchesDate = dateFilter === 'all' || (campaign.createdAt && new Date(campaign.createdAt).getTime() >= Date.now() - Number(dateFilter) * 86400000);
    return matchesSearch && matchesStatus && matchesDate;
  });

  const reset = () => {
    setEditing(null);
    setTitle('');
    setBody('');
    setSegment('subscribed');
    setError('');
  };

  const clearFilters = () => {
    setSearch('');
    setStatusFilter('all');
    setDateFilter('all');
  };

  const remove = async (campaign: Campaign) => {
    if (!window.confirm(`¿Eliminar la campaña “${campaign.title}”? Esta acción no se puede deshacer.`)) return;
    setError('');
    setNotice('');
    try {
      await request(`/restaurant-panel/campanas/${campaign.id}`, 'DELETE');
      if (editing === campaign.id) reset();
      setNotice('Campaña eliminada.');
      await load();
    } catch (e: any) {
      setError(e.message);
    }
  };

  const statusText = pushAvailable === null ? 'Comprobando Web Push…' : pushAvailable ? 'Web Push conectado' : 'Web Push no disponible';

  return (
    <section className={`wl-campaigns ${styles.section}`} aria-labelledby="campaigns-title">
      <header className={styles.header}>
        <span className={styles.headerIcon} aria-hidden="true"><Megaphone /></span>
        <div className={styles.headerCopy}>
          <h1 id="campaigns-title">Campañas</h1>
          <p>Avisos push para clientes suscritos.</p>
        </div>
        <span className={`${styles.statusPill} ${pushAvailable ? styles.isConnected : pushAvailable === false ? styles.isBlocked : styles.isPending}`} role="status">
          <i aria-hidden="true" />{statusText}
        </span>
      </header>

      {pushAvailable === false && (
        <div className={`${styles.feedback} ${styles.isWarning}`} role="status">
          <CircleAlert aria-hidden="true" />
          <p>Puedes guardar borradores, pero el envío push no está disponible.</p>
        </div>
      )}
      {error && <div className={`${styles.feedback} ${styles.isError}`} role="alert"><CircleAlert aria-hidden="true" /><p>{error}</p></div>}
      {notice && <div className={`${styles.feedback} ${styles.isSuccess}`} role="status"><CircleCheck aria-hidden="true" /><p>{notice}</p></div>}

      <div className={styles.workspace}>
        <form className={styles.editor} onSubmit={(event) => { event.preventDefault(); if (!saving && title.trim().length >= 3 && body.trim().length >= 3) void save(); }}>
          <div className={styles.cardHead}>
            <span className={styles.headingIcon} aria-hidden="true">{editing ? <Pencil /> : <Plus />}</span>
            <div>
              <h2>{editing ? 'Editar campaña' : 'Nueva campaña'}</h2>
              <p>{editing ? 'Ajusta el mensaje y guarda los cambios.' : 'Redacta el aviso y revisa la vista previa.'}</p>
            </div>
            {editing && <span className={styles.editingBadge}>Editando</span>}
          </div>

          <div className={styles.fields}>
            <label className={styles.field}>
              <span className={styles.labelRow}>Título <em>*</em><small>{title.length}/65</small></span>
              <span className={styles.input}>
                <Tag aria-hidden="true" />
                <input ref={titleRef} maxLength={65} value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Ej. Promoción de alitas" />
              </span>
            </label>
            <label className={styles.field}>
              <span className={styles.labelRow}>Segmento</span>
              <span className={styles.input}>
                <Users aria-hidden="true" />
                <select value={segment} onChange={(event) => setSegment(event.target.value as Campaign['segment'])}>
                  {segments.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                </select>
              </span>
              <span className={styles.audience} role="status">
                <Users aria-hidden="true" />
                {audienceError
                  ? 'No se pudo consultar la audiencia.'
                  : audience === null
                    ? 'Calculando audiencia…'
                    : <><strong>{audience} {audience === 1 ? 'cliente' : 'clientes'}</strong> con notificaciones activas</>}
              </span>
            </label>
            <label className={`${styles.field} ${styles.fieldWide}`}>
              <span className={styles.labelRow}>Mensaje <em>*</em><small>{body.length}/160</small></span>
              <span className={`${styles.input} ${styles.textarea}`}>
                <textarea maxLength={160} rows={4} value={body} onChange={(event) => setBody(event.target.value)} placeholder="Escribe un aviso breve…" />
              </span>
            </label>
          </div>

          <p className={styles.draftHint}>Solo guarda el borrador. El envío se hace manualmente desde el historial.</p>
          <div className={styles.actions}>
            {editing && <button type="button" className={styles.secondaryButton} onClick={reset} disabled={saving}><X aria-hidden="true" />Cancelar edición</button>}
            <button type="submit" className={styles.primaryButton} disabled={saving || title.trim().length < 3 || body.trim().length < 3}>
              <Save aria-hidden="true" />{saving ? 'Guardando…' : editing ? 'Guardar cambios' : 'Guardar borrador'}
            </button>
          </div>
        </form>

        <aside className={styles.preview} aria-label="Vista previa de notificación">
          <div className={styles.previewHead}>
            <Eye aria-hidden="true" />
            <div><h2>Vista previa</h2><p>Notificación push</p></div>
          </div>
          <div className={styles.phone} aria-hidden="true">
            <div className={styles.phoneNotch} />
            <div className={styles.phoneTime}><span>9:41</span><i /></div>
            <div className={styles.phonePush}>
              <div className={styles.pushBrand}>
                <span className={styles.pushIcon}>W</span>
                <strong>WingsLab</strong>
                <small>Ahora</small>
              </div>
              <h3>{title || 'Título de la campaña'}</h3>
              <p>{body || 'Aquí se verá tu mensaje.'}</p>
            </div>
            <div className={styles.phoneBar} />
          </div>
          <p className={styles.previewNote}>Vista ilustrativa. El resultado final depende del dispositivo.</p>
        </aside>
      </div>

      <section className={styles.history} aria-labelledby="campaign-history-title">
        <div className={styles.historyHead}>
          <div className={styles.historyTitle}>
            <span className={styles.headingIcon} aria-hidden="true"><Layers /></span>
            <div>
              <div className={styles.titleLine}>
                <h2 id="campaign-history-title">Historial</h2>
                {!listLoading && <span className={styles.count}>{filteredItems.length}</span>}
              </div>
              <p>Tus campañas guardadas.</p>
            </div>
          </div>
          <div className={styles.filters}>
            <label className={styles.filterField}>
              <span className={styles.filterLabel}>Fecha</span>
              <span className={styles.selectWrap}>
                <select aria-label="Filtrar por fecha de creación" value={dateFilter} onChange={(event) => setDateFilter(event.target.value)}>
                  <option value="all">Todas las fechas</option>
                  <option value="7">Últimos 7 días</option>
                  <option value="30">Últimos 30 días</option>
                  <option value="90">Últimos 90 días</option>
                </select>
              </span>
            </label>
            <label className={styles.filterField}>
              <span className={styles.filterLabel}>Estado</span>
              <span className={styles.selectWrap}>
                <select aria-label="Filtrar por estado" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
                  <option value="all">Todos los estados</option>
                  <option value="DRAFT">Borrador</option>
                  <option value="SCHEDULED">Programada</option>
                  <option value="SENDING">Enviando</option>
                  <option value="SENT">Enviada</option>
                  <option value="PARTIAL">Entrega parcial</option>
                  <option value="FAILED">Falló</option>
                  <option value="WAITING_PROVIDER">Proveedor no disponible</option>
                  <option value="CANCELLED">Cancelada</option>
                </select>
              </span>
            </label>
            <label className={styles.filterField}>
              <span className={styles.filterLabel}>Buscar</span>
              <span className={styles.search}>
                <Search aria-hidden="true" />
                <input aria-label="Buscar campaña" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar campaña…" />
              </span>
            </label>
          </div>
        </div>

        {listLoading ? (
          <p className={styles.empty} role="status">Cargando campañas…</p>
        ) : items.length === 0 ? (
          <div className={styles.empty}>
            <Megaphone aria-hidden="true" />
            <strong>Aún no hay campañas</strong>
            <span>Guarda tu primera campaña para verla aquí.</span>
          </div>
        ) : filteredItems.length === 0 ? (
          <div className={styles.empty}>
            <Search aria-hidden="true" />
            <strong>Sin resultados</strong>
            <span>No hay campañas con los filtros actuales.</span>
            <button type="button" className={styles.secondaryButton} onClick={clearFilters}>Limpiar filtros</button>
          </div>
        ) : (
          <div className={styles.list}>
            {filteredItems.map((campaign) => {
              const canEdit = ['DRAFT', 'SCHEDULED'].includes(campaign.status);
              const canCancel = ['DRAFT', 'SCHEDULED', 'WAITING_PROVIDER'].includes(campaign.status);
              const canSend = canEdit && !!pushAvailable;
              const scheduledInFuture = !!campaign.scheduledAt && new Date(campaign.scheduledAt).getTime() > Date.now();
              const sendDisabled = !canSend || saving || !(campaign.recipientCount ?? 0) || scheduledInFuture;
              const segmentLabel = segments.find((item) => item.id === campaign.segment)?.short || campaign.segment;
              return (
                <article key={campaign.id} className={styles.row}>
                  <div className={styles.rowMain}>
                    <span className={styles.rowIcon} aria-hidden="true"><Megaphone /></span>
                    <div className={styles.rowCopy}>
                      <div className={styles.rowTitleLine}>
                        <h3>{campaign.title}</h3>
                        <span className={`${styles.badge} ${styles[`status${campaign.status}`] || ''}`}>{statusLabels[campaign.status] || campaign.status}</span>
                      </div>
                      <p className={styles.rowBody}>{campaign.body}</p>
                      <div className={styles.rowMeta}>
                        <span><Users aria-hidden="true" />{segmentLabel}</span>
                        {campaign.scheduledAt && (
                          <span><CalendarClock aria-hidden="true" />{new Date(campaign.scheduledAt).toLocaleString('es-MX', { dateStyle: 'medium', timeStyle: 'short' })}</span>
                        )}
                        {['SENT', 'PARTIAL', 'FAILED'].includes(campaign.status) && (
                          <span><Send aria-hidden="true" />{campaign.metrics.sent} entregadas · {campaign.metrics.failed} fallidas</span>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className={styles.rowActions}>
                    {canEdit && <button type="button" className={styles.actionButton} onClick={() => edit(campaign)} disabled={saving}><Pencil aria-hidden="true" />Editar</button>}
                    <button type="button" className={styles.actionButton} onClick={() => void action(campaign.id, 'duplicar', 'Copia creada.')} disabled={saving} aria-label={`Duplicar ${campaign.title}`} title="Duplicar"><Copy aria-hidden="true" /><span>Duplicar</span></button>
                    {canEdit && (
                      <button type="button" className={`${styles.actionButton} ${styles.primaryAction}`} disabled={sendDisabled} onClick={() => void send(campaign)} title={scheduledInFuture ? 'Envío manual al llegar la fecha' : undefined}>
                        <Send aria-hidden="true" />Enviar ahora
                      </button>
                    )}
                    {canCancel && <button type="button" className={styles.actionButton} onClick={() => void action(campaign.id, 'cancelar', 'Campaña cancelada.')} disabled={saving}><X aria-hidden="true" />Cancelar</button>}
                    {campaign.status !== 'SENDING' && (
                      <button type="button" className={`${styles.actionButton} ${styles.dangerAction}`} onClick={() => void remove(campaign)} disabled={saving} aria-label={`Eliminar ${campaign.title}`} title="Eliminar"><Trash2 aria-hidden="true" /><span>Eliminar</span></button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
        <p className={styles.historyNote}>Solo se consideran clientes con notificaciones activas. Aperturas y conversiones no disponibles.</p>
      </section>
    </section>
  );
}
