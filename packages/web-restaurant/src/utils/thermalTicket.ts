// Comanda para impresoras térmicas Bluetooth clásicas (ESC/POS).
//
// El panel web usa `generateTicketHtml` para el diálogo del sistema, pero una
// térmica Bluetooth no imprime HTML: recibe bytes ESC/POS. Este módulo arma el
// texto con el ancho real de columnas (32 para 58 mm, 48 para 80 mm), añade los
// comandos de alineación/negrita/corte y sanea todo dato del cliente para que
// una nota no pueda inyectar comandos de control en la impresora.
//
// Codificación: el plugin nativo envía en IBM850 (CP850), que cubre los acentos
// del español. Los caracteres fuera de ese juego (emojis, símbolos raros) se
// sustituyen o eliminan para no imprimir basura.

import { formatCustomerAddress, formatCustomerName, formatCustomerPhone } from '../lib/order-contact';

export type ThermalPaperWidth = '58mm' | '80mm';

export type ThermalStore = {
  name: string;
  address?: string | null;
  phone?: string | null;
};

export type ThermalTicketOptions = {
  paperWidth?: ThermalPaperWidth;
  document?: 'kitchen' | 'receipt';
  /** Columnas de la fuente normal. 32 (58 mm) / 48 (80 mm) por defecto. */
  columns?: number;
};

const ESC = '\x1b';

/** Comandos ESC/POS usados. `!` fija el tamaño de la fuente. */
const CMD = {
  // Inicializa y selecciona CP850 (el plugin envía IBM850). Debe ir DESPUÉS
  // de cualquier ESC @ para que el acento no se pierda.
  init: `${ESC}@${ESC}t\x02`,
  alignLeft: `${ESC}a\x00`,
  alignCenter: `${ESC}a\x01`,
  boldOn: `${ESC}E\x01`,
  boldOff: `${ESC}E\x00`,
  normalSize: `${ESC}!\x00`,
  doubleSize: `${ESC}!\x30`,
  cut: `${ESC}d\x03\x1dV\x42\x00`,
};

// Se filtra el rango completo de Latin-1 y los caracteres de control: es
// intencional, no un error de expresiones regulares.
// eslint-disable-next-line no-control-regex
const ACCENT_SAFE = /[^\u0000-\u00ff]/g;

