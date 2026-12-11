/** Las acciones de cuenta se habilitan únicamente con estados confirmados por el servidor. */
export function driverAccountPhase(status: string): 'preparing' | 'pickup' | 'transit' | 'waiting' {
  if (status === 'PREPARING') return 'preparing';
  if (status === 'READY') return 'pickup';
  if (status === 'IN_TRANSIT') return 'transit';
  return 'waiting';
}
