/** Identificador visible para el restaurante; nunca sustituirlo por la referencia interna. */
export function restaurantOrderLabel(dailyCounter: number | null | undefined): string {
  return Number.isSafeInteger(dailyCounter) && (dailyCounter as number) > 0
    ? `Pedido #${dailyCounter}`
    : 'Pedido (número no disponible)';
}
