# Plan de implementación — 2026-11-28

> Auditoría profunda y plan de corrección/generalización para convertir el repositorio en una base open source multi-tenant reutilizable, no en una demo de un vertical concreto.
>
> Estado: **propuesto y en ejecución**. Este documento es la fuente de verdad de la sesión; el estado histórico sigue en [`docs/internal/IMPLEMENTATION_PLAN.md`](docs/internal/IMPLEMENTATION_PLAN.md).

## 1. Baseline verificado (antes de tocar código)

Ejecutado en `main` limpio, con dependencias instaladas:

| Gate                                | Resultado                                                   |
| ----------------------------------- | ----------------------------------------------------------- |
| `pnpm typecheck`                    | 10/10 paquetes OK                                           |
| `pnpm test:unit`                    | 443 tests, 382 pasados, 0 fallos, 61 integraciones omitidas |
| `pnpm test:scripts`                 | 18/18                                                       |
| `pnpm openapi:check`                | 65 operaciones; spec y tabla de rutas coinciden             |
| `node scripts/check-docs-links.mjs` | 64 documentos, sin enlaces roto                             |
| `pnpm migrate:check`                | 39 migraciones, 0 warnings                                  |

No se ejecutaron integración real (PostgreSQL/Redis/S3), Docker ni E2E en esta sesión; esos gates viven en CI y se declaran como no ejecutados.

## 2. Método

- 7 subagentes de auditoría con alcance estrecho y presupuesto de lecturas: seguridad/OIDC, API/órdenes, RLS/migraciones, worker/outbox, web/BFF, DevOps/observabilidad y OSS/generalización.
- Revisión propia del lead sobre composición de la API, worker, web, CI y documentación.
- Cada hallazgo se contrastó contra el código real; los informes completos quedaron en `.agent-audit/` (scratch, no se versiona) y se consolidan en [`docs/audit/2026-11-28-deep-audit.md`](docs/audit/2026-11-28-deep-audit.md).

## 3. Diagnóstico

### 3.1 Fortalezas que no se tocan

- Aislamiento en tres capas (contexto autenticado, repositories tenant-scoped, RLS `FORCE`) y roles PostgreSQL separados.
- Outbox transaccional, dedupe, leases, DLQ, idempotencia de pagos y HMAC de webhooks.
- Contratos Zod/OpenAPI validados contra la tabla real de rutas.
- OIDC con state/nonce/PKCE, consumo atómico del state y validación completa del ID token.
- CI con SHA pinning, imágenes por digest, non-root, SBOM-less pero con escaneos reales; documentación honesta sobre fases parciales.

### 3.2 Hallazgos consolidados (prioridad de ejecución)

| ID         | Sev   | Hallazgo                                                                                                                                                    | Evidencia                                                             |
| ---------- | ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| N-01       | P1    | Las órdenes no reservan, consumen ni liberan inventario; `inventory_reservations.order_id` nunca se escribe                                                 | `apps/api/src/app.ts:2145-2235`, `inventory-store.ts:440`             |
| N-02       | P1    | `POST /v1/inventory/reserve` no es idempotente; un reintento duplica stock/movimientos                                                                      | `app.ts:2050-2107`, `inventory-store.ts:403-477`                      |
| F2         | P1    | La DLQ del outbox guarda `payload: {}`; el replay no puede reproducir el evento                                                                             | `apps/worker/src/relay/outboxRelay.ts:161-170`                        |
| F1         | P1    | Un error de bookkeeping dentro del `catch` revierte el chunk después de publicar en Redis                                                                   | `outboxRelay.ts:151-198`                                              |
| F4         | P1    | El scheduler solo deduplica por `jobId`; un job fallido bloquea su ventana para siempre                                                                     | `apps/worker/src/scheduler.ts:66-77`                                  |
| F6         | P1    | Un proceso muerto deja el lease de dedupe 5 min; el retry recibe `JobInProgressError` sin contrato                                                          | `apps/worker/src/dedup.ts:169-182`                                    |
| AUTH-01    | P1    | La postura de seguridad depende de `NODE_ENV`; valores ausentes/raros degradan cookies, CSRF, HSTS y OIDC                                                   | `app.ts:623-624,697-703,763-769,1112`                                 |
| WEB-01/02  | P1*   | El BFF confía en `x-tenant-host`/`x-tenant-slug`; en loopback o si se salta el middleware, el cliente elige tenant                                          | `apps/web/middleware.ts:89-96`, `app/api/v1/[...path]/route.ts:37-54` |
| D-01/02    | P1    | Alertmanager sin targets y reglas sin `up`/`absent()`: el fallo del worker congela gauges y no alerta                                                       | `infra/prometheus/prometheus.yml:47-51`, `alerts.yml:124-152`         |
| D-03/04    | P1    | Sin backup/PITR; scrape de API sin token mientras una regla asume que hay auth                                                                              | `prometheus.yml:14-20`, `alerts.yml:168`                              |
| R-01..R-08 | P1/P2 | Migraciones 0026/0027 borran políticas y dejan ventanas deny-all; `users` sin RLS; `platform_auth` sobre-privilegiado; `SECURITY DEFINER` depende del owner | `packages/db/migrations/schema/0024..0028`                            |
| OSS-01..05 | P1    | Identidad de vertical/entrevista, metadatos de licencia incompletos, contactos placeholder y ausencia de gobernanza                                         | `README.md:3`, `docs/demo.md:1`, `package.json:3-4`, `SECURITY.md:5`  |

