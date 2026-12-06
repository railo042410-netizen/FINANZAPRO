---
name: security-master-subaccounts
description: Aplica el modelo de seguridad "cuenta maestra → subcuentas aisladas" (RBAC, sesiones por dispositivo, PIN+token, cifrado local, auditoría, kill switch y respaldos) a proyectos nuevos o existentes, sea cual sea el framework o lenguaje. Usar cuando un sistema tenga un administrador y usuarios delegados con datos privados e independientes.
---

# Modelo de seguridad: Maestro → Subcuentas aisladas

## Cuándo usar este skill

- Un **administrador** debe controlar licencias, permisos y auditoría.
- Varios **delegados** operan datos que no deben compartirse entre ellos ni entre dispositivos.
- Hay cliente web, cliente instalable (PWA) y/o artefacto autocontenido descargable.
- Se requiere recuperación de acceso sin depender de correo, y revocación inmediata.

## Reglas invariantes (no negociables)

1. **El delegado nunca escala al panel maestro.** Middleware separado por rol.
2. **Identidad = sesión + dispositivo.** Un token copiado a otro equipo da 403.
3. **Las políticas se aplican en el servidor**, nunca solo en la UI.
4. **La clave privada y la contraseña maestra jamás salen del servidor.**
5. **Un enlace de un solo uso siempre gana sobre el token guardado en el cliente.**
6. **Nunca reenvíes al servidor lo que acabas de cargar de él.**
7. **Toda escritura se espera (`await`)** antes de responder: en serverless, lo que no se espera no se ejecuta.
8. **Toda acción sensible se audita** con quién, qué, cuándo y dispositivo.
9. **Restaurar un respaldo no cambia credenciales ni invalida tokens.**
10. **Si falla el guardado, el dato se conserva localmente y se reintenta con aviso visible.**

## Flujo de trabajo

1. Lee `SECURITY_MODEL.md` para entender el modelo completo y las lecciones aprendidas.
2. Elige el esquema de `templates/schema.sql` y adáptalo a tu BD.
3. Copia los patrones de `templates/` (son JavaScript/Express de ejemplo; la lógica es portable a cualquier lenguaje):
   - `crypto.js` — hash, comparación segura, tokens, RSA.
   - `auth-middleware.js` — sesiones, roles, dispositivo, CORS por ruta, throttling.
   - `policies.js` — RBAC y reglas de negocio aplicadas en el servidor.
   - `audit.js` — auditoría.
   - `storage.js` — persistencia, refresco entre instancias, saneamiento de respaldos.
   - `client-storage.js` — caché cifrada, enlaces one-time, reintentos.
4. Ejecuta `CHECKLIST.md` completo antes de dar por terminada la implementación.
5. Revisa la tabla de anti-patrones en `SECURITY_MODEL.md` §5.

## Nivel invulnerable (decisiones aplicadas)

Estas decisiones endurecen el modelo base y **ya están probadas** en la instalación de referencia:

1. **Tokens hasheados en reposo.** Las sesiones guardan `tokenHash = SHA-256(token)`, nunca el token. La migración transforma las sesiones antiguas sin desloguear a nadie.
2. **Throttle persistente.** Los intentos fallidos viven en la BD compartida (`throttle`), no en memoria, para que varias instancias serverless bloqueen igual. Aplica a login, recuperación y canje de licencias.
3. **Secretos comparados en tiempo constante en todas partes**, incluido el código de registro (`safeEqual`), no solo en login.
4. **Throttles y claves privadas fuera de los respaldos.** `sanitizeForBackup()` elimina `privateKey`, `publicJwk` y `throttle`.
5. **Cadena de integridad en auditoría:** cada entrada lleva `hash` y `prevHash`; alterar una entrada rompe la cadena.
6. **Cookie `Secure` en producción** (además de `HttpOnly`, `SameSite=Lax`).
7. **Expiración de sesiones** (7 días por defecto; 10 min para enlaces `link`).
8. **Cambio de contraseña cierra todas las sesiones**, no solo la recuperación.
9. **Operaciones destructivas exigen secreto siempre** (`CRON_SECRET` o, si falta, el código de configuración maestro).
10. **Sin escritura en lectura:** `GET` no guarda; el cliente no reenvía lo recién cargado.

## Salida esperada

- Matriz de actores y permisos documentada.
- Esquema de datos con `sessions` tipadas y `auditLogs`.
- Middleware de autorización con 401/403 diferenciados.
- Políticas aplicadas en `GET`/`PUT`.
- Kill switch que elimina sesiones.
- Respaldo saneado y restauración que preserva credenciales.
- Pruebas de seguridad del checklist pasadas.
