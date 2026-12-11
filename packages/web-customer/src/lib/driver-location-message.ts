/** Mensajes locales: nunca incluir el texto del navegador, coordenadas ni credenciales. */
export function driverLocationErrorMessage(code?: number): string {
  switch (code) {
    case 1:
      return 'Permiso de ubicación denegado. Permite el acceso a la ubicación en tu dispositivo y navegador.';
    case 2:
      return 'GPS no disponible. Comprueba que la ubicación del dispositivo esté activada.';
    case 3:
      return 'El GPS tardó demasiado en responder. Espera o comprueba la señal de ubicación.';
    default:
      return 'No se pudo obtener la ubicación GPS. Comprueba los permisos y la ubicación del dispositivo.';
  }
}
