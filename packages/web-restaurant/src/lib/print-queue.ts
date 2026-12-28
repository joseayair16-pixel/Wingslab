export type PrintQueue = {
  readonly pending: number;
  enqueue<T>(task: () => Promise<T>): Promise<T>;
};

/**
 * Serializa trabajos de impresión para que dos comandas nunca abran un socket
 * Bluetooth o un diálogo de impresión al mismo tiempo. Un fallo en un trabajo
 * no bloquea los siguientes y el error se propaga solo al llamador de ese job.
 */
export function createPrintQueue(): PrintQueue {
  let tail: Promise<void> = Promise.resolve();
  let pending = 0;

  return {
    get pending() {
      return pending;
    },
    enqueue<T>(task: () => Promise<T>): Promise<T> {
      pending += 1;
      const run = tail.then(task, task);
      tail = run.then(() => undefined, () => undefined).finally(() => {
        pending -= 1;
      });
      return run;
    },
  };
}