Otros P2/P3 relevantes: paginación ausente en órdenes/reservas (N-05); idempotencia ligada a tenant y no a actor (N-04); moneda sin validar (N-06); UUIDs no validados producen 500 (N-03); webhooks resueltos con `OR` (N-12); `/v1/auth/login` sin rate limit (AUTH-03); CSRF no ligado a sesión (AUTH-04); BFF sin timeout/límite de body (WEB-05/06/07); scheduler/shutdown (F5/F7/F10); métricas con IP cruda (D-05); forks que pasan checks por skip (D-06); sin release/SBOM (D-07); docs y claims desactualizados (OSS-11).

## 4. Tesis generalista

El objetivo no es borrar el vertical de Operations Hub, sino dejar claro qué es **core reutilizable** y qué es **módulo de referencia**, y abrir los puntos de extensión:

1. **Core**: identidad/OIDC, organizaciones, memberships, RBAC, tenants por subdominio, RLS, auditoría, feature flags, API keys, rate limit, outbox, worker, archivos S3, webhooks, observabilidad.
2. **Módulos de referencia** (activables/documentables, no obligatorios para otros dominios): branches, orders, inventory, payments, automations.
3. **Configuración de producto** en lugar de marca hardcodeada: `APP_NAME`, `APP_URL`, `SUPPORT_EMAIL`, `DEFAULT_LOCALE`, `TENANT_BASE_DOMAIN`, `SESSION_COOKIE_DOMAIN`, proveedores (`PAYMENT_PROVIDER`, `S3_PROVIDER`, `EMAIL_PROVIDER`).
4. **Entrega de invitaciones** mediante un puerto de email (`console`/`noop`/`http`) en vez de devolver el token solo en dev.
5. **UI bilingüe**: inglés por defecto (OSS) y español como locale; no se traduce todo el corpus de docs de golpe, se añade README/guías canónicas en inglés y espejo español.
6. **Paquete OSS**: licencia/metadatos, gobernanza, soporte, changelog, roadmap, Dependabot, release con SBOM/provenance, `.env.production.example`.
7. **No se cierra nada**: se mantienen los adaptadores fake/in-memory para desarrollo, Stripe/S3 reales, OIDC, y se documentan KMS/Vault, egress proxy, K8s/Terraform como trabajo futuro explícito.

## 5. Fases

### Fase 0 — Preparación (hecho)

- Snapshot de baseline y auditorías.
- `.agent-audit/` fuera de git; se consolidará en `docs/audit/`.
- Ramas por workstream y worktrees para paralelismo sin mezclar el árbol principal.
- Criterio de merge: cada rama pasa `typecheck`, tests del workspace y `openapi:check` antes de entrar a `main`.

### Fase 1 — Integridad de API (rama `fix/api-integrity`)

Objetivo: cerrar los fallos P1/P2 de contrato y datos que no requieren rediseño.

1. Validar UUIDs en body/query/params de inventario, órdenes y pagos; mapear `22P02` a 400.
2. Normalizar y validar moneda ISO-4217 (mayúsculas + allowlist) y reflejarlo en OpenAPI.
3. Ligar la idempotencia de órdenes al actor (`created_by`/API key) además del tenant; rechazar replay de otro actor.
4. Resolver webhooks por `provider_ref` primero y persistir `provider_ref` en eventos repetidos; índice único parcial.
5. Aplicar rate limit a `GET /v1/payments/:id` y `GET /v1/orders/:id/payments`; documentar 429.
6. Paginación keyset (`limit`/`cursor`/`nextCursor`) en órdenes y reservas, con contrato compartido entre stores.
7. Guardas de cantidad y de pertenencia de branch en el store persistente; tests negativos.
8. Tests de contrato para ambos stores (memoria y persistente) y para los errores 400/409/429.

Aceptación: `pnpm openapi:check`, tests unitarios de API y typecheck verdes; ningún endpoint devuelve 500 por UUID malformado.

### Fase 2 — Sagas de orden e inventario (rama `feat/order-inventory`)

Objetivo: que una orden pueda reservar stock y que el pago consuma/libere la reserva.

