/**
 * Primitiva para futuras operaciones de carrito. Todos los escritores del
 * espacio deben usar el mismo lock; no coordina código antiguo ni otros
 * procesos que escriban directamente en localStorage.
 */
export class CartTransactionUnavailable extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CartTransactionUnavailable';
  }
}

export type CartTransactionDecision<T, R> =
  | { write: true; value: T; result: R }
  | { write: false; result: R };

type CartLockManager = {
  request<T>(name: string, callback: () => T | PromiseLike<T>): Promise<T>;
};

/**
 * El callback lee y decide dentro del lock exclusivo. Un error de lectura,
 * decodificación o escritura rechaza la operación; jamás se sustituye por un
 * carrito vacío. La transacción solo confirma cuando setItem termina.
 */
export async function transactCart<T, R>(options: {
  locks: CartLockManager | null | undefined;
  storage: Pick<Storage, 'getItem' | 'setItem'> | null | undefined;
  lockName: string;
  key: string;
  decode: (raw: string | null) => T;
  encode: (value: T) => string;
  update: (current: T) => CartTransactionDecision<T, R>;
}): Promise<R> {
  const { locks, storage, lockName, key, decode, encode, update } = options;
  if (!locks || !storage) throw new CartTransactionUnavailable('El almacenamiento seguro del carrito no está disponible.');

  return locks.request(lockName, () => {
    let current: T;
    try {
      current = decode(storage.getItem(key));
    } catch {
      throw new CartTransactionUnavailable('No se pudo leer el carrito guardado.');
    }
    const decision = update(current);
    if (decision.write) {
      try {
        storage.setItem(key, encode(decision.value));
      } catch {
        throw new CartTransactionUnavailable('No se pudo guardar el carrito.');
      }
    }
    return decision.result;
  });
}
