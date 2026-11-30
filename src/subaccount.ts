import type { FinanceState } from './types/finance';

export const CUENTA_MAESTRA_URL =
  (import.meta.env.VITE_CUENTA_MAESTRA_URL as string | undefined) ||
  'https://cuenta-maestra.vercel.app';
const CM_URL = CUENTA_MAESTRA_URL;
const TOKEN_KEY = 'fp_api_token';
const DEVICE_KEY = 'cm_device_id';
const LINK_KEY = 'fp_link_token';
const LABEL_KEY = 'fp_sub_label';

export interface SubaccountSession {
  token: string;
  deviceId: string;
  label: string;
}

function getDeviceId(): string {
  let deviceId = window.localStorage.getItem(DEVICE_KEY);
  if (!deviceId) {
    deviceId = crypto.randomUUID();
    window.localStorage.setItem(DEVICE_KEY, deviceId);
  }
  return deviceId;
}

function cachedSession(deviceId: string): SubaccountSession | null {
  const token = window.localStorage.getItem(TOKEN_KEY);
  if (!token) return null;
  return {
    token,
    deviceId,
    label: window.localStorage.getItem(LABEL_KEY) || 'Subcuenta',
  };
}

/** Canjea un enlace de un solo uso por un token ligado a este dispositivo. */
async function exchangeLink(
  linkToken: string,
  deviceId: string
): Promise<SubaccountSession | null> {
  try {
    const response = await fetch(`${CM_URL}/api/sub/exchange`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Device-Id': deviceId,
      },
      body: JSON.stringify({ token: linkToken }),
    });
    if (!response.ok) return null;
    const data = (await response.json()) as {
      token: string;
      sub: { label: string } | null;
    };
    if (!data.token) return null;
    window.localStorage.setItem(TOKEN_KEY, data.token);
    window.localStorage.removeItem(LINK_KEY);
    if (data.sub?.label) window.localStorage.setItem(LABEL_KEY, data.sub.label);
    return {
      token: data.token,
      deviceId,
      label: data.sub?.label || 'Subcuenta',
    };
  } catch {
    return null;
  }
}

/** Comprueba que el token guardado siga siendo válido para este dispositivo. */
async function isTokenValid(token: string, deviceId: string): Promise<boolean> {
  try {
    const response = await fetch(`${CM_URL}/api/sub/me`, {
      headers: {
        Authorization: `Bearer ${token}`,
        'X-Device-Id': deviceId,
      },
    });
    return response.ok;
  } catch {
    // Error de red: no es prueba de que el token sea inválido. Se conserva.
    return true;
  }
}

export async function initSubaccount(): Promise<SubaccountSession | null> {
  const params = new URLSearchParams(window.location.search);
  const link = params.get('link');
  const deviceFromUrl = params.get('device');

  if (link) {
    window.localStorage.setItem(LINK_KEY, link);
    if (deviceFromUrl) window.localStorage.setItem(DEVICE_KEY, deviceFromUrl);
    window.history.replaceState({}, document.title, window.location.pathname);
  }

  const deviceId = getDeviceId();
  const linkToken = window.localStorage.getItem(LINK_KEY);

  // Un enlace nuevo SIEMPRE manda: sustituye a cualquier sesión anterior.
  // Antes se devolvía el token cacheado primero, por lo que una subcuenta nueva
  // seguía escribiendo en la antigua (403) y los datos parecían perderse.
  if (linkToken) {
    const session = await exchangeLink(linkToken, deviceId);
    if (session) return session;
    window.localStorage.removeItem(LINK_KEY);
    const previous = cachedSession(deviceId);
    if (previous && (await isTokenValid(previous.token, deviceId))) {
      return previous;
    }
    window.localStorage.removeItem(TOKEN_KEY);
    window.localStorage.removeItem(LABEL_KEY);
    return null;
  }

  const session = cachedSession(deviceId);
  if (session) {
    if (await isTokenValid(session.token, deviceId)) return session;
    window.localStorage.removeItem(TOKEN_KEY);
    window.localStorage.removeItem(LABEL_KEY);
  }
  return null;
}

function errorMessage(fallback: string, response: Response): Promise<string> {
  return response
    .json()
    .then((data: { error?: string }) => data.error || fallback)
    .catch(() => fallback);
}

export async function fetchSubFinance(
  session: SubaccountSession
): Promise<FinanceState> {
  const response = await fetch(`${CM_URL}/api/sub/finance`, {
    headers: {
      Authorization: `Bearer ${session.token}`,
      'X-Device-Id': session.deviceId,
    },
  });
  if (!response.ok) {
    throw new Error(await errorMessage('No se pudieron cargar los datos de la subcuenta.', response));
  }
  return (await response.json()) as FinanceState;
}

export async function saveSubFinance(
  session: SubaccountSession,
  state: FinanceState
): Promise<void> {
  const response = await fetch(`${CM_URL}/api/sub/finance`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${session.token}`,
      'X-Device-Id': session.deviceId,
    },
    body: JSON.stringify(state),
  });
  if (!response.ok) {
    throw new Error(await errorMessage('No se pudieron guardar los datos de la subcuenta.', response));
  }
}
