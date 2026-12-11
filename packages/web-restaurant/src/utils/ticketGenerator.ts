import { formatCustomerAddress, formatCustomerName, formatCustomerPhone } from '../lib/order-contact';

function formatCurrency(amount: number) {
  return new Intl.NumberFormat('es-MX', {
    style: 'currency',
    currency: 'MXN',
  }).format(amount);
}

export type TicketPaperWidth = '58mm' | '80mm';

type TicketOptions = {
  document?: 'kitchen' | 'receipt';
  /** Ancho del papel térmico. Default 80mm. */
  paperWidth?: TicketPaperWidth;
  /** Datos de la sucursal que se imprimen bajo el nombre. */
  store?: { address?: string | null; phone?: string | null } | null;
};

function escapeHtml(text: unknown): string {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const PAYMENT_LABEL: Record<string, string> = {
  CASH: 'EFECTIVO',
  CARD: 'TARJETA',
  CREDIT_CARD: 'TARJETA',
  DEBIT_CARD: 'TARJETA',
  DIGITAL_WALLET: 'TARJETA',
  TRANSFER: 'TRANSFERENCIA',
};

/**
 * Plantilla de comanda/ticket térmico profesional:
 * - Sin emojis (las térmicas monocromo los imprimen corruptos).
 * - Separadores con borde dashed real (no hacks de guiones).
 * - Ancho configurable 58/80mm.
 * - Incluye método de pago, notas, entrega programada y total de piezas.
 */
export function generateTicketHtml(
  order: any,
  restaurantName: string,
  dailyCounter?: number,
  options: TicketOptions = {}
) {
  const paperWidth: TicketPaperWidth = options.paperWidth === '58mm' ? '58mm' : '80mm';
  const kitchen = options.document === 'kitchen';

  const orderNumber = dailyCounter
    ? `#${String(dailyCounter).padStart(2, '0')}`
    : order.orderReference?.slice(-6) || 'N/A';

  const orderDate = order.createdAt
    ? new Date(order.createdAt).toLocaleString('es-MX', {
        dateStyle: 'short',
        timeStyle: 'short',
        hour12: true,
      })
    : new Date().toLocaleString('es-MX');

  const user = order.customer?.user;
  const customerName = escapeHtml(formatCustomerName(user) || 'Cliente');
  const customerPhone = escapeHtml(formatCustomerPhone(user?.phone));

  const isDelivery = order.type === 'DELIVERY' || order.fulfillmentType === 'DELIVERY';
  const address = isDelivery ? escapeHtml(formatCustomerAddress(order.address)) : null;

  const paymentLabel = PAYMENT_LABEL[order.paymentMethod] || 'POR CONFIRMAR';

  // Entrega programada (si aplica)
  const scheduledRaw = order.scheduledDeliveryAt || order.estimatedDeliveryTime || null;
  const scheduledLabel = scheduledRaw
    ? new Date(scheduledRaw).toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short', hour12: true })
    : null;

  // Total de piezas y notas
  const items: any[] = Array.isArray(order.items) ? order.items : [];
  const totalUnits = items.reduce((acc, item) => acc + (Number(item.quantity) || 0), 0);
  const orderNotes = typeof order.notes === 'string' ? order.notes.trim() : '';
  const storeAddress = options.store?.address ? escapeHtml(String(options.store.address).trim()) : '';
  const storePhone = options.store?.phone ? escapeHtml(String(options.store.phone).trim()) : '';
  const orderReference = order.orderReference ? escapeHtml(String(order.orderReference)) : '';

  const itemsHtml = items.length > 0
    ? items
        .map((item: any) => {
          const weight = Number(item.weightG);
          const weightLabel = Number.isFinite(weight) && weight > 0 ? ` (${weight} g)` : '';
          const optionsHtml = Array.isArray(item.options) && item.options.length > 0
            ? `<div class="item-sub">${item.options
                .map((opt: any) => `* ${escapeHtml(opt.name)}${!kitchen && opt.price > 0 ? ` (+${formatCurrency(opt.price)})` : ''}`)
                .join('<br>')}</div>`
            : '';
          const instructionsHtml = item.specialInstructions
            ? `<div class="item-note">NOTA: ${escapeHtml(item.specialInstructions)}</div>`
            : '';
          return `
            <div class="item">
              <div class="item-header">
                <span class="item-qty">${escapeHtml(item.quantity)}x</span>
                <span class="item-name">${escapeHtml(item.product?.name || item.name || 'Producto')}${weightLabel}</span>
                ${kitchen ? '' : `<span class="item-price">${formatCurrency((item.unitPrice || 0) * (item.quantity || 0))}</span>`}
              </div>
              ${optionsHtml}
              ${instructionsHtml}
            </div>`;
        })
        .join('')
    : '<div class="item">Sin productos detallados</div>';

  const notesHtml = orderNotes
    ? `<div class="section"><div class="notes">${escapeHtml(orderNotes)}</div></div>`
    : '';

  return `
    <div class="ticket">
      <div class="header">
        <h1 class="restaurant-name">${escapeHtml(restaurantName)}</h1>
        <div class="order-type">${kitchen ? 'COMANDA DE COCINA' : 'TICKET DE VENTA'}</div>
        ${storeAddress ? `<div class="meta">${storeAddress}</div>` : ''}
        ${storePhone ? `<div class="meta">Tel: ${storePhone}</div>` : ''}
        <div class="meta">${escapeHtml(orderDate)}</div>
        <div class="order-type">${isDelivery ? 'ENTREGA A DOMICILIO' : 'PARA RECOGER EN SUCURSAL'}</div>
        <h2 class="order-number">ORDEN ${escapeHtml(orderNumber)}</h2>
        ${orderReference ? `<div class="meta">Ref: ${orderReference}</div>` : ''}
      </div>

      <div class="rule"></div>

      <div class="section">
        <div class="row"><span class="label">Cliente:</span> ${customerName}</div>
        ${!kitchen ? `<div class="row"><span class="label">Tel:</span> ${customerPhone}</div>` : ''}
        ${!kitchen && address ? `<div class="row"><span class="label">Dir:</span> ${address}</div>` : ''}
        ${!kitchen && paymentLabel ? `<div class="row"><span class="label">Pago:</span> ${escapeHtml(paymentLabel)}</div>` : ''}
        ${scheduledLabel ? `<div class="row"><span class="label">Entrega:</span> ${escapeHtml(scheduledLabel)}</div>` : ''}
      </div>

      <div class="rule"></div>

      <div class="items">
        ${itemsHtml}
      </div>

      <div class="rule"></div>

      ${notesHtml}
      ${notesHtml ? '<div class="rule"></div>' : ''}

      ${!kitchen ? `<div class="totals">
        <div class="totals-row"><span>Piezas:</span><span>${totalUnits}</span></div>
        <div class="totals-row"><span>Subtotal:</span><span>${formatCurrency(order.subtotal || 0)}</span></div>
        ${Number(order.promoDiscountAmount || 0) > 0 ? `<div class="totals-row"><span>Descuento:</span><span>-${formatCurrency(Number(order.promoDiscountAmount))}</span></div>` : ''}
        ${Number(order.taxAmount || 0) > 0 ? `<div class="totals-row"><span>Impuestos:</span><span>${formatCurrency(Number(order.taxAmount))}</span></div>` : ''}
        ${Number(order.serviceFee || 0) > 0 ? `<div class="totals-row"><span>Servicio:</span><span>${formatCurrency(Number(order.serviceFee))}</span></div>` : ''}
        <div class="totals-row"><span>Envío:</span><span>${formatCurrency(order.deliveryFee || 0)}</span></div>
        <div class="totals-row grand-total"><span>TOTAL:</span><span>${formatCurrency(order.totalAmount || 0)}</span></div>
      </div>` : ''}

      <div class="rule"></div>

      <div class="footer">
        <p>${kitchen ? 'Comanda interna' : 'Ticket de venta'}</p>
        ${kitchen ? '' : '<p>Gracias por su preferencia</p>'}
      </div>
    </div>
    <style>
      @page { margin: 0; }
      html, body {
        margin: 0;
        padding: 0;
        background-color: #fff;
        color: #000;
        font-family: 'Courier New', Courier, monospace;
        -webkit-print-color-adjust: exact;
        print-color-adjust: exact;
      }
      .ticket {
        width: ${paperWidth};
        max-width: 100%;
        margin: 0 auto;
        padding: 8px 4px;
        box-sizing: border-box;
      }
      .header { text-align: center; }
      .restaurant-name {
        font-size: ${paperWidth === '58mm' ? '14px' : '16px'};
        font-weight: bold;
        margin: 0 0 2px 0;
        text-transform: uppercase;
        letter-spacing: 0.5px;
      }
      .meta { font-size: 11px; margin-bottom: 4px; }
      .order-type {
        font-weight: bold;
        font-size: 12px;
        padding: 3px 0;
        margin: 2px 0;
        border-top: 1px dashed #000;
        border-bottom: 1px dashed #000;
        letter-spacing: 0.5px;
      }
      .order-number {
        font-size: ${paperWidth === '58mm' ? '20px' : '24px'};
        font-weight: bold;
        margin: 4px 0 0 0;
        letter-spacing: 1px;
      }
      .rule { border-top: 1px dashed #000; margin: 6px 0; }
      .section { font-size: 11px; }
      .row { margin: 2px 0; line-height: 1.35; }
      .label { font-weight: bold; }
      .items { font-size: 12px; }
      .item { margin-bottom: 6px; }
      .item-header {
        display: flex;
        justify-content: space-between;
        align-items: flex-start;
        gap: 4px;
      }
      .item-qty {
        font-weight: bold;
        font-size: 14px;
        min-width: 26px;
      }
      .item-name { flex: 1; min-width: 0; overflow-wrap: anywhere; font-weight: bold; line-height: 1.2; }
      .item-price { font-weight: bold; text-align: right; white-space: nowrap; }
      .item-sub { font-size: 11px; padding-left: 26px; margin-top: 1px; }
      .item-note {
        font-size: 11px;
        padding-left: 26px;
        margin-top: 2px;
        font-weight: bold;
        text-transform: uppercase;
      }
      .notes {
        font-size: 11px;
        font-weight: bold;
        text-transform: uppercase;
        line-height: 1.3;
      }
      .totals { font-size: 12px; }
      .totals-row {
        display: flex;
        justify-content: space-between;
        margin-bottom: 2px;
      }
      .grand-total {
        font-size: ${paperWidth === '58mm' ? '14px' : '16px'};
        font-weight: bold;
        margin-top: 4px;
        padding-top: 4px;
        border-top: 1px dashed #000;
      }
      .footer { text-align: center; font-size: 10px; margin-top: 10px; }
      .footer p { margin: 2px 0; }
    </style>
  `;
}