1. Migración `0031`: FK/índice de `inventory_reservations.order_id`, constraint de estado y helper de transición.
2. `POST /v1/orders` acepta `reservationId` opcional; se valida tenant/branch/estado/expiración y se liga en la misma transacción del store persistente.
3. Endpoints `POST /v1/inventory/reservations/:id/release` y `.../consume` con permisos y auditoría.
4. `processPayment` consume la reserva al pasar a `paid`; libera en `failed`/cancelación; idempotente por estado.
5. Tests de no-oversell, replay, expiración y compensación; ADR-011.
6. Documentar el flujo y sus límites (sin precios/line items todavía).

Aceptación: integración con PostgreSQL (CI) demuestra que no se vende dos veces el mismo stock y que un pago fallido libera.

### Fase 3 — Endurecimiento de auth y web (ramas `fix/auth-hardening`, `fix/web-bff`)

Auth (app.ts/config):

1. `SECURITY_PROFILE`/`DEPLOYMENT_ENV` explícito; valores desconocidos se tratan como production-like; log de postura al arrancar.
2. `dev-login` solo en loopback y con `WEB_PUBLIC_URL` local; arranque rechazado si se habilita con origen público.
3. Rate limit en `/v1/auth/login` y `/v1/auth/callback`; cache de discovery.
4. Limpiar state cookie en todo callback y comparar con `safeEqual`.
5. CSRF solo exento cuando la credencial resuelta es Bearer/API key, no por presencia de header.
6. Validar `SESSION_COOKIE_DOMAIN` contra `TENANT_BASE_DOMAIN` en boot.
7. Tests de postura (cookies Secure/HSTS/CSRF) y de callback fallido.

Web (apps/web):

8. Validar `x-tenant-host` en el BFF con `parseTenantHost` + allowlist; 400 si no coincide.
9. Firmar los headers internos de tenant con `INTERNAL_TENANT_SECRET` (HMAC) y rechazar loopback sin firma.
10. Construir redirects de switch desde config del servidor; nunca desde headers.
11. Comparar origen completo (scheme+host+port) y aceptar `Sec-Fetch-Site: same-origin`.
12. Allowlist de `content-type` de respuesta + `nosniff`; límite de body y timeout del upstream.
13. Envolver `formData()` en try; mapear errores y request-id.
14. Nav móvil accesible, `aria-current` exacto, skip link, `autoComplete=username`.
15. `loading.tsx`/`error.tsx` de segmento y mapeo 401/403/404.

Aceptación: tests de tenant trust/CSRF y `pnpm --filter @platform/web test`; build de Next.

### Fase 4 — Fiabilidad del worker (rama `fix/worker-reliability`)

1. Guardar el payload real al dead-letter y re-drive desde `outbox_events`.
2. Aislar el bookkeeping del chunk (savepoint o catch interno); nunca revertir efectos ya publicados.
3. Corregir `on conflict` del DLQ y cap de intentos.
4. Claim duradero por `(task, window)` para maintenance; métricas de fallo.
5. `shutdown` con exit code no-cero si el drain falla; esperar `force()`; timer refeado.
6. Liberar leases propios en SIGTERM; `JobInProgressError` con retry demorado.
7. Reclaim de lease solo tras N fallos/verificación de ownership; dedupe `(tenant_id, job_id)`.
8. Métricas de duplicados/stuck; runbook derivado de constantes.

Aceptación: tests unitarios de worker y `typecheck`; runbook actualizado.

### Fase 5 — Datos/RLS (rama `fix/db-invariants`)

1. Test de catálogo: toda tabla con `tenant_id` tiene `relrowsecurity` y `relforcerowsecurity`; toda policy de escritura tiene `WITH CHECK`; roles sin `SUPERUSER`/`BYPASSRLS` indebido; `SECURITY DEFINER` con `search_path`.
2. `0032` correctiva: `NOINHERIT` para `platform_worker`, reducción de grants de `platform_auth`, restauración/aserción de políticas de `platform_audit_log` y `tenant_users`.
3. No reescribir migraciones ya aplicadas; documentar la ventana histórica 0026-0028 en ADR/runbook.
4. Test de aislamiento con rol no-owner y GUC ausente/malformado.
5. Documentar el límite honesto: `app.tenant_id` es guardrail contra bugs, no frontera contra una app comprometida.

Aceptación: catálogo y tests de integración pasan en CI con PostgreSQL real.

### Fase 6 — Generalización de producto (rama `feat/generalist`)

