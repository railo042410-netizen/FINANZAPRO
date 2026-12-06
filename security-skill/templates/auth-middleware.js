// Patrones de autorización. Ejemplo Express; la lógica es portable.
// Regla: 401 = "no sabes quién eres", 403 = "sabes quién eres pero no puedes".

export function parseCookies(req) {
  return Object.fromEntries(
    (req.headers.cookie || '')
      .split(';')
      .map((part) => {
        const i = part.indexOf('=');
        return i < 0 ? ['', ''] : [part.slice(0, i).trim(), decodeURIComponent(part.slice(i + 1).trim())];
      })
      .filter(([key]) => key)
  );
}

export function setCookie(res, name, token, maxAge = 7 * 24 * 60 * 60) {
  res.setHeader(
    'Set-Cookie',
    `${name}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`
  );
}

export function clearCookie(res, name) {
  res.setHeader('Set-Cookie', `${name}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
}

/**
 * Fábrica de middleware de roles.
 * @param findSession (token, allowedKinds) -> session | null
 * @param findAccount (session) -> account | null   (debe comprobar status)
 */
export function createRoleGuard({ findSession, findAccount }) {
  return function requireRole({ kinds, requireDevice = false, cookieName }) {
    return (req, res, next) => {
      const bearer = (req.get('Authorization') || '').startsWith('Bearer ')
        ? req.get('Authorization').slice(7)
        : null;
      const token = bearer || (cookieName ? parseCookies(req)[cookieName] : null);
      const session = token ? findSession(token, kinds) : null;
      if (!session) return res.status(401).json({ error: 'Autenticación requerida.' });

      const account = findAccount(session);
      if (!account || account.status !== 'active') {
        return res.status(403).json({ error: 'Cuenta no activa.' });
      }

      if (requireDevice) {
        const deviceId = req.get('X-Device-Id');
        if (
          !deviceId ||
          session.deviceId !== deviceId ||
          !Array.isArray(account.deviceIds) ||
          !account.deviceIds.includes(deviceId)
        ) {
          return res.status(403).json({ error: 'Dispositivo no autorizado.' });
        }
      }

      req.actor = account;
      req.session = session;
      next();
    };
  };
}

/** CORS por ruta: abierto solo para subcuentas, restringido para maestro. */
export function corsByRoute({ subPrefix = '/api/sub/', allowedOrigins = [] }) {
  return (req, res, next) => {
    const origin = req.get('Origin');
    if (req.path.startsWith(subPrefix)) {
      // Necesario para el HTML descargado desde file:// (Origin = null).
      const allow = origin && origin !== 'null' ? origin : '*';
      res.setHeader('Access-Control-Allow-Origin', allow);
      res.setHeader('Vary', 'Origin');
    } else if (origin && allowedOrigins.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Device-Id, Authorization');
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  };
}

/** Throttle PERSISTENTE: guarda los intentos en la BD compartida.
 *  La versión en memoria (abajo) es solo de ejemplo; en serverless no sirve
 *  porque cada instancia tiene su propio contador. */
export function createPersistentThrottle({ db, max = 10, windowMs = 10 * 60 * 1000, save }) {
  return {
    key(kind, ip, id) { return `${kind}|${ip}|${id}`; },
    blockedSeconds(key) {
      const e = db.throttle?.[key];
      if (!e?.blockedUntil) return 0;
      const left = e.blockedUntil - Date.now();
      return left > 0 ? Math.ceil(left / 1000) : 0;
    },
    async fail(key) {
      const now = Date.now();
      const e = db.throttle[key] || { count: 0, since: now, blockedUntil: 0 };
      if (now - e.since > windowMs) { e.count = 0; e.since = now; }
      e.count += 1;
      if (e.count >= max) e.blockedUntil = now + windowMs;
      db.throttle[key] = e;
      await save();                 // persistir ANTES de responder
    },
    async clear(key) { delete db.throttle[key]; await save(); },
  };
}

/** Throttle en memoria. Solo válido en una única instancia. */
export function throttle({ max = 10, windowMs = 10 * 60 * 1000, keyOf }) {
  const attempts = new Map();
  return {
    check(key) {
      const now = Date.now();
      const e = attempts.get(key) || { count: 0, since: now, blockedUntil: 0 };
      if (e.blockedUntil > now) return Math.ceil((e.blockedUntil - now) / 1000);
      if (now - e.since > windowMs) { e.count = 0; e.since = now; }
      return 0;
    },
    fail(key) {
      const now = Date.now();
      const e = attempts.get(key) || { count: 0, since: now, blockedUntil: 0 };
      if (now - e.since > windowMs) { e.count = 0; e.since = now; }
      e.count += 1;
      if (e.count >= max) e.blockedUntil = now + windowMs;
      attempts.set(key, e);
    },
    clear(key) { attempts.delete(key); },
    key: keyOf,
  };
}

/** Uso: responder 429 con Retry-After cuando check() > 0. */
export function tooManyRequests(res, seconds) {
  res.setHeader('Retry-After', String(seconds));
  return res.status(429).json({
    error: `Demasiados intentos. Espera ${Math.ceil(seconds / 60)} minuto(s).`,
  });
}

/* ------------------------------------------------------------------ */
/* Flujo de enlace de un solo uso                                       */
/* ------------------------------------------------------------------ */
export function createLinkExchange({ findLink, consumeLink, issueApiToken }) {
  return async function exchange(req, res) {
    const deviceId = String(req.get('X-Device-Id') || '');
    const link = findLink(String(req.body?.token || ''), deviceId);
    if (!link) return res.status(401).json({ error: 'Enlace inválido o vencido.' });
    consumeLink(link);              // borrar ANTES de emitir el token
    const token = issueApiToken(link.accountId, deviceId);
    res.json({ token });
  };
}
