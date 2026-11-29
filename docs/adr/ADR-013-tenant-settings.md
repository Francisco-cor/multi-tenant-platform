# ADR-013 — Ajustes por tenant (locale, timezone y branding)

- Estado: aceptado
- Fecha: 2026-11-29
- Contexto: generalización de producto (Fase 6) y roadmap «tenant settings»

## Contexto

La configuración de producto vivía en variables globales (`APP_NAME`, `DEFAULT_LOCALE`, `SUPPORT_EMAIL`). Eso impide que dos organizaciones del mismo despliegue tengan idioma, zona horaria o identidad visual distintas, y obliga a un fork por vertical o por cliente.

Las feature flags ya resuelven interruptores por tenant, pero su modelo `flag/enabled/payload` no es una API tipada de configuración: mezclar branding con kill switches dificulta validar, auditar y presentar los valores.

## Decisión

1. **Tabla propia `tenant_settings`** (migración `0034`), una fila por organización:
   - `locale`, `timezone`, `display_name`, `primary_color`, `logo_url` y trazabilidad (`updated_by`, `created_at`, `updated_at`).
   - La ausencia de fila significa «valores por defecto de la plataforma» (`en`, `UTC`, sin branding). No hay backfill ni fila obligatoria.
   - `RLS FORCE` con la policy `tenant_id = app_tenant_id()`; `platform_app` puede `SELECT/INSERT/UPDATE`, no `DELETE`. La baja de la organización elimina la fila por `ON DELETE CASCADE`.
   - Restricciones de base para locale (`xx` o `xx-YY`), color hex de seis dígitos, URL `http(s)` y longitudes; el trigger existente mantiene `updated_at`.
2. **Permisos existentes**: `GET /v1/settings` exige `organization:read`; `PATCH /v1/settings` exige `organization:update`. No se añade un permiso nuevo: owner y admin ya pueden cambiar la organización, manager/operator/auditor solo leer.
3. **API tipada y parcial**:
   - `GET` devuelve los valores efectivos, con `updatedAt: null` cuando son defaults.
   - `PATCH` acepta un subconjunto de campos; los ausentes conservan su valor y `null` limpia `displayName`, `primaryColor` o `logoUrl`.
   - Zod valida locale, timezone IANA (vía `Intl`), color y URL antes de tocar la base. `logoUrl` se limita a `http(s)` para no aceptar esquemas ejecutables.
   - Cada actualización escribe auditoría `tenant_settings.updated` con la lista de campos modificados.
4. **UI de administración** en `/settings`:
   - Owner/admin ven el formulario; los demás roles ven los valores en modo lectura.
   - El enlace de navegación solo aparece con `organization:update`.
   - Los valores son la fuente de verdad del tenant; aplicar el tema y el locale al shell público queda como follow-up explícito.

## Consecuencias

- Dos organizaciones del mismo despliegue pueden declarar idioma, zona horaria y branding sin tocar variables globales ni código de dominio.
- `GET /v1/settings` no crea filas: un tenant que nunca guardó ajustes no ensucia la tabla y lee defaults deterministas.
- La actualización es last-write-wins sobre la fila completa (el handler fusiona el patch con el valor actual). Es aceptable para configuración de baja frecuencia; si se necesita concurrencia optimista, se añadirá `updated_at`/ETag en otra migración.
- El shell todavía no aplica `displayName`, `primaryColor` ni `locale`; hacerlo requiere resolver los ajustes antes del render y decidir precedencia frente a la cookie de idioma. Se mantiene como trabajo siguiente en el roadmap.
- `locale` acepta BCP-47 básico aunque la UI solo ofrezca `en`/`es`; almacenar un locale no compilado no rompe la API, pero la UI lo mostrará como valor no seleccionado.

## Verificación

- `packages/db/src/isolation.rls.test.ts`: lectura cruzada bloqueada y escritura con `tenant_id` ajeno rechazada.
- `packages/db/src/security-invariants.integration.test.ts`: la tabla entra en el catálogo genérico de RLS/policies.
- `apps/api/src/tenant-settings.test.ts`: defaults, patch parcial, limpieza con `null`, auditoría y `403` para operator.
- `apps/api/src/tenant-settings.integration.test.ts`: upsert persistente y aislamiento entre tenants con PostgreSQL real.
- `tests/e2e/settings.spec.ts`: edición/persistencia como owner y vista de solo lectura como operator.

## Referencias

- [`packages/db/migrations/schema/0034_tenant_settings.sql`](../../packages/db/migrations/schema/0034_tenant_settings.sql)
- [`apps/api/src/tenant-settings-store.ts`](../../apps/api/src/tenant-settings-store.ts)
- [`docs/api/openapi.yaml`](../api/openapi.yaml)
- [ROADMAP.md](../../ROADMAP.md)