1. Config: `APP_NAME`, `APP_URL`, `SUPPORT_EMAIL`, `DEFAULT_LOCALE`, `SUPPORTED_LOCALES`, `EMAIL_PROVIDER`, `EMAIL_FROM`, `INTERNAL_TENANT_SECRET`.
2. Branding en web (sin "Operations Hub" hardcodeado); título/description desde config.
3. i18n mínimo `en`/`es` con catálogo de mensajes; inglés por defecto, español seleccionable; páginas y acciones migradas.
4. `packages/notifications`: puerto de email con `noop`/`console`/`http`, plantilla de invitación y tests.
5. API de invitaciones usa el adaptador; en dev sigue devolviendo token; nunca loguea el token.
6. Tenant settings (`0033`): locale, timezone, branding (`display_name`, `primary_color`, `logo_url`), API y página de ajustes.
7. Landing del dominio base + documentación de módulos de referencia vs core.
8. Tests de settings/email/i18n y actualización de OpenAPI.

Aceptación: un fork puede cambiar marca, idioma y proveedor de email sin tocar código de dominio.

### Fase 7 — Paquete OSS (rama `chore/oss-packaging`)

1. README canónico en inglés + `README.es.md`; posicionamiento genérico; quickstart con migrate/seed.
2. `CODE_OF_CONDUCT.md`, `SUPPORT.md`, `GOVERNANCE.md`, `MAINTAINERS.md`, `CHANGELOG.md`, `ROADMAP.md`.
3. Issue forms + `config.yml`, PR template con DCO, CODEOWNERS real.
4. `docs/CONFIGURATION.md`, `docs/EXTENDING.md`, `docs/TRANSLATIONS.md`, `.env.production.example`.
5. Renombrar `docs/demo.md` a `docs/tour.md` y quitar "entrevista"; mover plan/sondeo internos a `docs/internal/`.
6. Corregir claims: `/metrics` con token, S3Mock (no MinIO), E2E en CI.
7. `package.json` con license/repository/homepage/bugs/description/keywords; copyright holder confirmado.
8. `.github/dependabot.yml`, `release.yml` con SBOM/provenance, `dependency-review` en PR.
9. Alertmanager con receiver local + reglas `up`/`absent`; backup script documentado; compose hardening (log limits, no-new-privileges, healthchecks).
10. `docs/audit/2026-11-28-deep-audit.md` consolidado.

Aceptación: `docs-links`, `format:check`, `lint`, CI config válida; un lector externo entiende licencia, soporte, alcance y cómo extender.

### Fase 8 — Verificación y merge

1. Revisión de diff por rama y commits atómicos.
2. Merge ordenado a `main` (sin fast-forward cuando aporte contexto).
3. `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm test:unit`, `pnpm test:scripts`, `pnpm openapi:check`, `pnpm migrate:check`, `node scripts/check-docs-links.mjs`.
4. `pnpm build` (API/worker/web) si el entorno lo permite.
5. Actualizar README/IMPLEMENTATION_PLAN con estado real; no declarar verdes integración/E2E no ejecutados.

## 6. Estrategia de ramas y paralelismo

| Rama                     | Archivos propietaria                                                         | Puede correr en paralelo con |
| ------------------------ | ---------------------------------------------------------------------------- | ---------------------------- |
| `fix/api-integrity`      | `apps/api/src/app.ts`, stores, `docs/api/openapi.yaml`, tests de API         | worker, web, docs            |
| `fix/worker-reliability` | `apps/worker/**`, runbooks de worker                                         | API, web, docs               |
| `fix/web-bff`            | `apps/web/**`                                                                | API, worker, docs            |
| `fix/auth-hardening`     | `app.ts` (auth), `packages/config`                                           | worker, docs (no web)        |
| `fix/db-invariants`      | `packages/db/**`, migraciones                                                | web, docs                    |
| `feat/generalist`        | `packages/config`, `packages/notifications`, `apps/web`, `app.ts` (settings) | docs                         |
| `chore/oss-packaging`    | README/docs/.github/infra/package.json                                       | todos                        |

Reglas:

- Un worktree por rama paralela; `node_modules` enlazado desde el árbol principal para no reinstalar.
- Si dos ramas tocan `app.ts`, no se ejecutan a la vez: auth/settings van después de `fix/api-integrity`.
- Cada rama se mergea a `main` solo tras sus gates; después se actualiza el resto de ramas antes de mergear.
- Los commits usan Conventional Commits y se agrupan por cambio lógico (no un commit por archivo).

## 7. Desglose de commits (objetivo ≥ 50)

### API (12)

1. `fix(api): validate uuid identifiers on inventory and order routes`
2. `fix(api): normalize and validate iso-4217 currencies`
3. `fix(api): map invalid uuid database errors to 400`
4. `fix(api): bind order idempotency keys to the acting principal`
5. `refactor(api): extract webhook attempt resolution helper`
6. `fix(api): resolve payment webhooks by provider reference first`
7. `fix(api): persist provider reference on repeated webhook outcomes`
8. `fix(api): rate limit payment read endpoints`
9. `feat(api): add cursor pagination to orders`
10. `feat(api): add cursor pagination to inventory reservations`
11. `test(api): run shared store contract tests for memory and postgres`
12. `docs(api): document pagination, currency and 429 responses`

