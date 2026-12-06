// Políticas aplicadas en el SERVIDOR. Nunca confíes en que la UI las respetó.
// Devuelve null si todo está bien, o { status, error } si hay que rechazar.

export const DEFAULT_POLICY = {
  maxBudget: null,
  savingsLockPercent: 20,
  readOnly: false,
  canModifyRules: false,
  visiblePockets: [],
};

function savingsOf(transactions = []) {
  return (Array.isArray(transactions) ? transactions : []).reduce(
    (sum, t) =>
      sum +
      Number(t.retainedAmount || 0) +
      Number(t.roundUpAmount || 0) +
      (t.type === 'transfer' ? Number(t.amount || 0) : 0),
    0
  );
}

/**
 * @param current  estado guardado en servidor (req.sub.finance)
 * @param incoming estado enviado por el cliente (req.body)
 * @param policy   permissions del actor
 * @returns { error } | null   — y puede MUTAR incoming para reforzar la política
 */
export function enforcePolicy(current, incoming, policy = {}) {
  const p = { ...DEFAULT_POLICY, ...policy };

  if (p.readOnly) {
    return { status: 403, error: 'Esta cuenta tiene permisos de solo lectura.' };
  }

  if (p.maxBudget) {
    const month = new Date().toISOString().slice(0, 7);
    const spent = incoming.transactions
      .filter((t) => t.type === 'expense' && String(t.date).slice(0, 7) === month)
      .reduce((s, t) => s + Number(t.amount || 0), 0);
    if (spent > p.maxBudget) {
      return { status: 403, error: `Presupuesto máximo de ${p.maxBudget} excedido (${spent}).` };
    }
  }

  // PROTEGER LO ACUMULADO: solo rechazar si el ahorro DISMINUYE.
  // No comparar contra un % de los ingresos del payload: eso bloquea
  // cualquier alta con una retención distinta a la política.
  if (p.savingsLockPercent > 0) {
    const before = savingsOf(current?.transactions);
    const after = savingsOf(incoming.transactions);
    if (after < before - 0.01) {
      return {
        status: 403,
        error: `No puedes retirar el ahorro obligatorio del ${p.savingsLockPercent}%.`,
      };
    }
  }

  // El cliente no puede cambiar reglas si no tiene permiso.
  if (!p.canModifyRules) incoming.settings = current?.settings ?? {};

  // Bolsillos visibles: ocultar en lectura, conservar en escritura.
  if (Array.isArray(p.visiblePockets) && p.visiblePockets.length) {
    const allowed = new Set(p.visiblePockets);
    if (incoming.transactions.some((t) => t.pocketId && !allowed.has(t.pocketId))) {
      return { status: 403, error: 'Hay movimientos en bolsillos no visibles.' };
    }
    const hidden = (current?.pockets || []).filter((x) => !allowed.has(x.id));
    incoming.pockets = [...incoming.pockets, ...hidden];
  }

  return null;
}

/** Versión de lectura: quita lo que el actor no debe ver. */
export function filterOnRead(finance, policy = {}) {
  const p = { ...DEFAULT_POLICY, ...policy };
  if (Array.isArray(p.visiblePockets) && p.visiblePockets.length) {
    return {
      ...finance,
      pockets: finance.pockets.filter((x) => p.visiblePockets.includes(x.id)),
    };
  }
  return finance;
}

/** Validación de forma del payload antes de cualquier política. */
export function isValidFinancePayload(body) {
  return Boolean(
    body &&
    Array.isArray(body.transactions) &&
    Array.isArray(body.pockets) &&
    Array.isArray(body.fixedExpenses) &&
    typeof body.settings === 'object'
  );
}
