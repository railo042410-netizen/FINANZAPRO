// Auditoría: quién, qué, cuándo, desde qué dispositivo.
// La fuente puede ser un array, tabla SQL, log estructurado, etc.

import crypto from 'node:crypto';

export function createAuditLog({ sink, maxEntries = 2000, hashFn }) {
  function log({ masterId = '', subId = '', action, detail = '', deviceId = null }) {
    const at = new Date().toISOString();
    const prevHash = sink[0]?.hash || null;
    const entry = {
      id: `audit-${crypto.randomUUID()}`,
      masterId,
      subId,
      action,
      detail,
      deviceId,
      at,
      prevHash,
    };
    // Integridad: alterar una entrada rompe los hashes posteriores.
    entry.hash = hashFn
      ? hashFn(prevHash, entry)
      : crypto.createHash('sha256').update(JSON.stringify({ prevHash, ...entry })).digest('hex');
    sink.unshift(entry);
    if (sink.length > maxEntries) sink.length = maxEntries;
    return entry;
  }

  /** El maestro solo ve lo que le pertenece. */
  function forMaster(masterId, limit = 200) {
    return sink.filter((e) => e.masterId === masterId).slice(0, limit);
  }

  return { log, forMaster };
}

/* Eventos mínimos que deben auditarse:
   - auth:        login, login-fallido, password-recuperada, password-cambiada
   - sesión:      logout, link.emitido, link.canjeado
   - PIN:         pin.set, pin.verify, pin.verify.failed
   - cliente:     app.export, standalone.login
   - datos:       finance.update
   - administración: policy.update, access.revoked, device.revoked, backup.restore
*/
