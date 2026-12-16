'use client';

import { createContext, useCallback, useContext } from 'react';
import { restaurantAuthenticatedJson, type RestaurantAuthenticatedTransport } from './restaurant-authenticated-request';

/** El proveedor debe envolver también los componentes que invocan hooks. */
export const RestaurantAuthenticatedTransportContext = createContext<RestaurantAuthenticatedTransport | undefined>(undefined);
export const RestaurantAuthenticatedTransportProvider = RestaurantAuthenticatedTransportContext.Provider;

export function useRestaurantAuthenticatedTransport(override?: RestaurantAuthenticatedTransport) {
  const transport = useContext(RestaurantAuthenticatedTransportContext);
  return override ?? transport;
}

export function useRestaurantRequestJson() {
  const transport = useRestaurantAuthenticatedTransport();
  return useCallback(<T,>(params: Parameters<typeof restaurantAuthenticatedJson>[1]) =>
    restaurantAuthenticatedJson<T>(transport, params), [transport]);
}
