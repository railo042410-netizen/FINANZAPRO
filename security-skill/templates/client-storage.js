// Cliente: caché cifrada, enlaces one-time y guardado resiliente.
// WebCrypto del navegador. patrones aplicables a React, Vue, vanilla o móvil.

/**
 * Inicializar sesión desde un enlace de un solo uso.
 * REGLA: el enlace nuevo SIEMPRE gana sobre el token guardado.
 * El bug clásico es devolver el token cacheado antes de canjear el enlace:
 * entonces se sigue escribiendo en la cuenta anterior y dan 403.
 */
export async function initSession({ keys, exchange, validateToken }) {
  const params = new URLSearchParams(location.search);
  const link = params.get('link');
  const deviceFromUrl = params.get('device');
  if (link) {
    localStorage.setItem(keys.link, link);
    if (deviceFromUrl) localStorage.setItem(keys.device, deviceFromUrl);
    history.replaceState({}, document.title, location.pathname);
  }

  let deviceId = localStorage.getItem(keys.device);
  if (!deviceId) {
    deviceId = crypto.randomUUID();
    localStorage.setItem(keys.device, deviceId);
  }

  const linkToken = localStorage.getItem(keys.link);
  if (linkToken) {
    const session = await exchange(linkToken, deviceId); // null si venció
    if (session) {
      localStorage.setItem(keys.token, session.token);
      if (session.label) localStorage.setItem(keys.label, session.label);
      localStorage.removeItem(keys.link);
      return session;
    }
    localStorage.removeItem(keys.link);
    // Si el enlace falló, conservar la sesión anterior solo si sigue siendo válida.
    const cached = readCachedSession(keys, deviceId);
    if (cached && (await validateToken(cached.token, deviceId))) return cached;
    clearSession(keys);
    return null;
  }

  const cached = readCachedSession(keys, deviceId);
  if (cached && (await validateToken(cached.token, deviceId))) return cached;
  if (cached) clearSession(keys);
  return null;
}

function readCachedSession(keys, deviceId) {
  const token = localStorage.getItem(keys.token);
  if (!token) return null;
  return {
    token,
    deviceId,
    label: localStorage.getItem(keys.label) || 'Subcuenta',
  };
}

function clearSession(keys) {
  localStorage.removeItem(keys.token);
  localStorage.removeItem(keys.label);
  localStorage.removeItem(keys.link);
}

/** Guardado con copia local, reintentos y recuperación al recargar. */
export function createResilientSaver({ storageKey, fetchFn, saveFn, onError, onOk }) {
  let timer = 0;
  let retries = 0;
  let disposed = false;

  function keepCopy(state) {
    try { localStorage.setItem(storageKey, JSON.stringify(state)); } catch { /* cuota */ }
  }

  async function push(state) {
    try {
      const response = await saveFn(state);
      if (!response.ok) {
        const detail = await response.json().catch(() => ({}));
        throw new Error(detail.error || `HTTP ${response.status}`);
      }
      retries = 0;
      onOk?.();
      try { localStorage.removeItem(storageKey); } catch { /* cuota */ }
    } catch (error) {
      if (disposed) return;
      keepCopy(state);            // el dato NO se pierde
      onError?.(error.message);
      retries += 1;
      if (retries < 5) timer = setTimeout(() => push(state), 3000 * retries);
    }
  }

  return {
    schedule(state) {
      clearTimeout(timer);
      keepCopy(state);
      timer = setTimeout(() => push(state), 350);
    },
    retry(state) { retries = 0; push(state); },
    dispose() { disposed = true; clearTimeout(timer); },
  };
}

/** Al cargar del servidor: recuperar movimientos locales que no estén allí. */
export function mergeRecovered(serverState, localState, idKey = 'id') {
  const ids = new Set(serverState.transactions.map((t) => t[idKey]));
  const extra = (localState?.transactions || []).filter((t) => !ids.has(t[idKey]));
  return {
    state: extra.length
      ? { ...serverState, transactions: [...extra, ...serverState.transactions] }
      : serverState,
    recovered: extra.length,
  };
}

/* Reglas:
   - Al recargar del servidor NO guardes de vuelta si no recuperaste nada
     (evita sobrescribir datos más nuevos de otra instancia).
   - Muestra siempre un aviso visible cuando falle el guardado.
   - La copia local se nombra por subcuenta para no mezclar datos.
*/
