import { createRestaurantSessionV2Socket } from './restaurant-session-v2-socket';
import { createRestaurantSessionV2Ui } from './restaurant-session-v2-ui';

/**
 * Composición inactiva del ciclo de vida. El creador del socket debe desactivar
 * autoConnect y reconnection y conectar sus eventos de negocio al nuevo socket.
 * Los cambios del store hechos por el socket deben notificar a ui.synchronize().
 */
export function attachRestaurantSessionV2UiSocket(
  ui: ReturnType<typeof createRestaurantSessionV2Ui>,
  socket: ReturnType<typeof createRestaurantSessionV2Socket>,
) {
  const unsubscribe = ui.subscribe(() => socket.synchronize());
  try {
    ui.synchronize();
  } catch (error) {
    unsubscribe();
    socket.disconnect();
    throw error;
  }
  return () => {
    unsubscribe();
    socket.disconnect();
  };
}
