# Modelo de seguridad «Maestro → Subcuentas»

Informe completo del sistema implementado en los proyectos *Cuenta Maestra* y *FinanzaPro*, destilado para reutilizarlo en cualquier proyecto, framework o lenguaje.

---

## 1. Idea central

Un **administrador** controla el sistema; varios **delegados** operan datos aislados. El delegado **nunca** puede escalar al panel del administrador y sus datos **no se comparten** entre dispositivos ni entre subcuentas.

Cuatro actores reales:

| Actor | Credencial | Alcance |
|---|---|---|
| Cuenta maestra | Cookie `HttpOnly` `cm_master` | Panel global, licencias, políticas, auditoría |
| Subcuenta (panel) | Cookie `cm_sub` + `X-Device-Id` | Solo sus propios datos |
| Cliente externo (FinanzaPro) | Token `api` en `Authorization: Bearer` + `X-Device-Id` | Solo `GET/PUT /api/sub/finance` |
| Cliente descargable (HTML) | Token RSA firmado + PIN + sesión `api` | Solo su subcuenta, con caché cifrada |

Principios: **defensa en profundidad**, **menor privilegio**, **aislamiento por dispositivo**, **auditabilidad**, **recuperación sin correo**, **persistencia verificable**.

---

## 2. Capas de seguridad

### Capa 1 — Transporte y CORS

- Ocultar cabecera del servidor (`x-powered-by`).
- Limitar el tamaño del cuerpo JSON (`5mb`).
- CORS **diferenciado por ruta**:
  - `/api/sub/*`: refleja el `Origin` (o `*` si es `null`) + `Vary: Origin`. Necesario porque el HTML descargado se abre desde `file://`.
  - Rutas maestro: solo orígenes de la lista blanca.
  - `OPTIONS` → `204`.
- **Lección:** no globalices `Access-Control-Allow-Origin: *`. Aísla el CORS abierto a las rutas que lo necesitan.

### Capa 2 — Contraseñas y secreto de configuración

- Hash con **scrypt** (`scryptSync(password, salt, 64)`), salt aleatorio de 16 bytes.
- Comparación en **tiempo constante**: `timingSafeEqual` con chequeo previo de longitud.
- Registro protegido por `MASTER_SIGNUP_CODE` (secreto de entorno), comparado de forma segura.
- Validaciones: email regex, contraseña ≥ 8, unicidad → `409`.
- Recuperación: correo + código de configuración + nueva contraseña; **cierra todas las sesiones** del maestro y limpia la cookie.
- Cambio autenticado: exige contraseña actual.
- UX: campo con ojo mostrar/ocultar (`aria-label`), para evitar errores de digitación.

### Capa 3 — Sesiones

Tokens de 256 bits (`randomBytes(32).hex`). Cookies: `HttpOnly; SameSite=Lax; Path=/; Max-Age=7d`.

Tipos: `master`, `sub`, `api`, `link`.

- `link`: **un solo uso**, expira en 10 min; se canjea por `api` y se elimina.
- Logout elimina la sesión en servidor **y** la cookie.

### Capa 4 — PIN y cliente autocontenido

- PIN de 4–8 dígitos, hash scrypt con salt propio.
- **Throttle:** 5 intentos / 60 s por subcuenta; `429` + auditoría del fallo.
- La exportación exige que el maestro haya asignado PIN.
- HTML generado contiene **solo** material público:
  - payload firmado **RSA-SHA256** (subId, deviceId, permissions, iat, exp 30 d, nonce);
  - `publicJwk` (nunca la clave privada);
  - `saltBytes` del PIN para derivar la clave local.
- El cliente verifica la firma con WebCrypto **antes** de cualquier otra acción y valida `exp`, `deviceId`, `subId`.
- Clave local: **PBKDF2** (120.000 iteraciones, SHA-256) → **AES-GCM**; caché cifrada con IV aleatorio.
- Cola offline cifrada con vigencia de 72 h; reintentos con backoff.
- **Auto-bloqueo a los 5 min** de inactividad + bloqueo manual.
- **Nunca** incluye correo, contraseña maestra ni clave privada.

### Capa 5 — Aislamiento por dispositivo

- `cm_device_id` (UUID) en `localStorage`.
- `requireSub` exige: token válido **+** header `X-Device-Id` **+** dispositivo incluido en `sub.deviceIds` **+** estado `active`.
- Errores diferenciados: `401` sin sesión, `403` revocado / dispositivo no autorizado.
- Licencias `CM-XXXX-XXXX`: cupo 1–20, vencimiento opcional, autodesactivación tras primer uso.
- Invitaciones `DV-XXXX-XXXX`: un solo uso para agregar dispositivos.
- Revocar un dispositivo elimina sus sesiones y su ID del cupo.

