import { createRestaurantSessionV2Store, RestaurantSessionV2 } from '../../../shared/src/restaurant-session-v2-store';
import { RestaurantHttpCoordinator } from './restaurant-session-v2-http';

/** Adapta el store compartido sin interpretar ni ocultar fallos de red o persistencia. */
export function createRestaurantSessionV2Coordinator(
  store: ReturnType<typeof createRestaurantSessionV2Store>,
): RestaurantHttpCoordinator<RestaurantSessionV2> {
  return {
    read: store.read,
    sameIdentity: (a, b) => a.generation === b.generation,
    refresh: store.refreshResult,
    logout: store.logout,
    closeIfCurrent: store.closeIfCurrent,
  };
}