### Orden/inventario (7)

13. `feat(db): link reservations to orders with guarded transitions`
14. `feat(api): accept a reservation when creating an order`
15. `feat(api): add reservation release and consume endpoints`
16. `feat(worker): consume reservations when payments settle`
17. `feat(worker): release reservations when payments fail`
18. `test(api): prove order and reservation flows cannot oversell`
19. `docs(adr): record the order-inventory saga`

### Auth (7)

20. `fix(config): add an explicit fail-closed security profile`
21. `fix(api): restrict dev login to loopback and local origins`
22. `fix(api): rate limit oidc login and callback`
23. `fix(api): clear oidc state on every callback exit`
24. `fix(api): exempt csrf only for header-authenticated requests`
25. `fix(config): validate session cookie domain at boot`
26. `test(api): cover security posture and callback failures`

### Web (12)

27. `fix(web): validate forwarded tenant hosts in the bff`
28. `feat(web): sign middleware tenant headers`
29. `fix(web): build organization switch redirects from server config`
30. `fix(web): compare full origins for csrf`
31. `fix(web): constrain proxied content types`
32. `fix(web): cap proxied bodies and time out upstream calls`
33. `fix(web): map malformed switch payloads to 400`
34. `feat(web): add accessible mobile navigation`
35. `fix(web): correct navigation active state boundaries`
36. `feat(web): add segment loading and error boundaries`
37. `fix(web): improve login and skip-link accessibility`
38. `test(web): add tenant trust and csrf regression tests`

### Worker (8)

39. `fix(worker): preserve outbox payloads when dead-lettering`
40. `fix(worker): isolate dlq bookkeeping from published chunks`
41. `fix(worker): dedupe maintenance windows durably`
42. `fix(worker): exit non-zero when graceful drain fails`
43. `fix(worker): release job leases during shutdown`
44. `fix(worker): require ownership confirmation before lease reclaim`
45. `fix(worker): scope dedupe keys by tenant`
46. `docs(runbooks): derive worker recovery horizons from constants`

### Datos/RLS (5)

47. `test(db): assert rls and role invariants in the catalog`
48. `fix(db): add corrective security invariants migration`
49. `test(db): cover missing and malformed tenant gucs`
50. `docs(adr): document the rls trust boundary`
51. `docs(runbooks): document the 0026-0028 policy window`

### Generalista (12)

52. `feat(config): add application branding and locale settings`
53. `feat(notifications): add a pluggable email adapter`
54. `feat(api): deliver invitation emails through the adapter`
55. `feat(db): add tenant settings`
56. `feat(api): expose tenant settings`
57. `feat(web): add a tenant settings page`
58. `refactor(web): extract the message catalog`
59. `feat(web): default to english with spanish locale`
60. `feat(web): add a base-domain landing page`
61. `docs(architecture): separate core from reference modules`
62. `test(notifications): cover adapters and invitation delivery`
63. `docs(api): document tenant settings and email configuration`

### OSS/DevOps (12)

64. `docs: rewrite readme for a generalist open-source platform`
65. `docs: add community health and governance files`
66. `docs: add configuration and extension guides`
67. `docs: correct stale metrics, s3 and e2e claims`
68. `docs: rename the demo tour and remove interview framing`
69. `chore: add package metadata and license headers`
70. `ci: add dependency review and dependabot`
71. `ci: add a tag-driven release with sbom and provenance`
72. `feat(infra): add alertmanager and missing liveness alerts`
73. `fix(compose): harden local services and log rotation`
74. `docs(runbooks): add backup and restore verification`
75. `docs(audit): publish the 2026-11-28 deep audit`

### Verificación (3)

76. `chore: format and lint after merges`
77. `docs: refresh status and evidence tables`
78. `test: final gate run and skipped-test audit`

> Los números son orientativos; el merge puede consolidar commits triviales, pero no se permite un commit gigante con toda la sesión.

## 8. Verificación

Obligatorio antes de cada merge:

```bash
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test:unit
pnpm test:scripts
pnpm openapi:check
pnpm migrate:check
node scripts/check-docs-links.mjs
```

Cuando haya servicios:

```bash
pnpm build
RUN_DB_INTEGRATION=1 pnpm --filter @platform/db test:integration
RUN_WORKER_INTEGRATION=1 pnpm --filter @platform/worker test:integration
RUN_API_INTEGRATION=1 RUN_S3_INTEGRATION=1 pnpm --filter @platform/api test:integration
pnpm test:e2e
```

En esta sesión no se declaran verdes los gates que requieren Docker/PostgreSQL/Redis/S3 si no se ejecutan; se reportan como no ejecutados.

## 9. Riesgos y mitigaciones

