type ArrivalSession = { token?: string | null; user?: { id?: string } | null };

// El identificador de sesión permite rotar el token sin aceptar otra cuenta.
// En sesiones antiguas sin identificador, solo es seguro aceptar el token original.
export function isArrivalSessionCurrent(
  current: ArrivalSession,
  currentSessionId: string | null,
  expected: { token: string; userId: string; sessionId: string | null },
  allowTokenRotation = false,
) {
  return !!current.token && current.user?.id === expected.userId &&
    currentSessionId === expected.sessionId &&
    (current.token === expected.token || (allowTokenRotation && expected.sessionId !== null));
}