/** Texto imprimible: sin controles, sin emojis, sin saltos de línea internos. */
export function thermalSafeText(value: unknown): string {
  return String(value ?? '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(ACCENT_SAFE, '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Parte el texto en líneas de `columns` caracteres respetando palabras. */
export function wrapThermalText(text: string, columns: number): string[] {
  const width = Math.max(8, Math.floor(columns));
  const words = thermalSafeText(text).split(' ').filter(Boolean);
  if (!words.length) return [];
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if (!current) {
      current = word;
    } else if (current.length + 1 + word.length <= width) {
      current = `${current} ${word}`;
    } else {
      lines.push(current);
      current = word;
    }
    // Una palabra más larga que el papel se corta en trozos imprimibles.
    while (current.length > width) {
      lines.push(current.slice(0, width));
      current = current.slice(width);
    }
  }
  if (current) lines.push(current);
  return lines;
}

function pad(value: string, columns: number): string {
  return value.length >= columns ? value : value + ' '.repeat(columns - value.length);
}

/** Etiqueta a la izquierda y valor a la derecha; si no caben, dos líneas. */
function justify(left: string, right: string, columns: number): string {
  const leftText = thermalSafeText(left);
  const rightText = thermalSafeText(right);
  if (!rightText) return leftText;
  if (!leftText) return rightText.padStart(columns);
  if (leftText.length + 1 + rightText.length <= columns) {
    return pad(leftText, columns - rightText.length) + rightText;
  }
  return `${leftText}\n${rightText.padStart(columns)}`;
}

function money(amount: unknown): string {
  const value = Number(amount);
  if (!Number.isFinite(value)) return '$0.00';
  return `$${value.toFixed(2)}`;
}

function rule(columns: number, char = '-'): string {
  return char.repeat(columns);
}

function orderLabel(order: any): string {
  const counter = Number(order?.dailyCounter);
  if (Number.isFinite(counter) && counter > 0) return String(Math.trunc(counter)).padStart(2, '0');
  const reference = thermalSafeText(order?.orderReference);
  return reference ? reference.slice(-6).toUpperCase() : 'S/N';
}

function paymentLabel(order: any): string {
  const labels: Record<string, string> = {
    CASH: 'EFECTIVO',
    CARD: 'TARJETA',
    CREDIT_CARD: 'TARJETA',
    DEBIT_CARD: 'TARJETA',
    DIGITAL_WALLET: 'TARJETA',
    TRANSFER: 'TRANSFERENCIA',
  };
  const raw = thermalSafeText(order?.paymentMethod);
  return labels[raw] || raw || 'POR CONFIRMAR';
}

function isDeliveryOrder(order: any): boolean {
  return order?.type === 'DELIVERY' || order?.fulfillmentType === 'DELIVERY';
}

function formatMoment(value: unknown): string {
  const date = value ? new Date(value as string) : new Date();
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('es-MX', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

function itemPrice(item: any): string {
  const total = Number(item?.unitPrice) * Number(item?.quantity);
  return Number.isFinite(total) ? money(total) : '';
}

function buildItemLines(item: any, columns: number, kitchen: boolean): string[] {
  const quantity = Number(item?.quantity) > 0 ? Math.trunc(Number(item.quantity)) : 1;
  const name = thermalSafeText(item?.product?.name || item?.name || 'Producto');
  const weight = Number(item?.weightG);
  const weightLabel = Number.isFinite(weight) && weight > 0 ? ` (${weight} g)` : '';
  const price = kitchen ? '' : itemPrice(item);
  const lines = wrapThermalText(`${quantity}x ${name}${weightLabel}`, columns);
  if (price) {
    const last = lines.pop() || '';
    lines.push(justify(last, price, columns));
  }

  const options = Array.isArray(item?.options) ? item.options : [];
  for (const option of options) {
    const optionName = thermalSafeText(option?.name);
    if (!optionName) continue;
    const extra = !kitchen && Number(option?.price) > 0 ? ` (+${money(option.price)})` : '';
    for (const line of wrapThermalText(`  + ${optionName}${extra}`, columns)) lines.push(line);
  }

  const notes = thermalSafeText(item?.specialInstructions);
  if (notes) {
    for (const line of wrapThermalText(`  NOTA: ${notes}`, columns)) lines.push(line);
  }
  return lines;
}

/**
 * Comanda completa lista para enviar a la impresora térmica.
 * Devuelve una cadena con comandos ESC/POS incrustados.
 */
export function buildThermalTicket(
  order: any,
  store: ThermalStore,
  dailyCounter?: number | null,
  options: ThermalTicketOptions = {}
): string {
  const paperWidth: ThermalPaperWidth = options.paperWidth === '58mm' ? '58mm' : '80mm';
  const columns = Math.max(24, Math.floor(options.columns || (paperWidth === '58mm' ? 32 : 48)));
  const parts: string[] = [CMD.init];
  const kitchen = options.document === 'kitchen';

  // Encabezado de la tienda
  parts.push(CMD.alignCenter, CMD.boldOn, CMD.normalSize);
  for (const line of wrapThermalText(thermalSafeText(store?.name).toUpperCase() || 'WINGSLAB', columns)) {
    parts.push(`${line}\n`);
  }
  parts.push(CMD.boldOff);
  parts.push(`${kitchen ? 'COMANDA DE COCINA' : 'TICKET DE VENTA'}\n`);
  const storeAddress = thermalSafeText(store?.address);
  if (storeAddress) {
    for (const line of wrapThermalText(storeAddress, columns)) parts.push(`${line}\n`);
  }
  const storePhone = thermalSafeText(store?.phone);
  if (storePhone) parts.push(`Tel: ${storePhone}\n`);
  parts.push(`${rule(columns, '=')}\n`, CMD.alignLeft);

  // Folio y tipo de servicio
  parts.push(CMD.alignCenter, CMD.boldOn, `${isDeliveryOrder(order) ? 'DOMICILIO' : 'PARA RECOGER'}\n`, CMD.boldOff);
  parts.push(CMD.doubleSize, `#${orderLabel({ ...order, dailyCounter: dailyCounter ?? order?.dailyCounter })}\n`, CMD.normalSize);
  const moment = formatMoment(order?.createdAt);
  if (moment) parts.push(`${moment}\n`);
  parts.push(CMD.alignLeft);
  parts.push(`${rule(columns)}\n`);

  // Cliente
  const user = order?.customer?.user;
  const customerName = thermalSafeText(formatCustomerName(user)) || 'Cliente';
  for (const line of wrapThermalText(`CLIENTE: ${customerName}`, columns)) parts.push(`${line}\n`);
  const phone = thermalSafeText(formatCustomerPhone(user?.phone));
  if (!kitchen && phone) parts.push(`TEL: ${phone}\n`);
  if (!kitchen && isDeliveryOrder(order)) {
    const address = thermalSafeText(formatCustomerAddress(order?.address));
    if (address) {
      for (const line of wrapThermalText(`DIR: ${address}`, columns)) parts.push(`${line}\n`);
    }
  }
  if (!kitchen) parts.push(`PAGO: ${paymentLabel(order)}\n`);
  const scheduled = order?.scheduledDeliveryAt || order?.estimatedDeliveryTime;
  if (scheduled) {
    const label = formatMoment(scheduled);
    if (label) parts.push(`${isDeliveryOrder(order) ? 'ENTREGA' : 'RECOGER'}: ${label}\n`);
  }
  parts.push(`${rule(columns)}\n`);

  // Productos
  const items: any[] = Array.isArray(order?.items) ? order.items : [];
  if (!items.length) {
    parts.push('SIN PRODUCTOS DETALLADOS\n');
  } else {
    for (const item of items) {
      for (const line of buildItemLines(item, columns, kitchen)) parts.push(`${line}\n`);
    }
  }

  const orderNotes = thermalSafeText(order?.notes);
  if (orderNotes) {
    parts.push(`${rule(columns)}\n`);
    for (const line of wrapThermalText(`NOTAS: ${orderNotes}`, columns)) parts.push(line, '\n');
  }

  // Totales
  parts.push(`${rule(columns)}\n`);
  const units = items.reduce((total, item) => total + (Number(item?.quantity) || 0), 0);
  if (units > 0) parts.push(`${justify('PIEZAS', String(units), columns)}\n`);
  const subtotal = Number(order?.subtotal);
  if (!kitchen) {
    if (Number.isFinite(subtotal) && subtotal > 0) parts.push(`${justify('SUBTOTAL', money(subtotal), columns)}\n`);
    const discount = Number(order?.promoDiscountAmount);
    if (Number.isFinite(discount) && discount > 0) parts.push(`${justify('DESCUENTO', `-${money(discount)}`, columns)}\n`);
    const tax = Number(order?.taxAmount);
    if (Number.isFinite(tax) && tax > 0) parts.push(`${justify('IMPUESTOS', money(tax), columns)}\n`);
    const serviceFee = Number(order?.serviceFee);
    if (Number.isFinite(serviceFee) && serviceFee > 0) parts.push(`${justify('SERVICIO', money(serviceFee), columns)}\n`);
    const deliveryFee = Number(order?.deliveryFee);
    if (Number.isFinite(deliveryFee) && deliveryFee > 0) parts.push(`${justify('ENVIO', money(deliveryFee), columns)}\n`);
    parts.push(CMD.boldOn, `${justify('TOTAL', money(order?.totalAmount), columns)}\n`, CMD.boldOff);
  }
  parts.push(`${rule(columns, '=')}\n`);

  // Pie
  parts.push(CMD.alignCenter);
  for (const line of wrapThermalText(kitchen ? 'Comanda interna' : 'Ticket de venta', columns)) parts.push(`${line}\n`);
  parts.push(`Impreso ${formatMoment(new Date())}\n`, CMD.alignLeft);
  parts.push(CMD.cut);
  return parts.join('');
}

/** Ticket corto para verificar la impresora desde Ajustes. */
export function buildPrinterTestTicket(store: ThermalStore, options: ThermalTicketOptions = {}): string {
  const paperWidth: ThermalPaperWidth = options.paperWidth === '58mm' ? '58mm' : '80mm';
  const columns = Math.max(24, Math.floor(options.columns || (paperWidth === '58mm' ? 32 : 48)));
  const lines: string[] = [CMD.init, CMD.alignCenter, CMD.boldOn];
  for (const line of wrapThermalText(thermalSafeText(store?.name).toUpperCase() || 'WINGSLAB', columns)) lines.push(`${line}\n`);
  lines.push(CMD.boldOff, `${rule(columns, '=')}\n`, CMD.doubleSize, 'PRUEBA OK', '\n', CMD.normalSize, CMD.alignLeft);
  lines.push(`${rule(columns)}\n`);
  for (const line of wrapThermalText('La impresora esta conectada y responde a ESC/POS.', columns)) lines.push(`${line}\n`);
  if (store?.phone) lines.push(`Tel: ${thermalSafeText(store.phone)}\n`);
  lines.push(`${formatMoment(new Date())}\n`, CMD.cut);
  return lines.join('');
}
