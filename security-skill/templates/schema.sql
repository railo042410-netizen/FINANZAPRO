-- Esquema mínimo portable (Postgres / Supabase).
-- La lógica no depende de SQL: mismo shape sirve para JSON, Mongo o DynamoDB.

create table if not exists app_state (
  id int primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

insert into app_state (id, data)
values (1, '{"masters":[],"codes":[],"subaccounts":[],"sessions":[],"auditLogs":[]}'::jsonb)
on conflict (id) do nothing;

-- RLS: el backend usa service_role; NUNCA expongas esa clave al cliente.
-- Si usas una clave anon con RLS activo, las escrituras pueden fallar con 42501.
alter table app_state enable row level security;
create policy "service role full access" on app_state
  for all
  using (auth.role() = 'service_role')
  with check (auth.role() = 'service_role');

create table if not exists app_backups (
  id bigserial primary key,
  name text not null,
  data jsonb not null,
  created_at timestamptz not null default now()
);

alter table app_backups enable row level security;
create policy "service role full access backups" on app_backups
  for all
  using (auth.role() = 'service_role')
  with check (auth.role() = 'service_role');

/* ------------------------------------------------------------------ */
/* Forma documental recomendada (data):                                 */
/* ------------------------------------------------------------------ */
/*
masters[] = [{
  id, email, salt, hash,
  privateKey?, publicJwk?,   // solo en la BD principal; eliminar en respaldos
  createdAt
}]

codes[] = [{
  id, masterId, code, maxDevices, expiresAt,
  active, autoDeactivate, deviceIds[], createdAt
}]

subaccounts[] = [{
  id, masterId, codeId, label,
  deviceIds[], deviceLimit, status,   // active | suspended | revoked
  permissions: {
    maxBudget, savingsLockPercent,
    readOnly, canModifyRules, visiblePockets[]
  },
  pinSalt, pinHash,
  finance: { transactions[], pockets[], fixedExpenses[], settings{} },
  lastSyncAt, createdAt, lastActiveAt
}]

sessions[] = [{
  token,                         // 256 bits aleatorios
  kind,                          // master | sub | api | link
  accountId, deviceId,
  expiresAt?, createdAt
}]

auditLogs[] = [{
  id, masterId, subId, action, detail, deviceId, at
}]
*/
