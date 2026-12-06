// Persistencia consistente + respaldos saneados.
// Patrón pensado para serverless (muchas instancias con copia en memoria).
// `load` y `save` pueden ser Supabase, SQL, S3, JSON local, etc.

/** Quitar material criptográfico privado antes de escribir en un respaldo. */
export function sanitizeForBackup(data, secretPaths = []) {
  const clone = JSON.parse(JSON.stringify(data));
  for (const master of clone.masters || []) {
    delete master.privateKey;
    delete master.publicJwk;
  }
  // Throttle contiene IPs y correos: no viaja a respaldos externos.
  delete clone.throttle;
  for (const path of secretPaths) {
    // Implementa aquí borrados adicionales con tu helper de paths.
    void path;
  }
  return clone;
}

export function createPersistence({ load, save, migrate = () => {}, backup = async () => {} }) {
  let db = null;
  let writeQueue = Promise.resolve();
  let refreshInFlight = null;

  async function initialLoad() {
    db = (await load()) || emptyState();
    migrate(db);
    await saveDb();
  }

  function emptyState() {
    return { masters: [], codes: [], subaccounts: [], sessions: [], auditLogs: [] };
  }

  function saveDb() {
    writeQueue = writeQueue
      .then(() => save(db))
      .catch((error) => console.error('Error guardando:', error.message));
    return writeQueue;
  }

  /**
   * Recargar estado fresco antes de cada petición de API.
   * Sin esto, una instancia con copia vieja puede sobrescribir datos nuevos.
   */
  async function refreshDb() {
    if (refreshInFlight) return refreshInFlight;
    refreshInFlight = (async () => {
      try {
        await writeQueue;
        const fresh = await load();
        if (fresh && Array.isArray(fresh.masters)) {
          db = { ...emptyState(), ...fresh };
          migrate(db);
        }
      } catch (error) {
        console.error('No se pudo refrescar:', error.message);
      } finally {
        refreshInFlight = null;
      }
    })();
    return refreshInFlight;
  }

  /** Esperar siempre el respaldo: en serverless, fire-and-forget se corta. */
  async function backupNow() {
    await saveDb();
    await backup(db);
  }

  return {
    initialLoad,
    refreshDb,
    saveDb,
    backupNow,
    get db() { return db; },
    set db(value) { db = value; },
  };
}

/* Middleware de express:
   app.use((req, res, next) => {
     if (!req.path.startsWith('/api/')) return next();
     persistence.refreshDb().then(() => next(), () => next());
   });
*/

/* Reglas de oro:
   - Un único writeQueue serializa escrituras.
   - El espejo en GitHub / storage secundario se escribe con await.
   - El cron llama a backupNow() (no a saveDb() sin esperar el respaldo).
   - Al restaurar, conservar salt/hash y claves del maestro actual.
*/
