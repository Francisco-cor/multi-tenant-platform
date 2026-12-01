# Tenant isolation — invariantes y evidencia

- Estado: implementado y endurecido; última revisión 2026-11-29
- Alcance: API, worker, DB, cache, object storage y auditoría

## 1. Invariantes

1. `tenant_id` proviene del contexto autenticado (host + sesión/membresía) y nunca del body como fuente de autorización.
2. Todo repository tenant-scoped recibe un contexto explícito con `tenantId` y, cuando aplica, `userId`.
3. Toda relación entre entidades tenant-scoped verifica el mismo tenant; las FK compuestas y constraints lo refuerzan.
4. Cache keys y job payloads incluyen tenant cuando contienen datos tenant-scoped.
5. Object keys de S3 comienzan con `tenants/{tenantId}/` y se emiten solo después de autorizar metadata.
6. PostgreSQL RLS es una barrera adicional; no reemplaza los filtros explícitos del repository.
7. Los errores no revelan si un ID existe en otro tenant: `404` es idéntico a “no existe”.
8. La sesión se vincula al usuario (`app.user_id`); el rol tenant no puede leer sesiones ajenas.

## 2. Roles de base de datos

| Rol                | Uso                                                   | Aislamiento                                                                                                                                                              |
| ------------------ | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `platform_app`     | Requests tenant-scoped y stores de negocio            | RLS `FORCE`; `app.tenant_id` + `app.user_id`; sesiones y `users` user-bound                                                                                              |
| `platform_auth`    | Login, sesiones, usuarios, invitaciones, credenciales | Camino estrecho; no sirve negocio tenant; lee organizaciones por columnas para resolver el slug                                                                          |
| `platform_worker`  | Relay global de outbox y jobs cross-tenant            | Sin `BYPASSRLS`: políticas globales explícitas para las tablas dispatcher, `NOINHERIT`; para tablas tenant solo descubre tenants y cada unidad corre como `platform_app` |
| `platform_auditor` | Lectura de auditoría cross-tenant                     | Solo `platform_audit_log`; no sirve requests                                                                                                                             |

`createDatabase` exige `role` salvo `allowUnscoped` explícito y verifica que el rol exista y no tenga `SUPERUSER`/`BYPASSRLS`. `withTenantTransaction` hace `SET LOCAL ROLE` y fija `app.tenant_id`/`app.user_id` dentro de la transacción, por lo que el contexto no queda pegado a una conexión del pool.

Los jobs de mantenimiento que tocan tablas tenant (`expire_reservations`, `reconcile_payments`, `gc_files`) son barridos por tenant: `platform_due_tenants(p_task)` (migración `0035`, `SECURITY DEFINER` de solo lectura, `search_path` fijado, `EXECUTE` solo para `platform_worker`) devuelve los ids de tenants con trabajo, y cada tenant se procesa en `workerTenantTransaction` con `platform_app`. `deliver_pending_webhooks` y `redrive_dead_letter` siguen siendo globales porque `webhook_deliveries`, `outbox_events` y `dlq_jobs` tienen políticas explícitas para el rol worker.

## 3. Implementación PostgreSQL

`packages/db` aplica tres capas que deben permanecer juntas:

1. El repository recibe `TenantRepositoryContext` y repite el filtro de tenant aunque el caller conozca un ID.
2. `withTenantTransaction` abre una transacción, configura `set_config('app.tenant_id', ..., true)` y `set_config('app.user_id', ..., true)` y nunca deja el valor pegado a la conexión.
3. RLS `FORCE` en las tablas tenant-scoped aplica el mismo tenant para lecturas y escrituras. Las policies usan `app_tenant_id()`/`app_user_id()`, que devuelven `NULL` ante un GUC malformado en vez de lanzar `22P02`.

Endurecimientos relevantes:

- `0024_identity_privilege_hardening.sql`: roles `platform_auth`/`platform_auditor`, sesiones user-bound, `tenant_users` como proyección, `platform_audit_log` para eventos globales, borrado de organización restringido a `platform_auth`.
- `0025_tenant_integrity_runtime.sql`: tablas runtime e integridad tenant.
- `0026_safe_tenant_policies.sql`: policies seguras ante GUC inválido.
- `0027_least_privilege_cleanup.sql`: limpieza de privilegios.
- `0028_restore_platform_audit_policies.sql`: restaura las policies de auditoría global tras la limpieza.
- `0032_security_invariants.sql`: `NOINHERIT` del worker y limpieza de grants residuales.
- `0033_users_rls_invoker_memberships.sql`: RLS `FORCE` en `users`, policy self/tenant, `platform_list_my_memberships()` como `SECURITY INVOKER` y resolución de organizaciones por `platform_auth`. Ver [ADR-012](../adr/ADR-012-users-rls-and-invoker-membership.md).
- `0034_tenant_settings.sql`: `tenant_settings` con RLS `FORCE`, una fila por organización y `organization:read`/`organization:update` para leer/editar. Ver [ADR-013](../adr/ADR-013-tenant-settings.md).
- `0035_worker_tenant_sweep.sql`: `platform_due_tenants(text)` para que el worker descubra tenants con trabajo sin grants sobre tablas tenant; el trabajo de filas corre como `platform_app`.

## 4. Prueba mínima de seguridad

Crear datos homónimos en dos tenants y ejecutar la misma lectura, modificación, descarga y replay con cada contexto. La suite debe demostrar que A no observa el resultado de B, incluso si conoce IDs, slugs internos o claves de eventos.

Evidencia:

- `packages/db/src/isolation.integration.test.ts`: datos espejo A/B, filtro de repository y query directa bajo `platform_app`.
- `packages/db/src/isolation.rls.test.ts`: RLS sin `app.tenant_id` devuelve cero filas, `users` no filtra identidades de otro tenant y el helper de membresías funciona con el rol de credenciales.
- `packages/db/src/security-invariants.integration.test.ts`: catálogo de RLS/policies de `users`, `SECURITY DEFINER` con `search_path` fijado y sin `EXECUTE` para `PUBLIC`.
- `apps/api/src/persistent-identity.integration.test.ts`: contexto tenant, miembros y login con PostgreSQL real y las policies nuevas.
- `packages/db/src/isolation.concurrent.test.ts`: pool concurrente sin contexto pegado.
- `packages/db/src/fase13.migration.test.ts`: migraciones idempotentes y RLS `FORCE`.
- `apps/worker/src/maintenance.integration.test.ts`: los jobs de mantenimiento con los handles y roles reales (`platform_worker` para descubrir, `platform_app` para las filas).
- `apps/api/src/fase13.isolation.test.ts`: aislamiento API A/B.
- CI `integration` ejecuta DB, worker y API contra PostgreSQL/Redis/S3 reales.

No se debe citar `InMemoryIdentityStore` como evidencia de aislamiento de producción. Es un adaptador de tests unitarios.
