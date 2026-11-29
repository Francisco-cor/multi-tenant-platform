# ADR-012 — RLS en `users` y membresías sin `SECURITY DEFINER`

- Estado: aceptado
- Fecha: 2026-11-29
- Contexto: auditoría 2026-11-28 (R-02, R-04, R-13)

## Contexto

`users` es la tabla de identidad global. La migración `0001` le concedió DML a
`platform_app`; `0024` lo redujo a `SELECT` por columnas y `0027` eliminó el
`UPDATE`, pero la tabla siguió sin RLS. Cualquier conexión con
`app.tenant_id` podía enumerar todas las identidades de la plataforma, lo que
anulaba la proyección `tenant_users` y el modelo de aislamiento.

En paralelo, `platform_list_my_memberships()` era `SECURITY DEFINER`. Como
`memberships` tiene `FORCE ROW LEVEL SECURITY`, la función solo devolvía filas
si su owner era superusuario o tenía `BYPASSRLS`; con un owner ordinario el
login y la resolución de organizaciones devolvían vacío en silencio. Además,
cualquier rol con `EXECUTE` podía invocarla cambiando `app.user_id`.

La revisión también detectó que el store persistente ejecutaba la resolución de
organización por slug con `platform_app` y funciones `SECURITY DEFINER`, y que
el contexto tenant no propagaba `app.user_id` en todas las consultas.

## Decisión

1. **`users` con RLS `FORCE`** (migración `0033`):
   - `platform_auth` conserva `ALL` sobre `users` para el alta OIDC, login y
     sesiones.
   - `platform_app` solo puede leer su propia fila (`id = app_user_id()`) y las
     filas de miembros activos de `app.tenant_id`. La segunda rama exige
     además que el llamante sea miembro activo de ese tenant, para que un
     contexto tenant manipulado no exponga el directorio de la organización.
   - `platform_auditor` mantiene lectura global de las columnas concedidas.
2. **Membresías propias sin definer**: `platform_list_my_memberships()` pasa a
   `SECURITY INVOKER`, con `search_path = pg_catalog, public`, y se apoya en la
   nueva policy `memberships_self_read` (`user_id = app_user_id()`). Se concede
   `SELECT` por columnas sobre `memberships` a `platform_auth`.
3. **Helper eliminado**: se borra `platform_list_memberships_for_user(uuid)`,
   que ya estaba revocada para todos los roles de aplicación y aceptaba un
   `user_id` controlado por el llamante.
4. **Organizaciones en el camino de credenciales**: el código nuevo resuelve
   `organizations` con `platform_auth` y un `SELECT` de columnas
   (`id, slug, name, status`) más la policy `organizations_auth_read`. Los
   helpers `platform_resolve_organization_by_slug` y
   `platform_get_organization_by_id` se mantienen temporalmente para pods
   antiguos durante un rolling deploy, con `search_path` fijado y comentario de
   deprecación; se eliminarán en la release de contract.
5. **`app.user_id` en el contexto tenant**: `TenantContext` expone `userId` y
   `requireTenantContext` lo propaga a `withTenantTransaction`. Sin él, la
   vista `tenant_users` y el binding de auditoría no podían evaluar las nuevas
   policies.

## Consecuencias

- El login y la resolución de membresías dejan de depender del owner de la base
  de datos. La suite de integración ejecuta el helper como `platform_auth` (rol
  sin `SUPERUSER` ni `BYPASSRLS`) y comprueba que devuelve filas.
- `platform_app` ya no puede enumerar usuarios de otro tenant ni leer la fila de
  un usuario sin membresía compartida. Las consultas que necesitan el
  directorio global (`getUser`, alta OIDC) siguen en `platform_auth`.
- La vista `tenant_users`, al ser `security_invoker`, hereda ambas policies; los
  endpoints de miembros no cambian su contrato, pero ahora dependen de que el
  contexto fije `app.user_id`.
- Los helpers de organización siguen siendo una superficie `SECURITY DEFINER`
  durante una release. Están restringidos por `EXECUTE`, con `search_path`
  fijado y sin uso en el código nuevo; el riesgo residual está aceptado y
  documentado en el comentario de la migración.
- `platform_auditor` puede seguir leyendo `users` globalmente para auditoría;
  no sirve tráfico de tenant.

## Verificación

- `packages/db/src/isolation.rls.test.ts`: usuarios de otro tenant invisibles,
  cero filas sin GUC, co-miembros visibles, lectura global con `platform_auth`
  y helper invocable por el rol de credenciales.
- `packages/db/src/security-invariants.integration.test.ts`: `users` con
  `relrowsecurity`/`relforcerowsecurity`, policies por rol, `SECURITY DEFINER`
  con `search_path=pg_catalog...` y sin `EXECUTE` para `PUBLIC`.
- `apps/api/src/persistent-identity.integration.test.ts`: contexto tenant,
  miembros y login contra PostgreSQL real con las policies nuevas.

## Referencias

- [`docs/audit/2026-11-28-deep-audit.md`](../audit/2026-11-28-deep-audit.md) — R-02, R-04, R-13
- [`packages/db/migrations/schema/0033_users_rls_invoker_memberships.sql`](../../packages/db/migrations/schema/0033_users_rls_invoker_memberships.sql)
- [`docs/architecture/identity-and-tenant-context.md`](../architecture/identity-and-tenant-context.md)
- [`docs/architecture/tenant-isolation.md`](../architecture/tenant-isolation.md)
- [`docs/adr/ADR-009-deploy-migrations.md`](ADR-009-deploy-migrations.md) — compatibilidad expand-contract y rolling deploy
