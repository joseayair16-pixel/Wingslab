import { isNativePlatform, nativePrintHtml } from '../lib/native';

// Error tipado para que el caller distinga fallo de impresión nativa del resto.
export class NativePrintError extends Error {
  constructor() {
    super('NATIVE_PRINT_FAILED');
    this.name = 'NativePrintError';
  }
}

export async function printHtmlString(htmlString: string, title = 'Impresión') {
  const safeTitle = title.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  if (isNativePlatform()) {
    // En la app nativa existe el PrintManager de Android vía plugin Capacitor.
    // Si falla, NO caer al flujo web: window.print() en un WebView no hace nada
    // útil y el error termina siendo confuso para el usuario.
    const printed = await nativePrintHtml(`<!DOCTYPE html>
        <html>
          <head>
            <title>${safeTitle}</title>
            <meta charset="utf-8">
            <style>
              @page {
                margin: 0; /* Important for thermal printers */
              }
              body {
                margin: 0;
                padding: 10px;
                background-color: white;
                -webkit-print-color-adjust: exact !important;
                print-color-adjust: exact !important;
              }
            </style>
          </head>
          <body>
            ${htmlString}
          </body>
        </html>`);
    if (printed) return;
    throw new NativePrintError();
  }

  return new Promise<void>((resolve, reject) => {
    try {
      const iframe = document.createElement('iframe');
      // Set iframe to be practically invisible but still part of the document flow
      iframe.style.position = 'fixed';
      iframe.style.right = '0';
      iframe.style.bottom = '0';
      iframe.style.width = '0';
      iframe.style.height = '0';
      iframe.style.border = '0';

      document.body.appendChild(iframe);

      const iframeDoc = iframe.contentWindow?.document;
      if (!iframeDoc) {
        document.body.removeChild(iframe);
        throw new Error('No se pudo acceder al documento del iframe para imprimir');
      }

      let started = false;
      const startPrint = () => {
        if (started) return;
        started = true;
        try {
          const printWindow = iframe.contentWindow;
          if (!printWindow || typeof printWindow.print !== 'function') throw new Error('La impresión no está disponible.');
          printWindow.focus();
          printWindow.print();
          setTimeout(() => {
            if (document.body.contains(iframe)) document.body.removeChild(iframe);
            resolve();
          }, 1000);
        } catch (error) {
          if (document.body.contains(iframe)) document.body.removeChild(iframe);
          reject(error);
        }
      };
      iframe.onload = () => { setTimeout(startPrint, 500); };

      iframeDoc.open();
      iframeDoc.write(`
        <!DOCTYPE html>
        <html>
          <head>
            <title>${safeTitle}</title>
            <meta charset="utf-8">
            <style>
              /* Base resets and print specific styles */
              @page {
                margin: 0; /* Important for thermal printers */
              }
              body {
                margin: 0;
                padding: 10px;
                background-color: white;
                -webkit-print-color-adjust: exact !important;
                color-adjust: exact !important;
                print-color-adjust: exact !important;
              }
            </style>
          </head>
          <body>
            ${htmlString}
          </body>
        </html>
      `);
      iframeDoc.close();

      // Fallback if onload doesn't fire; the guard prevents duplicate dialogs.
      setTimeout(startPrint, 2000);

    } catch (error) {
      reject(error);
    }
  });
}
