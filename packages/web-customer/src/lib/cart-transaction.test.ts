import { CartTransactionUnavailable, transactCart } from './cart-transaction';

// Dos contextos con memorias privadas comparten únicamente almacenamiento y
// el gestor de locks del origen. Las peticiones se solapan deliberadamente.
function environment() {
  const data = new Map<string, string>();
  const queues = new Map<string, Promise<unknown>>();
  const locks = {
    request<T>(name: string, callback: () => T | PromiseLike<T>): Promise<T> {
      const previous = queues.get(name) ?? Promise.resolve();
      const run = previous.catch(() => {}).then(callback);
      queues.set(name, run);
      return run;
    },
  };
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
  };
  const tab = () => ({
    apply: <R>(update: (current: string[]) => { write: true; value: string[]; result: R } | { write: false; result: R }) =>
      transactCart({
        locks, storage, lockName: 'wingslab:cart', key: 'guest',
        decode: (raw) => raw === null ? [] : JSON.parse(raw) as string[],
        encode: JSON.stringify, update,
      }),
  });
  return { data, locks, storage, tab };
}

describe('núcleo transaccional del carrito', () => {
  it('conserva dos adiciones concurrentes desde contextos independientes', async () => {
    const { tab, data } = environment();
    const a = tab();
    const b = tab();
    await Promise.all([
      a.apply((items) => ({ write: true, value: [...items, 'a'], result: null })),
      b.apply((items) => ({ write: true, value: [...items, 'b'], result: null })),
    ]);
    expect(JSON.parse(data.get('guest')!)).toEqual(['a', 'b']);
  });

  it('no vacía un carrito modificado después de crear el intento de pago', async () => {
    const { tab, data } = environment();
    data.set('guest', JSON.stringify(['a']));
    const expected = JSON.stringify(['a']);
    const otherTab = tab();
    const checkoutTab = tab();
    const [, cleared] = await Promise.all([
      otherTab.apply((items) => ({ write: true, value: [...items, 'b'], result: true })),
      checkoutTab.apply((items) => JSON.stringify(items) === expected
        ? { write: true, value: [], result: true }
        : { write: false, result: false }),
    ]);
    expect(cleared).toBe(false);
    expect(JSON.parse(data.get('guest')!)).toEqual(['a', 'b']);
  });

  it('rechaza sin lock o con datos ilegibles sin sobrescribir', async () => {
    const { tab, data, storage } = environment();
    data.set('guest', '{');
    await expect(tab().apply(() => ({ write: true, value: [], result: true })))
      .rejects.toBeInstanceOf(CartTransactionUnavailable);
    expect(data.get('guest')).toBe('{');
    await expect(transactCart({
      locks: null, storage, lockName: 'lock', key: 'guest',
      decode: () => [], encode: JSON.stringify,
      update: () => ({ write: true, value: [], result: true }),
    })).rejects.toBeInstanceOf(CartTransactionUnavailable);
    expect(data.get('guest')).toBe('{');
  });

  it('rechaza una escritura fallida sin informar éxito', async () => {
    const { locks, storage } = environment();
    storage.setItem = () => { throw new Error('quota'); };
    await expect(transactCart({
      locks, storage, lockName: 'lock', key: 'guest',
      decode: () => [], encode: JSON.stringify,
      update: () => ({ write: true, value: ['a'], result: true }),
    })).rejects.toBeInstanceOf(CartTransactionUnavailable);
  });
});
