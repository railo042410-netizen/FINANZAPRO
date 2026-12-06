// Primitivas criptográficas. Ejemplo en Node.js; equivalentes disponibles en
// WebCrypto (navegador), Web Crypto API (Deno/Cloudflare) o libs nativas.
import crypto from 'node:crypto';

/** Hash con scrypt y salt aleatorio. Válido para contraseñas y PIN. */
export function hashSecret(value, salt = crypto.randomBytes(16).toString('hex')) {
  return {
    salt,
    hash: crypto.scryptSync(String(value), salt, 64).toString('hex'),
  };
}

/** Verificación en tiempo constante. Nunca uses === para secretos. */
export function verifySecret(value, salt, hash) {
  const candidate = crypto.scryptSync(String(value), salt, 64);
  const expected = Buffer.from(hash || '', 'hex');
  return (
    candidate.length === expected.length &&
    crypto.timingSafeEqual(candidate, expected)
  );
}

/** Comparación segura de texto (códigos de configuración, tokens cortos). */
export function safeEqual(a, b) {
  const bufA = Buffer.from(String(a ?? ''));
  const bufB = Buffer.from(String(b ?? ''));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/** Token opaco de 256 bits. */
export function newToken() {
  return crypto.randomBytes(32).toString('hex');
}

/** Hash del token para guardarlo en BD. El texto plano solo vive en el cliente. */
export function tokenHash(token) {
  return crypto.createHash('sha256').update(String(token || '')).digest('hex');
}

/** Cadena de integridad para auditoría. */
export function auditHash(prevHash, entry) {
  return crypto
    .createHash('sha256')
    .update(
      [prevHash || '', entry.masterId || '', entry.subId || '', entry.action || '',
       entry.detail || '', entry.deviceId || '', entry.at || ''].join('|')
    )
    .digest('hex');
}

/** Código legible sin caracteres ambiguos (0/O, 1/I). */
export function newCode(prefix = 'CM') {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(8);
  let body = '';
  for (const byte of bytes) body += chars[byte % chars.length];
  return `${prefix}-${body.slice(0, 4)}-${body.slice(4)}`;
}

/** Par de claves RSA del administrador. La privada NUNCA sale del servidor. */
export function generateMasterKeys() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  return {
    privateKey,
    publicJwk: crypto.createPublicKey(publicKey).export({ format: 'jwk' }),
  };
}

export function ensureMasterKeys(master) {
  if (master.privateKey && master.publicJwk) return master;
  return Object.assign(master, generateMasterKeys());
}

/** Token firmado: payload base64url + firma RSA-SHA256 base64url. */
export function signPayload(payload, privateKey, expiresInMs) {
  const body = { ...payload, iat: Date.now(), exp: Date.now() + expiresInMs,
                 nonce: crypto.randomBytes(8).toString('hex') };
  const encoded = Buffer.from(JSON.stringify(body)).toString('base64url');
  const signature = crypto
    .sign('RSA-SHA256', Buffer.from(encoded), crypto.createPrivateKey(privateKey))
    .toString('base64url');
  return { token: `${encoded}.${signature}`, payload: body };
}

/** Verifica firma y vigencia. Lanza Error si algo falla. */
export function verifySignedToken(token, publicJwk) {
  const [encoded, signature] = String(token).split('.');
  if (!encoded || !signature) throw new Error('Token inválido.');
  const publicKey = crypto.createPublicKey({ key: publicJwk, format: 'jwk' });
  const valid = crypto.verify(
    'RSA-SHA256',
    Buffer.from(encoded),
    publicKey,
    Buffer.from(signature, 'base64url')
  );
  if (!valid) throw new Error('Firma no válida.');
  const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  if (payload.exp < Date.now()) throw new Error('Token vencido.');
  return payload;
}

/* ---------------------- Lado cliente (WebCrypto) ---------------------- */
// Estas funciones usan el global `crypto` del navegador (WebCrypto).
// En Node 18+ usa `globalThis.crypto` o importa `webcrypto` desde 'node:crypto'.

// deriveKey(pin, saltBytes): PBKDF2 120.000 iteraciones SHA-256 -> AES-GCM 256
export async function deriveClientKey(pin, saltBytes) {
  const material = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: Uint8Array.from(saltBytes), iterations: 120000, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

// Cifrar con IV aleatorio. Convertir en bloques para no agotar la pila con
// String.fromCharCode(...bytes) cuando el payload crece.
export async function encryptForCache(key, data) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const enc = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(data))
  );
  const out = new Uint8Array(iv.length + enc.byteLength);
  out.set(iv);
  out.set(new Uint8Array(enc), iv.length);
  let binary = '';
  for (let i = 0; i < out.length; i += 8192) {
    binary += String.fromCharCode.apply(null, out.subarray(i, i + 8192));
  }
  return btoa(binary);
}
