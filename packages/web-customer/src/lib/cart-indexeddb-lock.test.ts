import { createCartIndexedDbLock } from './cart-indexeddb-lock';

function fakeFactory() {
  let tail = Promise.resolve();
  const factory = {
    open: () => {
      const open: any = {};
      queueMicrotask(() => {
        open.result = {
          objectStoreNames: { contains: () => true },
          close: () => {},
          transaction: () => {
            const tx: any = {};
            const request: any = {};
            tx.objectStore = () => ({ get: () => request });
            tx.abort = () => queueMicrotask(() => tx.onabort?.());
            tail = tail.then(() => new Promise<void>(done => {
              request.onsuccess();
              queueMicrotask(() => { tx.oncomplete?.(); done(); });
            }));
            return tx;
          },
        };
        open.onsuccess();
      });
      return open;
    },
  };
  return factory as unknown as IDBFactory;
}

test('serializa operaciones del carrito compartidas por varias instancias', async () => {
  const factory = fakeFactory();
  const first = createCartIndexedDbLock(factory);
  const second = createCartIndexedDbLock(factory);
  let value = 0;
  await Promise.all([
    first.request('cart', () => { value += 1; }),
    second.request('cart', () => { value += 1; }),
  ]);
  expect(value).toBe(2);
});

test('rechaza si IndexedDB no se puede abrir y no ejecuta la operación', async () => {
  const callback = jest.fn();
  const factory = { open: () => { throw new Error('denegado'); } } as unknown as IDBFactory;
  await expect(createCartIndexedDbLock(factory).request('cart', callback)).rejects.toThrow('denegado');
  expect(callback).not.toHaveBeenCalled();
});
