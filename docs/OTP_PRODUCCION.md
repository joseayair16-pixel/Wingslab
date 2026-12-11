# OTP por SMS en producción

Guía operativa del flujo de verificación por SMS (Firebase Phone Auth) del
comensal. Complementa `FIREBASE_SMS_SETUP.md` con lo que debe revisarse antes
de publicar y con las decisiones de seguridad ya implementadas.

## 1. Configuración obligatoria en Firebase / Google Cloud

Sin esto el SMS no sale, aunque el código esté correcto:

- **Plan Blaze** activo en el proyecto. Phone Auth no envía SMS en Spark.
- **Authentication → Settings → SMS region policy**: permitir **México (+52)**.
- **Cuota diaria de SMS** ajustada al volumen esperado (Blaze la permite subir).
- **Alerta de presupuesto** en Google Cloud: cada SMS cuesta ~$0.01–0.06 USD.
- **Authorized domains** con el dominio real de producción (no solo localhost).
- **API key** restringida por HTTP referrer y por API (Identity Toolkit).
- **Test phone numbers desactivados** en producción
  (`firebase.phoneAuthTest.enabled: false`).
- Opcional recomendado: **App Check** con reCAPTCHA Enterprise exigido para
  Phone Auth.

## 2. Controles implementados en el código

| Control | Dónde |
| --- | --- |
| El OTP lo genera y valida Firebase; WingsLab nunca lo ve | `firebase-phone-auth.ts` |
| Verificación de firma, emisor, audiencia, exp y revocación | `firebase-auth.service.ts` |
| Exige `sign_in_provider === 'phone'` | `firebase-auth.service.ts` |
| Amarra el ID token al teléfono solicitado | `auth.routes.ts` (`/confirmar`) |
| Frescura: `auth_time` ≤ 5 min, sin fechas futuras (+60 s de skew) | `auth.routes.ts` |
| Anti-replay del ID token (SHA-256 + Redis `SET NX`) | `auth.routes.ts` |
| Token de inicio de un solo uso (`jti` + Redis `SET NX`) | `auth.routes.ts` |
| Límite de intentos de confirmación por token (5) | `auth.routes.ts` |
| Límite de inicios por teléfono (5/hora) | `auth.routes.ts` |
| Límite por IP como segunda barrera (60/h iniciar, 30/15 min confirmar) | `auth.routes.ts` |
| Timeout de 8 s contra Google | `firebase-auth.service.ts` |
| Token de sesión en memoria, sin `localStorage`, `signOut` al terminar | `AuthModal.tsx` |
| Logs sin teléfono completo (solo últimos 4 dígitos) | `auth.routes.ts` |

## 3. Límites y comportamiento

- **5 inicios por teléfono por hora** es el límite real de usuario. Un fallo de
  reCAPTCHA consume un intento; es deliberado para acotar el costo de SMS.
- **60 inicios por hora por IP** solo frena la enumeración masiva. Debe ser
  holgado porque varias personas pueden compartir una IP (CGNAT).
- **30 confirmaciones por 15 min por IP** y **5 por token de inicio**.
- Los fallos del proveedor (timeout/5xx) **no** consumen intentos del usuario.

## 4. Decisión consciente: enumeración de teléfonos

`/auth/sms-otp/iniciar` responde `PHONE_ALREADY_REGISTERED` (registro) o
`USER_NOT_FOUND` (recuperación). Eso permite saber si un teléfono tiene cuenta.
Se mantiene por UX: el usuario necesita saber que debe iniciar sesión o que no
tiene cuenta. El riesgo se acota con los límites por teléfono e IP.

Si se requiere eliminar por completo, el cambio es mover la comprobación de
existencia de `/iniciar` a `/confirmar`: el SMS se envía siempre y el estado se
revela solo tras verificar el código. Cuesta UX y, en recuperación, envía SMS a
números inexistentes. No se aplicó por ese costo.

## 5. Pendientes antes de publicar

- Rotar y custodiar las credenciales de `backend.firebaseAuth` (mínimo
  privilegio, `0600`, fuera de la imagen).
- Verificar que el proxy de producción inyecte `X-Forwarded-For` y que
  `trustProxy` confíe en él; de lo contrario los límites por IP ven la IP del
  contenedor.
- Confirmar que `CORS_ORIGIN` tenga el dominio real (hoy el valor por defecto es
  `*`).
- Probar entrega real con Telcel/AT&T/Movistar, incluyendo números con y sin el
  `1` después de `+52`.
- Configurar alertas por tasa de éxito de `/iniciar` y `/confirmar`, y por
  `auth/quota-exceeded` / `auth/too-many-requests`.
