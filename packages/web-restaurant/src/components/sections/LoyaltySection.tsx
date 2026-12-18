'use client';

import styles from './CustomersLoyalty.module.css';

import { useCallback, useEffect, useState } from 'react';
import {
  Award, CircleAlert, CircleCheck, DollarSign, Eye, Gift,
  Loader2, Package, Percent, Save, ShoppingBag, Tag,
} from 'lucide-react';
import { LoyaltyCard } from '../../../../shared/src/loyalty-card';
import logo from '../../assets/wingslab-wordmark-red.png';
import { restaurantAuthenticatedRequest, type RestaurantAuthenticatedTransport } from '../../lib/restaurant-authenticated-request';
import { useRestaurantAuthenticatedTransport } from '../../lib/restaurant-authenticated-context';

export function LoyaltySection({ apiBase, token, transport: override }: { apiBase: string; token: string; transport?: RestaurantAuthenticatedTransport }) {
  const transport = useRestaurantAuthenticatedTransport(override);
  const [config, setConfig] = useState({ enabled: false, pointsPer100: 1, rewardPoints: 100, rewardAmount: 10, stampGoal: 8, rewardType: 'DISCOUNT', rewardKind: 'AMOUNT', rewardValue: 1000 as number | null, rewardProductId: null as string | null, redemptionReady: false, rewardDescription: '', stampTerms: '' });
  const [products, setProducts] = useState<Array<{ id: string; name: string; isAvailable: boolean; sellBy?: string; isAdultOnly?: boolean }>>([]);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [configLoaded, setConfigLoaded] = useState(false);
  const [brandLogo, setBrandLogo] = useState(logo.src);
  const request = useCallback(async (path: string, method = 'GET', body?: unknown) => {
    const response = await restaurantAuthenticatedRequest(transport, apiBase, token, path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, ...(body ? { body: JSON.stringify(body) } : {}) });
    const json = await response.json();
    if (!response.ok) throw Error(json.error?.message || 'No se pudo consultar la fidelidad.');
    return json;
  }, [apiBase, token, transport]);
  useEffect(() => {
    let active = true;
    void request('/restaurant-panel/perfil').then(result => { if (active && result.data?.logo) setBrandLogo(result.data.logo); }).catch(() => {});
    void request('/restaurant-panel/productos').then(result => { if (active && Array.isArray(result.data)) setProducts(result.data); }).catch(() => {});
    return () => { active = false; };
  }, [request]);
  useEffect(() => {
    let active = true;
    setLoading(true); setError('');
    void request('/restaurant-panel/lealtad')
      .then(result => { if (active) { const loaded = { ...result.data }; if (!loaded.redemptionReady && ['PRODUCT', 'GIFT'].includes(loaded.rewardType)) { loaded.rewardKind = 'PRODUCT'; loaded.rewardValue = null; loaded.rewardProductId = null; } setConfig(loaded); setConfigLoaded(true); } })
      .catch(reason => { if (active) setError(reason instanceof Error ? reason.message : 'No se pudo cargar la fidelidad.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [request, attempt]);
  const save = async () => {
    setSaving(true); setError(''); setSaved(false);
    try {
      const result = await request('/restaurant-panel/lealtad', 'PUT', config);
      setConfig(result.data); setSaved(true); window.setTimeout(() => setSaved(false), 2500);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'No se pudieron guardar las reglas.'); }
    finally { setSaving(false); }
  };
  const rewardValueInput = config.rewardValue === null || config.rewardValue === 0
    ? ''
    : config.rewardKind === 'PERCENT'
      ? config.rewardValue
      : config.rewardValue / 100;

  return <section className={`wl-campaigns wl-loyalty-manager ${styles.root}`} aria-labelledby="loyalty-title">
    <header className={styles.header}>
      <span className={styles.headerIcon} aria-hidden="true"><Award /></span>
      <div className={styles.headerCopy}>
        <h1 id="loyalty-title">Fidelidad</h1>
        <p>Configura las recompensas para tus clientes.</p>
      </div>
      {configLoaded && !loading && <span className={`${styles.statusPill} ${config.enabled ? styles.isActive : styles.isInactive}`} role="status"><i aria-hidden="true" />{config.enabled ? 'Activo' : 'Inactivo'}</span>}
    </header>

    {loading ? (
      <div className={styles.stateCard} role="status"><Loader2 className={styles.spin} aria-hidden="true" /><span>Cargando programa…</span></div>
    ) : !configLoaded ? (
      <div className={`${styles.feedback} ${styles.isError}`} role="alert">
        <CircleAlert aria-hidden="true" />
        <p>{error || 'No se pudo cargar el programa de fidelidad.'}</p>
        <button type="button" className={styles.retryButton} onClick={() => setAttempt(value => value + 1)}>Reintentar</button>
      </div>
    ) : (
      <>
        <div className={styles.summary} role="note">
          <span className={styles.summaryIcon} aria-hidden="true"><Gift /></span>
          <div className={styles.summaryCopy}>
            <span>Premio al completar <strong>{config.stampGoal} compras</strong></span>
            <small>{config.rewardDescription || 'Define la recompensa en el programa'}</small>
          </div>
          <span className={styles.summaryTag}>No acumulable</span>
        </div>

        <div className={styles.workspace}>
          <form className={`${styles.card} ${styles.editor}`} onSubmit={event => { event.preventDefault(); void save(); }}>
            <div className={styles.cardHead}>
              <span className={styles.headingIcon} aria-hidden="true"><Award /></span>
              <div className={styles.headingCopy}>
                <h2>Programa de fidelidad</h2>
                <p>Define la meta y la recompensa.</p>
              </div>
            </div>

            <fieldset className={styles.fieldset} disabled={saving}>
              <label className={styles.enable}>
                <span className={styles.enableCopy}>
                  <strong>Programa activo</strong>
                  <small>{config.enabled ? 'Visible para tus clientes.' : 'Oculto para tus clientes.'}</small>
                </span>
                <input className={styles.switchInput} type="checkbox" role="switch" checked={config.enabled} onChange={event => setConfig({ ...config, enabled: event.target.checked })} />
                <span className={styles.switchTrack} aria-hidden="true" />
              </label>

              <div className={styles.fields}>
                <label className={styles.field}>
                  <span className={styles.labelRow}>Compras para el premio <em>*</em></span>
                  <span className={styles.input}>
                    <ShoppingBag aria-hidden="true" />
                    <input type="number" inputMode="numeric" required min={2} max={30} step={1} value={config.stampGoal || ''} onChange={event => setConfig({ ...config, stampGoal: Number(event.target.value) })} />
                    <span className={styles.unit}>compras</span>
                  </span>
                </label>

                <label className={styles.field}>
                  <span className={styles.labelRow}>Tipo de recompensa</span>
                  <span className={styles.input}>
                    <Gift aria-hidden="true" />
                    <select value={config.rewardKind} onChange={event => setConfig({ ...config, rewardKind: event.target.value, rewardType: event.target.value === 'PRODUCT' ? 'PRODUCT' : 'DISCOUNT', rewardValue: event.target.value === 'PRODUCT' ? null : event.target.value === 'PERCENT' ? 10 : 1000, rewardProductId: null, rewardDescription: '' })}>
                      <option value="AMOUNT">Descuento en pesos</option>
                      <option value="PERCENT">Descuento en %</option>
                      <option value="PRODUCT">Producto gratis</option>
                    </select>
                  </span>
                </label>

                {config.rewardKind === 'PRODUCT' ? (
                  <label className={`${styles.field} ${styles.fieldWide}`}>
                    <span className={styles.labelRow}>Producto de regalo <em>*</em></span>
                    <span className={styles.input}>
                      <Package aria-hidden="true" />
                      <select required value={config.rewardProductId || ''} onChange={event => { const product = products.find(item => item.id === event.target.value); setConfig({ ...config, rewardProductId: event.target.value || null, rewardValue: null, rewardDescription: product ? `${product.name} de regalo` : '' }); }}>
                        <option value="">Selecciona un producto</option>
                        {products.filter(product => product.isAvailable && product.sellBy !== 'WEIGHT' && !product.isAdultOnly).map(product => <option key={product.id} value={product.id}>{product.name}</option>)}
                      </select>
                    </span>
                  </label>
                ) : (
                  <label className={styles.field}>
                    <span className={styles.labelRow}>{config.rewardKind === 'PERCENT' ? 'Descuento (%)' : 'Descuento (MXN)'} <em>*</em></span>
                    <span className={styles.input}>
                      {config.rewardKind === 'PERCENT' ? <Percent aria-hidden="true" /> : <DollarSign aria-hidden="true" />}
                      <input type="number" inputMode="decimal" required min={config.rewardKind === 'PERCENT' ? 1 : .01} max={config.rewardKind === 'PERCENT' ? 100 : 5000} step={config.rewardKind === 'PERCENT' ? 1 : .01} value={rewardValueInput} onChange={event => { const raw = event.target.value; const value = raw === '' ? 0 : config.rewardKind === 'PERCENT' ? Number(raw) : Math.round(Number(raw) * 100); setConfig({ ...config, rewardValue: value, rewardDescription: value > 0 ? (config.rewardKind === 'PERCENT' ? `${value}% de descuento` : `$${(value / 100).toFixed(2)} de descuento`) : '' }); }} />
                      <span className={styles.unit}>{config.rewardKind === 'PERCENT' ? '%' : 'MXN'}</span>
                    </span>
                  </label>
                )}

                <label className={`${styles.field} ${config.rewardKind === 'PRODUCT' ? styles.fieldWide : ''}`}>
                  <span className={styles.labelRow}>Nombre de la recompensa <em>*</em></span>
                  <span className={styles.input}>
                    <Tag aria-hidden="true" />
                    <input required minLength={3} maxLength={200} value={config.rewardDescription} onChange={event => setConfig({ ...config, rewardDescription: event.target.value })} placeholder="Ej. Papas de regalo" />
                  </span>
                </label>
              </div>
            </fieldset>

            {error && <div className={`${styles.feedback} ${styles.isError}`} role="alert"><CircleAlert aria-hidden="true" /><p>{error}</p></div>}
            {saved && <div className={`${styles.feedback} ${styles.isSuccess}`} role="status"><CircleCheck aria-hidden="true" /><p>Cambios guardados.</p></div>}

            <div className={styles.actions}>
              <button type="submit" className={styles.primaryButton} disabled={saving}>
                {saving ? <Loader2 className={styles.spin} aria-hidden="true" /> : <Save aria-hidden="true" />}
                {saving ? 'Guardando…' : 'Guardar cambios'}
              </button>
            </div>
          </form>

          <aside className={`${styles.card} ${styles.preview}`} aria-label="Vista previa de la tarjeta de fidelidad">
            <div className={styles.cardHead}>
              <span className={styles.headingIcon} aria-hidden="true"><Eye /></span>
              <div className={styles.headingCopy}>
                <h2>Vista previa</h2>
                <p>Así se ve la tarjeta en el celular.</p>
              </div>
            </div>

            <div className={styles.cardPreview}>
              <div className={styles.cardPreviewFrame}>
                <LoyaltyCard logoUrl={brandLogo} fallbackLogoUrl={logo.src} goal={config.stampGoal} stamps={Math.min(3, Math.max(0, config.stampGoal - 1))} reward={config.rewardDescription} terms={config.stampTerms} preview />
              </div>
            </div>
            <p className={styles.previewNote}>Tamaño real en un celular de 390 px.</p>
          </aside>
        </div>
      </>
    )}
  </section>;
}
