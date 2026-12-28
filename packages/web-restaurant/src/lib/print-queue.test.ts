import { createPrintQueue } from './print-queue';

describe('cola de impresión serializada', () => {
  it('ejecuta los trabajos en orden, uno a la vez', async () => {
    const queue = createPrintQueue();
    const events: string[] = [];
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>(resolve => { releaseFirst = resolve; });

    const first = queue.enqueue(async () => {
      events.push('first:start');
      await firstGate;
      events.push('first:end');
      return 1;
    });
    const second = queue.enqueue(async () => {
      events.push('second:start');
      events.push('second:end');
      return 2;
    });

    expect(queue.pending).toBe(2);
    await Promise.resolve();
    expect(events).toEqual(['first:start']);
    releaseFirst();
    await expect(Promise.all([first, second])).resolves.toEqual([1, 2]);
    expect(events).toEqual(['first:start', 'first:end', 'second:start', 'second:end']);
    expect(queue.pending).toBe(0);
  });

  it('un fallo no detiene los siguientes trabajos y el error llega al llamador', async () => {
    const queue = createPrintQueue();
    const events: string[] = [];

    const failing = queue.enqueue(async () => {
      events.push('fail');
      throw new Error('impresora desconectada');
    });
    const next = queue.enqueue(async () => {
      events.push('next');
      return 'ok';
    });

    await expect(failing).rejects.toThrow('impresora desconectada');
    await expect(next).resolves.toBe('ok');
    expect(events).toEqual(['fail', 'next']);
    expect(queue.pending).toBe(0);
  });
});