| Riesgo                                               | Mitigación                                                                                                               |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Refactor de `app.ts` rompe rutas o contrato          | Cambios incrementales; `openapi:check` y `contract.test.ts` en cada commit; no mover handlers en la misma fase que fixes |
| Migraciones nuevas rompen despliegues existentes     | Solo migraciones expand; nada de reescribir 0024-0030; tests de catálogo y restore drill documentado                     |
| Paralelismo pisa archivos                            | Worktrees + tabla de propiedad; auth/settings secuenciales tras API                                                      |
| Subagentes con contexto limitado                     | Tareas estrechas, presupuesto de lecturas, informes en `.agent-audit/`, revisión y gates del lead                        |
| Cambios de seguridad rompen tests existentes         | Tests negativos nuevos y actualización explícita de expectativas; justificar en el commit                                |
| Generalización percibida como "pérdida" del vertical | Mantener módulos de referencia y docs de Operations Hub; no borrar funcionalidad                                         |

## 10. Fuera de alcance (documentado, no silencioso)

- KMS/Vault gestionado, egress proxy con allowlist, Stripe sandbox/live, OIDC contra IdP real, K8s/Terraform, facturación SaaS, precios/line items, email transaccional real (solo puerto/adaptador).
- Multi-región activa y edición colaborativa.

## 11. Criterio de cierre

1. `main` contiene los cambios mergeados y los gates locales pasan.
2. Cada P1 tiene fix + test o está explícitamente documentado como no resuelto con motivo.
3. README y docs reflejan el estado real y la licencia/ownership.
4. Existe un release candidate `v0.2.0` documentado (aunque no se publique).
5. El informe final lista commits, ramas, gates ejecutados, no ejecutados y gaps restantes.

---

## 12. Estado de ejecución (2026-11-28, cierre de sesión)

### Completado

- **Fase 1 — API**: UUIDs, moneda ISO-4217, idempotencia ligada al actor, webhooks por `provider_ref`, rate limit de lecturas de pago, paginación keyset de órdenes/reservas y tests de ambos stores.
- **Fase 2 — Orden/inventario**: migración 0031, `reservationId` en checkout, transacciones persistentes con `FOR UPDATE`, endpoints `release`/`consume`, consumo del worker al pagar, ADR-011 y tests de no-oversell.
- **Fase 3 — Auth/web**: perfil de seguridad fail-closed, `SECURITY_PROFILE`, dev-login solo loopback, rate limit de OIDC, state cookie limpiada en todo callback, CSRF ligado a la cookie de sesión, validación de `SESSION_COOKIE_DOMAIN`; BFF valida tenant, firma HMAC de headers, origen completo, content-types, límites de body, timeouts, redirects seguros, nav móvil y accesibilidad.
- **Fase 4 — Worker**: payload real en DLQ, bookkeeping aislado con savepoint, claim de ventanas de maintenance con reintentos, shutdown con exit code correcto, liberación de leases, reclaim con confirmación de ownership, dedupe por tenant.
- **Fase 5 — Datos/RLS**: migración 0032 (`NOINHERIT`, revokes de `platform_auth`), test de catálogo de RLS/policies/roles/SECURITY DEFINER; verificado contra PostgreSQL real.
- **Fase 6 — Generalización (parcial)**: `APP_NAME`/`SUPPORT_EMAIL`/branding configurable, paquete `@platform/notifications` con adaptadores noop/console/http, entrega best-effort de invitaciones, guías de configuración/extensión/traducciones, `.env.production.example`.
- **Fase 7 — OSS/DevOps (parcial)**: README/README.es generalistas, tour sin "entrevista", gobernanza (COC/SUPPORT/GOVERNANCE/MAINTAINERS/CHANGELOG/ROADMAP), Dependabot, release con SBOM/provenance, Alertmanager local, reglas `up`/`absent`, compose hardening, auditoría 2026-11-28 publicada.
- **Fase 8 — Verificación**: ver abajo.

### Evidencia ejecutada en esta sesión

| Gate                                                 | Resultado                                                   |
| ---------------------------------------------------- | ----------------------------------------------------------- |
| `pnpm typecheck`                                     | 11/11 paquetes OK                                           |
| `pnpm test:unit`                                     | 482 tests, 415 pasados, 0 fallos, 67 integraciones omitidas |
| `pnpm test:scripts`                                  | 18/18                                                       |
| `pnpm openapi:check`                                 | 67 operaciones; runtime y spec coinciden                    |
| `pnpm migrate:check`                                 | 41 migraciones, 0 warnings                                  |
| `node scripts/check-docs-links.mjs`                  | 69 documentos, sin enlaces roto                             |
| `pnpm build`                                         | 11/11 tareas OK (API, worker, web/Next)                     |
| `pnpm lint`                                          | 11/11 OK                                                    |
| `pnpm format:check`                                  | OK                                                          |
| Integración DB (PostgreSQL 17 real)                  | 10/10, catálogo de seguridad incluido                       |
| Integración API (PostgreSQL + Redis + S3Mock)        | 19/19                                                       |
| Integración worker (PostgreSQL + Redis), DB limpia   | 6/6                                                         |
| Migraciones desde cero                               | 41/41 aplicadas                                             |
| `docker compose config`                              | OK (validado por el agente DevOps)                          |
| `promtool check config/rules`, `amtool check-config` | OK, 29 reglas                                               |

