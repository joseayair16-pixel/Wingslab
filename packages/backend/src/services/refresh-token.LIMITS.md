# Rotación de refresh de cliente

Cada refresh vigente admite una sola rotación: la revocación condicional y la
creación del sucesor ocurren en la misma transacción. Las peticiones que pierden
la carrera reciben el resultado de token inválido. Esto también aplica a varias
pestañas que compartan el mismo refresh: deben coordinar la renovación y
compartir el nuevo token; de lo contrario una pestaña puede interpretar el
rechazo como cierre de sesión. Este cambio no implementa esa coordinación.

Si se confirma la transacción pero se pierde la respuesta, el token anterior ya
no sirve y el cliente no dispone del sucesor; reintentar el anterior se rechaza
y puede ser necesario iniciar sesión de nuevo. No hay ventana de gracia ni
recuperación idempotente. Una falla de base de datos antes de confirmar revierte
la transacción y se propaga como error, en lugar de tratarla como token inválido.
