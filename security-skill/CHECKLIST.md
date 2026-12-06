# Checklist de seguridad — Modelo Maestro → Subcuentas

Ejecutar **antes** de dar por terminada cualquier implementación que use este modelo.

## Nivel invulnerable

- [ ] Tokens de sesión guardados como SHA-256, nunca en texto plano
- [ ] Migración de sesiones antiguas sin forzar re-login
- [ ] Throttle persistente en BD (10 fallos / 10 min) en login, recuperación y canje
- [ ] `Retry-After` presente en respuestas 429
- [ ] `safeEqual` en el código de registro, no `===`
- [ ] Respaldo sin `privateKey`, `publicJwk` ni `throttle`
- [ ] Auditoría con `hash`/`prevHash` y cadena verificable
- [ ] Cookie `Secure` en producción
- [ ] Sesiones con expiración (7 días) y enlaces con 10 min
- [ ] Cambio de contraseña cierra todas las sesiones
- [ ] Mantenimiento destructivo devuelve 401 sin secreto

## Autenticación

- [ ] Registro con código de configuración incorrecto → `403`
- [ ] Registro sin código cuando el secreto está configurado → `403`
- [ ] Login con contraseña incorrecta → `401` **y** entrada de auditoría
- [ ] Login con email en mayúsculas → funciona (normalizar a minúsculas)
- [ ] Contraseña < 8 caracteres → `400`
- [ ] Recuperación con código incorrecto → `403`; con correcto → cambia `salt`/`hash`
- [ ] Tras recuperar: contraseña vieja → `401`, nueva → `200`
- [ ] Tras recuperar: sesiones anteriores → `401`
- [ ] Cambio de contraseña autenticado exige la contraseña actual
- [ ] 10 intentos fallidos de login → `429` con `Retry-After`
- [ ] Comparación de secretos con `timingSafeEqual` (no `===`)

## Sesiones y dispositivos

- [ ] Cookies `HttpOnly`, `SameSite`, `Path`, `Max-Age`
- [ ] Token copiado a otro dispositivo (distinto `X-Device-Id`) → `403`
- [ ] Solicitud sin `X-Device-Id` → `403`
- [ ] Subcuenta revocada → `403` inmediato en todas las rutas
- [ ] Enlace `link` se puede canjear **una sola vez**
- [ ] Enlace vencido → `401`
- [ ] Enlace nuevo en el cliente **sustituye** al token cacheado
- [ ] Token cacheado inválido se descarta y se valida con `/api/sub/me`
- [ ] Logout elimina sesión en servidor **y** cookie

## RBAC y políticas

- [ ] Sesión de subcuenta nunca accede a rutas `/api/master/*`
- [ ] `readOnly: true` → `403` en `PUT`
- [ ] `maxBudget` excedido → `403`
- [ ] Ahorro **reducido** → `403`; ahorro **nuevo** (sin reducir) → `200`
- [ ] `canModifyRules: false` → el servidor ignora `settings` del cliente
- [ ] `visiblePockets` filtra `GET` y conserva los ocultos en `PUT`
- [ ] Todo límite se valida en servidor, no solo en UI

## PIN y cliente descargable

- [ ] Exportar sin PIN asignado → `400`
- [ ] PIN < 4 o > 8 dígitos → `400`
- [ ] 5 PIN erróneos → `429`
- [ ] Token firmado alterado → rechazado por verificación RSA
- [ ] Token con `exp` vencido → rechazado
- [ ] Token con `deviceId` distinto → rechazado
- [ ] HTML **no contiene** `privateKey`, correo ni contraseña maestra
- [ ] Caché local descifrada solo con el PIN correcto
- [ ] Auto-bloqueo tras 5 min de inactividad

## Persistencia y respaldos

- [ ] Guardar, recargar y verificar que el dato sigue (multi-instancia)
- [ ] Tras cargar del servidor, no se reenvía el mismo estado
- [ ] Si el guardado falla: aviso visible + copia local + reintento
- [ ] Al recuperar, los movimientos locales ausentes se reenvían
- [ ] GitHub `db.json` no contiene `privateKey`/`publicJwk`
- [ ] Backup fechado se crea y se espera antes de responder
- [ ] Restaurar backup conserva `salt`/`hash` y claves RSA
- [ ] Cron protegido por `CRON_SECRET`

## Auditoría

- [ ] Eventos sensibles registrados con `masterId`, `subId`, `action`, `deviceId`, `at`
- [ ] `login-fallido`, `pin.verify.failed` y `access.revoked` presentes
- [ ] Maestro solo ve los logs de sus subcuentas
- [ ] Tope de entradas aplicado (p. ej. 2000)
