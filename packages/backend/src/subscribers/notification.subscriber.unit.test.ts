import Fastify from 'fastify';
import { appEvents } from '../utils/events';
import { setupNotificationSubscribers } from './notification.subscriber';

describe('notification subscriber lifecycle', () => {
  test('repeated server create/close cycles do not accumulate or remove other listeners', async () => {
    const statusListener = jest.fn();
    const assignedListener = jest.fn();
    appEvents.on('order.status_changed', statusListener);
    appEvents.on('order.driver_auto_assigned_on_free_slot', assignedListener);
    const statusBefore = appEvents.listenerCount('order.status_changed');
    const assignedBefore = appEvents.listenerCount('order.driver_auto_assigned_on_free_slot');

    try {
      for (let i = 0; i < 4; i += 1) {
        const app = Fastify();
        setupNotificationSubscribers(app as any);
        expect(appEvents.listenerCount('order.status_changed')).toBe(statusBefore + 1);
        expect(appEvents.listenerCount('order.driver_auto_assigned_on_free_slot')).toBe(assignedBefore + 1);
        await app.close();
        expect(appEvents.listenerCount('order.status_changed')).toBe(statusBefore);
        expect(appEvents.listenerCount('order.driver_auto_assigned_on_free_slot')).toBe(assignedBefore);
      }

      expect(appEvents.listeners('order.status_changed')).toContain(statusListener);
      expect(appEvents.listeners('order.driver_auto_assigned_on_free_slot')).toContain(assignedListener);
    } finally {
      appEvents.off('order.status_changed', statusListener);
      appEvents.off('order.driver_auto_assigned_on_free_slot', assignedListener);
    }
  });

  test('returned disposer is idempotent', async () => {
    const app = Fastify();
    const dispose = setupNotificationSubscribers(app as any);
    const statusBeforeDispose = appEvents.listenerCount('order.status_changed');
    dispose();
    dispose();
    expect(appEvents.listenerCount('order.status_changed')).toBe(statusBeforeDispose - 1);
    await app.close();
  });
});