### Capa 6 — RBAC y políticas por subcuenta

`PermissionsPolicy`:

```js
{
  maxBudget: null | number,
  savingsLockPercent: 0..100,
  readOnly: boolean,
  canModifyRules: boolean,
  visiblePockets: string[]
}
```

Aplicadas **en el servidor**, nunca solo en la UI:

| Política | Efecto |
|---|---|
| `readOnly` | `403` en `PUT` |
| `maxBudget` | `403` si gastos del mes > límite |
| `savingsLockPercent` | `403` si se **reduce** el ahorro acumulado |
| `canModifyRules=false` | El servidor ignora `settings` enviados por el cliente |
| `visiblePockets` | Filtra bolsillos en `GET` y reinyecta los ocultos en `PUT` |

**Lección crítica:** la regla de ahorro debe proteger **lo ya acumulado** (comparar contra el estado anterior), no comparar el ahorro total contra un % de los ingresos del payload. Con la comparación antigua, un ingreso con retención por defecto del cliente (15%) bloqueaba **todos** los guardados aunque la política fuera 20% y no se retirara nada.

### Capa 7 — Auditoría

`logAudit(masterId, subId, action, detail, deviceId)` → array con tope de 2000 entradas.

Eventos: `login`, `login-fallido`, `password-recuperada`, `password-cambiada`, `pin.set`, `pin.verify`, `pin.verify.failed`, `standalone.login`, `app.export`, `finance.update`, `policy.update`, `access.revoked`, `backup.restore`, etc.

El maestro solo ve los logs de sus subcuentas (`filter by masterId`, 200 entradas).

### Capa 8 — Kill switch

`POST /api/master/subaccounts/:id/revoke` → `status = revoked` + eliminación de **todas** las sesiones de esa subcuenta. `requireSub` bloquea de inmediato tanto la PWA como el HTML descargado.

### Capa 9 — Persistencia, consistencia y respaldos

- **BD principal:** Supabase, tabla `app_state` con una fila JSONB, accesible con **service role key** (nunca exponer al cliente). Si se usa una clave con RLS, el service role la bypassa; con claves anon, RLS puede devolver `42501`.
- **Respaldo:** repo privado de GitHub con `db.json` (espejo) + `backups/` (retención de 14).
- `sanitizeForGitHub()` elimina `privateKey`/`publicJwk` antes de escribir en GitHub.
- El espejo `db.json` se escribe con **`await`**; el backup fechado se espera en el cron (antes era fire-and-forget y se cortaba al responder).
- Cron diario (`0 3 * * *`) protegido por `CRON_SECRET`.
- La restauración **conserva** `salt`/`hash` y claves RSA del maestro actual: restaurar datos no debe romper el acceso ni invalidar tokens.
- **`refreshDb()`** recarga el estado desde la BD antes de cada petición de API: en serverless, cada instancia tiene copia en memoria; sin esto, una instancia vieja sobrescribe datos recién guardados.

### Capa 10 — Cliente resilient

- No reenviar al servidor lo que se acaba de cargar (evita borrar datos más nuevos).
- Copia local por subcuenta antes de enviar.
- Reintentos automáticos con backoff y aviso visible al usuario («No se guardó … Reintentar»).
- Al cargar, se recuperan movimientos locales ausentes en el servidor.
- Validar el token cacheado contra `/api/sub/me`; **un enlace nuevo siempre gana** sobre el token anterior.

---

## 3. Matriz de confianza

| Acción | Maestro | Subcuenta | Token api | Enlace link |
|---|:---:|:---:|:---:|:---:|
| Panel maestro | ✅ | ❌ | ❌ | ❌ |
| Ver sus finanzas | ✅ | ✅ | ✅ | ❌ |
| Modificar finanzas | ✅ | ✅ (según políticas) | ✅ (según políticas) | ❌ |
| Cambiar políticas | ✅ | ❌ | ❌ | ❌ |
| Asignar PIN | ✅ | ❌ | ❌ | ❌ |
| Exportar app | ✅ | ✅ | ❌ | ❌ |
| Canjear enlace | — | ✅ | ❌ | ✅ (10 min, 1 uso) |
| Ver auditoría | ✅ | ❌ | ❌ | ❌ |

---

## 4. Plantilla portable

### 4.1 Esquema de datos mínimo

```
masters[]   { id, email, salt, hash, privateKey?, publicJwk?, createdAt }
codes[]     { id, masterId, code, maxDevices, expiresAt, active, autoDeactivate, deviceIds[] }
subaccounts[]{ id, masterId, codeId, label, deviceIds[], deviceLimit, status,
               permissions, pinSalt, pinHash, finance, lastSyncAt }
sessions[]  { token, kind: master|sub|api|link, accountId, deviceId, expiresAt? }
auditLogs[] { id, masterId, subId, action, detail, deviceId, at }
```