No ejecutados: E2E Playwright, builds de imágenes Docker, despliegue real, Stripe/OIDC reales.

### Gaps que permanecen (explícitos)

1. **i18n de UI**: el shell (layout, navegación, login, aceptación de invitaciones y 404 de tenant) usa un catálogo en/es con resolución por cookie, `Accept-Language` y `DEFAULT_LOCALE`. Las páginas de dominio siguen en español; ver `docs/TRANSLATIONS.md` y el ROADMAP.
2. **Tenant settings**: no hay tabla/API de branding por tenant (locale, colores, logo). `APP_NAME` es global.
3. **Invitaciones en web (hecho 2026-11-29)**: el email enlaza al subdominio del tenant y `/invitations/<token>` completa la aceptación tras el login; el retorno sobrevive a dev-login y OIDC. La API distingue `INVITATION_INVALID` de `INVITATION_EMAIL_MISMATCH`.
4. **Release de reserva ante pago fallido**: cubierto por expiración y endpoint explícito, no automático en el worker.
5. **RLS histórica 0026–0028**: no se reescribieron migraciones aplicadas; se añadió 0032 y tests de catálogo. La ventana queda documentada en la auditoría.
6. **Usuarios globales (hecho 2026-11-29)**: `users` tiene RLS `FORCE` y `platform_list_my_memberships()` es `SECURITY INVOKER` (migración 0033, ADR-012). El código nuevo resuelve organizaciones con `platform_auth`; los dos helpers `SECURITY DEFINER` quedan deprecados para el próximo contract.
7. **KMS/Vault, egress proxy, Stripe live, K8s/Terraform, backups automáticos, CDN/antivirus**: fuera de alcance, sin cambios.
8. **Release `v0.2.0`**: el workflow existe, no se ha taggeado ni publicado.

### Cómo revisar esta sesión

```bash
git log --oneline a3b866f..HEAD
git diff --stat a3b866f..HEAD
```

Los commits están agrupados por fase y rama; los merges conservan el contexto de cada workstream.

---

## 13. Continuación 2026-11-29 — invitaciones web, i18n de shell y RLS de users

### 13.1 Cambios entregados

- **Aceptación web de invitaciones**: el email enlaza al subdominio del tenant
  (`buildInvitationUrl`), `/invitations/<token>` es una ruta pública que
  explica el login y conserva el retorno, y un server action consume la
  invitación. El retorno sobrevive tanto a `dev-login` como a OIDC mediante una
  cookie HttpOnly de 10 minutos; el redirect solo acepta rutas locales. La API
  distingue `INVITATION_INVALID` de `INVITATION_EMAIL_MISMATCH`.
- **i18n de UI**: catálogo tipado en/es en `apps/web/lib/i18n.ts`, resolución por
  cookie `platform_locale`, `Accept-Language` y `DEFAULT_LOCALE`, selector de
  idioma, `<html lang>` correcto y metadata localizada. Cubiertos shell, login,
  invitaciones, 404, panel, sucursales, pedidos, inventario, archivos, miembros,
  badges de estado, loading y error boundaries; importes y fechas usan el locale
  de la petición.
- **RLS de `users` y membresías sin definer**: migración `0033` con RLS `FORCE`,
  policies por rol, `platform_list_my_memberships()` como `SECURITY INVOKER`,
  eliminación del helper con argumento y deprecación de los dos helpers de
  organización. El contexto tenant propaga `app.user_id` en todas las
  transacciones y la resolución de organizaciones pasa por `platform_auth`.
- **Documentación**: ADR-012, actualización de identidad/aislamiento, configuración
  de locales, política de traducción de UI, auditoría (estado de remediación),
  README/README.es, ROADMAP y CHANGELOG. El plan histórico se movió a
  `docs/internal/`; se añadió `CITATION.cff` y CODEOWNERS explicita las rutas de
  seguridad, API, web, base de datos e infraestructura. `SECURITY.md` corrigió
  las afirmaciones obsoletas sobre `/metrics`, MinIO y E2E.

### 13.2 Evidencia ejecutada

