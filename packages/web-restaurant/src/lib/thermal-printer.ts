// Preferencias de impresión térmica guardadas en ESTE teléfono. No son
// configuración de la cuenta: cada dispositivo puede tener su impresora.
export const THERMAL_PRINTER_KEY = 'sadel.restaurant.bluetoothPrinter';
export const THERMAL_PRINTER_NAME_KEY = 'sadel.restaurant.bluetoothPrinterName';
export const THERMAL_PAPER_WIDTH_KEY = 'sadel.restaurant.paperWidth';
export const PRINT_DOCUMENTS_KEY = 'sadel.restaurant.printDocuments';
export type PrintDocuments = 'kitchen' | 'receipt' | 'both';

export function parsePrintDocuments(value: string | null): PrintDocuments {
  return value === 'receipt' || value === 'both' ? value : 'kitchen';
}

export function selectedPrintDocuments(mode: PrintDocuments): Array<'kitchen' | 'receipt'> {
  return mode === 'both' ? ['kitchen', 'receipt'] : [mode];
}