### 4.2 Middleware de autorización (pseudocódigo)

```
requireRole(role, req):
  token = bearer(req) || cookie(req)
  session = findSession(token, kind in role.allowedKinds)
  if !session: 401
  account = findAccount(session.accountId)
  if !account or account.status != active: 403
  if role.requiresDevice:
      if !req.header('X-Device-Id') or != session.deviceId
         or device not in account.deviceIds: 403
  req.actor = account
  next()
```

### 4.3 Reglas que siempre se validan en servidor

1. Forma del payload (arrays y tipos correctos) → 400.
2. Rol y dispositivo → 401/403.
3. Estado de la cuenta → 403.
4. Políticas (solo lectura, presupuesto, ahorro, bolsillos visibles) → 403.
5. Auditar el cambio.
6. Guardar de forma atómica y **esperar** el guardado.
7. Responder.

### 4.4 Variables de entorno

```
MASTER_SIGNUP_CODE       # secreto de registro y recuperación
SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY
GH_TOKEN / GH_REPO        # respaldo
CRON_SECRET               # cron y mantenimiento
FINANZAPRO_URL / PUBLIC_API_URL
```

---

## 5. Nivel invulnerable (endurecimiento aplicado)

Decisiones adicionales, verificadas con 17 pruebas automatizadas:

1. **Tokens hasheados en reposo.** `sessions[].tokenHash = SHA-256(token)`. El token en texto plano solo vive en la cookie del usuario. La migración convierte sesiones antiguas sin forzar re-login.
2. **Throttle persistente y distribuido.** `db.throttle` clave `kind|ip|identificador`, con `Retry-After`. Cubre login, recuperación y canje `CM-XXXX-XXXX`. En memoria no sirve: cada instancia serverless tendría su propio contador.
3. **`safeEqual` en todos los secretos**, incluido `MASTER_SIGNUP_CODE` en el registro.
4. **Respaldo saneado:** sin `privateKey`, `publicJwk` ni `throttle` (evita filtrar IPs/correos).
5. **Auditoría con cadena de integridad:** `hash = SHA256(prevHash|masterId|subId|action|detail|deviceId|at)`, con `prevHash` apuntando a la entrada anterior.
6. **Cookie `Secure` en producción** + `HttpOnly` + `SameSite=Lax`.
7. **TTL de sesiones:** 7 días; enlaces `link` 10 min y un solo uso.
8. **Cierre de sesiones en cualquier cambio de contraseña.**
9. **Mantenimiento destructivo protegido siempre:** `CRON_SECRET` o código de configuración maestro como respaldo.
10. **Sin escrituras en lectura** y sin reenvío del estado recién cargado.

### Verificación mínima del nivel invulnerable

- Registro con código malo → 403; correcto → 201, sesión guardada como hash.
- 10 fallos de login → 429 con `Retry-After`; throttle visible en la BD.
- Mantenimiento sin secreto → 401.
- Cambio de contraseña → sesión anterior 401.
- Recuperación → contraseña vieja 401, nueva 200.
- Cadena de auditoría coherente de principio a fin.
- Canje y `GET /api/sub/finance` → 200 con todas las sesiones hasheadas.

---

## 6. Anti-patrones detectados y corregidos

| Fallo | Causa | Corrección | Lección |
|---|---|---|---|
| Datos no persistían | Instancias serverless con copia en memoria | `refreshDb()` antes de cada petición | En serverless, la memoria no es fuente de verdad |
| Al recargar se borraban datos | El cliente reenviaba lo recién cargado | `skipSave` en la carga inicial | Nunca escribas lo que acabas de leer |
| HTML descargado no guardaba | CORS desde `file://` + bug en caché | CORS por ruta + `writeCache` por bloques | Prueba el cliente en su origen real |
| Enlace nuevo escribía en subcuenta vieja | Token cacheado se devolvía antes que el enlace | Enlace nuevo siempre gana + validar token | El estado local puede ser más peligroso que no tenerlo |
| «Ahorro obligatorio» bloqueaba todo | Comparar ahorro vs % de ingresos del payload | Comparar contra ahorro anterior | Las políticas protegen existencias, no imponen entrada |
| Backups no se creaban | Fire-and-forget al responder | `await` en espejo y cron | En serverless, lo que no se espera no se ejecuta |
| RLS bloqueaba con 42501 | Clave con permisos insuficientes | Service role en backend | Nunca exponer la clave de servicio al cliente |
