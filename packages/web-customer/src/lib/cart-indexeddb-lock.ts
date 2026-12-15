/**
 * IndexedDB serializes readwrite transactions across tabs of the same origin.
 * The cart callback must be synchronous: localStorage is read and written
 * before this transaction releases its lock.
 */
export function createCartIndexedDbLock(factory: IDBFactory) {
  return {
    request<T>(name: string, callback: () => T): Promise<T> {
      return new Promise<T>((resolve, reject) => {
        let open: IDBOpenDBRequest;
        let blocked = false;
        try {
          open = factory.open('wingslab-cart-lock', 1);
        } catch (error) {
          reject(error);
          return;
        }
        open.onupgradeneeded = () => {
          if (!open.result.objectStoreNames.contains('locks')) open.result.createObjectStore('locks');
        };
        open.onerror = () => reject(open.error || new Error('No se pudo abrir el bloqueo del carrito.'));
        open.onblocked = () => {
          blocked = true;
          reject(new Error('El bloqueo del carrito está bloqueado por otra pestaña.'));
        };
        open.onsuccess = () => {
          const db = open.result;
          if (blocked) { db.close(); return; }
          let transaction: IDBTransaction;
          try {
            transaction = db.transaction('locks', 'readwrite');
            const request = transaction.objectStore('locks').get(name);
            let result: T;
            let callbackError: unknown;
            request.onsuccess = () => {
              try {
                result = callback();
                if (result && typeof (result as { then?: unknown }).then === 'function') {
                  throw new Error('La operación del carrito debe ser síncrona.');
                }
              } catch (error) {
                callbackError = error;
                transaction.abort();
              }
            };
            transaction.oncomplete = () => { db.close(); resolve(result); };
            transaction.onabort = () => {
              db.close();
              reject(callbackError || transaction.error || new Error('No se pudo bloquear el carrito.'));
            };
            transaction.onerror = () => { /* onabort handles the failure */ };
          } catch (error) {
            db.close();
            reject(error);
          }
        };
      });
    },
  };
}