| Gate                                                 | Resultado                                                   |
| ---------------------------------------------------- | ----------------------------------------------------------- |
| `pnpm typecheck`                                     | 11/11 paquetes OK                                           |
| `pnpm lint`                                          | 11/11 OK                                                    |
| `pnpm test:unit`                                     | 492 tests, 422 pasados, 0 fallos, 70 integraciones omitidas |
| `pnpm --filter @platform/web test`                   | 68 tests, 0 fallos                                          |
| `pnpm test:scripts`                                  | 18/18                                                       |
| `pnpm openapi:check`                                 | 67 operaciones, hash actualizado                            |
| `pnpm migrate:check`                                 | 42 migraciones, 0 warnings                                  |
| `node scripts/check-docs-links.mjs`                  | 71 documentos, sin enlaces roto                             |
| `pnpm format:check`                                  | OK                                                          |
| `pnpm build`                                         | 11/11 tareas OK (API, worker, web/Next)                     |
| DB suites con PostgreSQL 16 (`RUN_DB_INTEGRATION=1`) | 54 tests, 0 fallos, incluidos RLS de users y catálogo       |
| API `persistent-identity.integration`                | 6/6 con PostgreSQL real                                     |
| API invitaciones (unit)                              | 9 tests entre enlace, email y aceptación                    |
| `pnpm test:e2e` (Playwright, Chromium)               | 17/17, incluidos shell ES/EN, panel y flujo de tenant       |

No ejecutados: OIDC/Stripe reales y despliegue real. Los builds de imágenes Docker los cubre CI.

### 13.3 Pendiente inmediato

1. Tenant settings (locale/timezone/branding por tenant) sobre feature flags.
2. Release de contract: eliminar los helpers `SECURITY DEFINER` de organización
   una vez desplegado `0033`.
3. Release `v0.2.0`: tag, notas y SBOM/provenance.

---

## 14. Tenant settings — 2026-11-29

### 14.1 Entregado

- Migración `0034`: tabla `tenant_settings` (locale, timezone, display_name,
  primary_color, logo_url, trazabilidad), RLS `FORCE`, policy por tenant y
  trigger de `updated_at`. La ausencia de fila significa defaults (`en`, `UTC`,
  sin branding).
- Store persistente e in-memory (`tenant-settings-store.ts`) con `get`/`put`;
  el API lo cablea también cuando `persistentAdapters` está activo.
- `GET /v1/settings` (`organization:read`) y `PATCH /v1/settings`
  (`organization:update`), validación Zod de locale/timezone IANA/color/URL
  http(s), patch parcial con `null` para limpiar y auditoría
  `tenant_settings.updated`.
- Página `/settings` con formulario para owner/admin y vista de solo lectura
  para el resto; enlace de navegación solo con `organization:update`.
- Tests: store in-memory, rutas en memoria (defaults, patch parcial, limpieza,
  auditoría, `403`, validaciones), integración persistente con PostgreSQL, RLS
  cruzada en `isolation.rls.test.ts` y E2E de edición/lectura.
- OpenAPI 3.1 (`TenantSettings`, `TenantSettingsUpdateRequest`), ADR-013,
  roadmap, changelog, README bilingüe y referencia de configuración.

### 14.2 Evidencia ejecutada

| Gate                                                | Resultado                                                   |
| --------------------------------------------------- | ----------------------------------------------------------- |
| `pnpm typecheck`                                    | 11/11 paquetes OK                                           |
| `pnpm lint`                                         | 11/11 OK                                                    |
| `pnpm test:unit`                                    | 499 tests, 427 pasados, 0 fallos, 72 integraciones omitidas |
| `pnpm --filter @platform/web test`                  | 68 tests, 0 fallos                                          |
| `pnpm test:e2e`                                     | 19/19, incluidos ajustes owner/reader                       |
| `pnpm test:scripts`                                 | 18/18                                                       |
| `pnpm openapi:check`                                | 69 operaciones, hash actualizado                            |
| `pnpm migrate:check`                                | 43 migraciones, 0 warnings                                  |
| `node scripts/check-docs-links.mjs`                 | 72 documentos, sin enlaces roto                             |
| `pnpm format:check`                                 | OK                                                          |
| `pnpm build`                                        | 11/11 tareas OK                                             |
| DB suites (`RUN_DB_INTEGRATION=1`, PostgreSQL 16)   | 55 tests, 0 fallos                                          |
| API persistente + settings (`RUN_DB_INTEGRATION=1`) | 7 tests, 0 fallos                                           |

### 14.3 Límites y siguiente paso

1. El shell todavía no aplica `displayName`, `primaryColor` ni el locale del
   tenant: la precedencia frente a `platform_locale`/`Accept-Language` y el
   theming requieren una decisión de producto y un E2E propio.
2. La edición es last-write-wins; si se necesita concurrencia optimista se
   añadirá ETag/`updatedAt` condicional.
3. Quedan el contract de los helpers `SECURITY DEFINER` (0033) y el release
   `v0.2.0` con tag, notas y SBOM/provenance.
