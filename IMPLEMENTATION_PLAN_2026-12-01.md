# Plan de implementación — 2026-12-01

> Segunda ronda de auditoría profunda y plan de corrección/mejora para `multi-tenant-platform`.
> Documento de sesión: es la fuente de verdad del trabajo que se ejecuta esta vez.
> Sustituye a [`IMPLEMENTATION_PLAN_2026-11-28.md`](IMPLEMENTATION_PLAN_2026-11-28.md), que queda
> obsoleto y sale del árbol en la fase 5 (hallazgo F-09).
>
> Estado: **propuesto y en ejecución**.

## 0. Estado de ejecución

Esta sesión se cerró antes de tiempo, a petición del usuario, con `main` pusheado y verde.

- **Ejecutadas y mergeadas:** fases 1, 2, 3 y 4 completas — 8 workstreams, 8 merges, 72 commits,
  64 hallazgos cerrados de 82.
- **No ejecutadas:** fase 5 (identidad y documentación/OSS) y fase 6 (observabilidad y pulido de
  UI). Las ramas se cortaron y se descartaron sin commits; hay que rehacerlas desde `main`.
- **Siguiente paso concreto:** los cinco P2 abiertos son B-06 (re-invitación), B-09 (etiquetas de
  métrica), B-10 (readiness y lag del outbox), B-11 (email de invitación y reenvío) y F-09 (el plan
  de 2026-11-28 sigue en la raíz). El detalle de todo lo que queda, con su razón, está en
  [`docs/audit/2026-12-01-second-pass.md`](docs/audit/2026-12-01-second-pass.md#qué-queda-abierto).

## 1. Resumen ejecutivo

La plataforma está en mucho mejor estado que un proyecto de referencia medio: el aislamiento
multi-tenant es real y está probado, la configuración del API y del worker falla cerrada, el outbox
tiene dedupe, leases y DLQ, y los gates de calidad están verdes de punta a punta. Esta ronda no
encuentra un problema de arquitectura del aislamiento: encuentra **fallos concretos en las costuras
entre las piezas**, y todos ellos sobreviven a los 499 tests actuales porque ningún test ejercita la
tupla real (rol de PostgreSQL, handle de conexión, forma de la sentencia) que se usa en producción.

Cinco hallazgos P1, verificados con pruebas ejecutables contra un PostgreSQL real:

1. **Todos los trabajos de mantenimiento del worker están muertos.** `platform_worker` fue
   deliberadamente despojado de las tablas de tenant (`0025:123-132`), pero `expire_reservations`,
   `reconcile_payments` y `gc_files` corren con ese handle → `42501 permission denied for function
app_tenant_id`. Las reservas de stock nunca expiran, los pagos `unknown` nunca se reconcilian y
   los ficheros huérfanos nunca se borran. La API no tiene ningún otro camino de expiración.
2. **Tres sentencias del worker no se pueden ejecutar nunca.** `= any(${array})` en Drizzle compila
   a `any(($1,$2,$3)::text[])` → `42846 cannot cast type record to text[]`. El redrive horario del
   outbox y las escrituras de vuelta de expiración y GC fallan siempre.
3. **La migración `schema/0031` rompe las actualizaciones y debilita las instalaciones nuevas.**
   Reutiliza el nombre `inventory_reservations_order_fk` que ya posee `indexes/0007`, con una FK de
   una sola columna en vez de la compuesta `(tenant_id, order_id)`. En una instalación nueva el
   esquema vivo acaba con la FK débil: una reserva puede apuntar a una orden de otro tenant.
4. **El tier web falla abierto.** `apps/web/lib/config.ts:19` decide "producción" con
   `NODE_ENV === 'production'`, mientras API y worker usan el helper que falla cerrado. Sin
   `NODE_ENV`, las cookies pierden `Secure`, el dominio de cookie pasa a `.example.com`, HSTS
   desaparece, `dev-login` se habilita y el secreto HMAC del tenant proof cae al literal publicado
   en el repo.
5. **El único test que probaría el endurecimiento de producción nunca se ejecuta.**
   `playwright.config.ts:55` ignora `prod-headers.spec.ts` y CI usa solo ese config, así que las
   ramas `PROD_MODE` de `web.spec.ts` son inalcanzables.

Además, esta ronda consolida 22 hallazgos P2 y 48 P3 entre los dos sondeos y la revisión del lead.
El detalle con evidencia `path:line`, prueba y arreglo propuesto vive en:

- `.artifacts/probes/backend-findings.md` — 40 hallazgos (B-01…B-40), backend/DB/worker/seguridad.
- `.artifacts/probes/frontend-findings.md` — 35 hallazgos (F-01…F-35), web/CI/infra/docs.
- `.artifacts/probes/lead-findings.md` — 7 hallazgos de la revisión del lead (L-01…L-07).

Esos informes son scratch (`.artifacts/` está en `.gitignore`). Este plan es el artefacto que se
versiona; el estado final se consolida además en `docs/audit/2026-12-01-second-pass.md`.

## 2. Baseline verificado antes de tocar código

Ejecutado en `main` limpio (`415b77e`), con PostgreSQL 16 y Redis 7 reales en contenedores
desechables y las migraciones aplicadas:

| Gate                                  | Resultado                                                 |
| ------------------------------------- | --------------------------------------------------------- |
| `pnpm typecheck`                      | 11/11 paquetes OK                                         |
| `pnpm lint`                           | 11/11 paquetes OK                                         |
| `pnpm test:unit`                      | 499 tests: 427 pasan, 0 fallan, 72 integraciones omitidas |
| `pnpm --filter @platform/api test`    | 182 pasan, 1 omitido (con `DATABASE_URL` y `REDIS_URL`)   |
| `pnpm --filter @platform/worker test` | 99 pasan, 6 omitidos                                      |
| `packages/db` integration             | 12/12                                                     |
| `pnpm test:scripts`                   | 18/18                                                     |
| `pnpm openapi:check`                  | 69 operaciones; spec y tabla de rutas coinciden           |
| `node scripts/check-docs-links.mjs`   | 72 markdown, sin enlaces rotos                            |
| `pnpm migrate:check`                  | 43 migraciones aplicadas en DB limpia, 0 warnings         |
| `pnpm format:check`                   | limpio                                                    |

No se ejecutaron: E2E de navegador (sin binarios de Playwright en esta máquina), Docker build ni
despliegue real. Esos quedan en CI y se marcan como no verificados.

## 3. Método

- Dos subagentes de sondeo con alcance disjunto y presupuesto de lecturas: **backend**
  (`apps/api`, `apps/worker`, `packages/*`, migraciones, docs de API/arquitectura) y
  **web/infra/docs** (`apps/web`, CI, Docker, `infra/`, `scripts/`, `docs/**`, OSS).
- Cada hallazgo se contrastó contra el código real y, para los que importan, se **probó** con
  scripts desechables contra un PostgreSQL 16 migrado (`RUN_DB_INTEGRATION=1`), no solo por lectura.
- El lead re-verificó de forma independiente los cinco P1 y refutó dos hipótesis propias antes de
  convertirlas en plan (detalle en `lead-findings.md`).
- Los `docs/audit/2026-11-28-deep-audit.md` y `ROADMAP.md` se leyeron primero para no reabrir lo ya
  cerrado; lo que resultó ser un cierre falso se reporta como `docs-mismatch` con las dos caras.

## 4. Diagnóstico

### 4.1 Fortalezas que no se tocan

- **Aislamiento en tres capas** con `SET LOCAL ROLE` + `app.tenant_id`, `FORCE ROW LEVEL SECURITY` en
  las 28 tablas de dominio y roles PostgreSQL separados. El sondeo no encontró ninguna ruta de store
  que llegue a la base fuera de `withTenantTransaction`.
- **Configuración fail-closed** en API y worker (`isProductionLike` trata `NODE_ENV` ausente o
  desconocido como desplegado).
- **Outbox transaccional** con `SKIP LOCKED`, dedupe, leases con fencing, DLQ con payload real y
  replay reconstruible.
- **Contrato OpenAPI** validado contra la tabla real de rutas en el propio proceso.
- **Catálogo en/es completo** (334 claves, 0 desajustes de placeholder) y paleta que pasa WCAG AA
  (peor par 6.23:1).
- **CI sustantivo**: acciones pinneadas por SHA, imágenes por digest, jobs de calidad, unit,
  integración, seguridad, CodeQL, Docker, dependency-review y un agregador.

### 4.2 Hallazgos P1 (bloqueantes)

| ID   | Qué                                                                                                         | Evidencia verificada                                                                                                                                            |
| ---- | ----------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B-01 | Los trabajos de mantenimiento corren con un rol sin permisos sobre las tablas de tenant                     | `has_table_privilege('platform_worker','inventory_reservations','SELECT') = false`; probe: `42501` en 3 de 4 tareas                                             |
| B-02 | `= any(${jsArray})` no compila: `any(($1,$2,$3)::text[])`                                                   | probe: `cannot cast type record to text[] code=42846` en redrive, expiry y GC                                                                                   |
| B-03 | `schema/0031` choca con `indexes/0007`: upgrade falla con `42710`, instalación nueva pierde la FK compuesta | simulación de upgrade: `constraint "inventory_reservations_order_fk" … already exists`; `pg_get_constraintdef` muestra FK de una columna                        |
| F-01 | El tier web deriva toda su postura de `NODE_ENV === 'production'` y falla abierto                           | probe: `NODE_ENV` ausente → `isProduction:false, allowDevLogin:true, sessionCookieDomain:'.example.com', internalTenantSecret:'local-development-tenant-proof'` |
| F-02 | El único test de CSP/HSTS de producción está excluido de todos los runs de CI                               | `playwright.config.ts:55` + `ci.yml:365`; `grep` de `playwright.prod` en `.github` vacío                                                                        |

### 4.3 Hallazgos P2 (22)

| ID   | Qué                                                                                                          |
| ---- | ------------------------------------------------------------------------------------------------------------ |
| B-04 | El cursor keyset de `/v1/orders` trunca `created_at` a milisegundos y salta filas para siempre               |
| B-05 | El relay marca `done` un evento cuyo job de BullMQ ya está en `failed`: trabajo perdido sin DLQ              |
| B-06 | Aceptar una re-invitación de un miembro dado de baja choca con el unique y devuelve 409 para siempre         |
| B-07 | La autorización por API key no consulta el rol actual del dueño: un owner degradado conserva credenciales    |
| B-08 | Un handler que ignora el abort retiene su slot de BullMQ y su lease de dedupe para siempre                   |
| B-09 | Las URLs no emparejadas se convierten en etiquetas de métrica: memoria y `/metrics` sin cota                 |
| B-10 | La readiness del API devuelve 503 si el lag del outbox supera 30 s: una caída del worker drena el API        |
| B-11 | Un fallo del email de invitación se traga, y no hay endpoint de reenvío                                      |
| B-12 | Cada request autenticada por API key hace un `UPDATE` sobre la fila de la key                                |
| B-13 | `indexes/0007` suelta y recrea tres FK de tenant en cada apply y degrada un fallo de validación a warning    |
| B-14 | Los `events` de un webhook son strings libres, nunca validados contra el registro de eventos                 |
| B-15 | Los ADR afirman que el job de expiración está vivo: contradicho por B-01                                     |
| B-16 | Ningún test ejercita la tupla (rol, handle, sentencia) de producción para el mantenimiento                   |
| F-03 | `/api/files/upload` bufferiza un body multipart sin cota antes de comprobar `maxUploadBytes`                 |
| F-04 | Diez `.catch(() => [])` convierten una caída del API en una cuenta vacía en las siete páginas                |
| F-05 | Las llamadas al API desde Server Components no tienen timeout: un API colgado cuelga el render               |
| F-06 | La UI de órdenes no puede pasar de la página 25 y el panel muestra el tope como total                        |
| F-07 | Tras un timeout, el nonce de idempotencia se regenera y el reintento crea una orden duplicada                |
| F-08 | `pnpm test:integration` falla para `@platform/web` porque su config no existe, aunque el README lo documenta |
| F-09 | "El plan se movió a `docs/internal/`" es falso: el plan sigue en la raíz y se enlaza como autoritativo       |
| F-10 | No hay boundary de carga raíz y el shell espera tres llamadas secuenciales antes de pintar                   |
| F-11 | `scripts/check-openapi.test.mjs` no se ejecuta nunca, aunque la doc lo presenta como el gate                 |

### 4.4 Hallazgos P3 (48)

24 en el sondeo backend (B-17…B-40) y 24 en el de web/infra/docs (F-12…F-35), más lo aportado por
el lead en `lead-findings.md`. Se implementan los que son seguros y baratos; el resto queda
documentado como trabajo futuro con su razón. Los grupos con más valor:

- **Contratos y permisos**: scopes de API key sin enum en el contrato y con 500 en vez de 400
  (L-01), gestión de API keys colgando del permiso `webhooks:manage` (L-02), flags y DLQ colgando de
  `audit:read` (L-03/B-32), ninguna prueba de que cada ruta declare un permiso (L-04).
- **Cursor y paginación**: `nextCursor` en una última página exactamente llena (B-21), entregas de
  webhook sin cursor con tope duro de 100 (B-25), `/v1/members` sin paginar (L-06).
- **Observabilidad y salud**: token de métricas comparado sin tiempo constante (B-28), scheduler
  "sano" solo porque encoló (B-38), gauges que se congelan, `x-request-id` sin sanear (B-22).
- **Deuda de esquema**: cuatro tablas de dominio ausentes del espejo Drizzle (B-23), heurística de
  migraciones destructivas que falla en diez ficheros inocuos y no detecta los reales (B-24).
- **Web/UX**: estado denegado inferido con regex sobre el mensaje (F-12), prosa en español fuera del
  catálogo (F-13), sin plurales (F-21), roles como slug (F-18), acciones destructivas sin confirmar
  (F-19), `formatMoney` trunca monedas de tres decimales (F-35).
- **Docs/OSS**: README anuncia un rol `member` que no existe (F-22), `SECURITY.md` describe un CI y
  un CSRF que ya no son (F-23), el checker de enlaces solo mira 3 de 11 ficheros de la raíz (F-24),
  cinco escenarios de fallo inalcanzables (F-25), `README.es.md` sin cabecera de traducción (F-26).

## 5. Estrategia de ejecución

### 5.1 Aislamiento: worktrees, no el árbol compartido

Dos subagentes como máximo a la vez. Cuando dos workstreams tocan ficheros distintos corren en
paralelo **en worktrees separados** (`.worktrees/<ws>`, ya ignorado por git), cada uno en su rama
local creada desde `main`. Así no hay dos procesos editando el mismo árbol y el merge es de ramas,
no de ficheros a medio escribir.

- Creación: `git worktree add .worktrees/<ws> -b <rama> main`.
- Dependencias: `.artifacts/toolchain/worktree-setup.sh` enlaza `node_modules`, pero pnpm sigue
  queriendo instalar; el camino fiable es `pnpm install --frozen-lockfile --store-dir=<store local>`
  (~40 s desde el store ya poblado, sin red).
- Verificación: `.artifacts/toolchain/verify.sh` con `MTP_ROOT` apuntando al worktree y una base de
  datos propia por workstream, para que dos suites no compartan esquema.
- Merge: el lead mergea en `main` con `--no-ff` y mensaje `merge: <ws>`, resolviendo conflictos a
  mano y re-ejecutando los gates después de cada merge.

Cuando dos workstreams tocan los mismos ficheros, van en **fases distintas**, nunca en paralelo.
Los puntos de contención conocidos son `apps/api/src/app.ts`, `apps/web/lib/i18n.ts`,
`docs/api/openapi.yaml` y los `(app)/*/page.tsx`; por eso cada uno pertenece a un solo workstream
por fase.

### 5.2 Reglas para todos los subagentes

1. Trabajar solo en su worktree y su rama. Nunca en `main`, nunca en `.worktrees/` ajeno.
2. No editar `CHANGELOG.md` ni `ROADMAP.md`: los consolida el lead al final para no generar conflictos.
3. Un commit por arreglo lógico, con el estilo del repo (`fix(api): …`, `feat(db): …`, `test(...)`,
   `docs: …`, `refactor(...)`, `chore(...)`), cuerpo en imperativo y referencia al ID del hallazgo
   (`Refs: B-04`).
4. Antes de commitear: `verify.sh typecheck lint` y el test del paquete tocado. Antes de terminar:
   `verify.sh` completo (incluye `openapi`, `docs`, `migrate`, `format`).
5. Si el cambio toca rutas o esquemas del API, actualizar `docs/api/openapi.yaml` y el hash que el
   script imprime (`echo <hash> > docs/api/.openapi.hash`).
6. Si un arreglo no se puede cerrar con seguridad, dejarlo documentado en el informe de la fase y no
   forzarlo: es mejor un P2 abierto y explicado que un gate rojo.
7. No añadir dependencias nuevas sin justificarlo; el repo tiene política de `minimumReleaseAge`.

### 5.3 Gates de salida por fase

| Gate                         | Cuándo                                                      |
| ---------------------------- | ----------------------------------------------------------- |
| `typecheck` + `lint`         | Antes de cada commit                                        |
| Test del paquete             | Antes de cada commit                                        |
| `test:unit` completo         | Al cerrar la fase                                           |
| `dbint`/`apiint`/`workerint` | Al cerrar cualquier fase que toque DB, API o worker         |
| `openapi:check`              | Al cerrar cualquier fase que toque rutas o esquemas del API |
| `docs` + `migrate`           | Al cerrar cualquier fase que toque docs o migraciones       |
| `format:check`               | Al cerrar cada fase                                         |
| Suite completa               | Sobre `main` tras cada merge y antes del push               |

## 6. Fases

### Fase 0 — Preparación (hecho)

- Herramientas reparadas: pnpm con store dentro del workspace, `TMPDIR` y `PNPM_HOME` locales.
- PostgreSQL 16 + Redis 7 desechables, migraciones aplicadas, bases por workstream.
- `verify.sh` y `worktree-setup.sh` en `.artifacts/toolchain/`.
- Baseline medido y registrado (§2).

### Fase 1 — Los dos P1 con mayor impacto (paralelo)

**WS-1 `fix/worker-maintenance`** — B-01, B-02, B-15, B-16.

Ficheros: `apps/worker/src/{main,consumer,tenant-db}.ts`, `apps/worker/src/jobs/{expireReservations,reconcilePayments,gcFiles}.ts`,
`apps/worker/src/relay/outboxRelay.ts` (solo la línea del `any(array)`), migración nueva
`packages/db/migrations/schema/0035_*.sql`, `docs/adr/**`, `docs/architecture/**`, test de
integración nuevo del worker.

Orden obligatorio: **B-02 antes que B-01** (si no, la expiración seguiría sin poder escribir aunque
el rol estuviera bien) y **B-16 junto con B-01** (sin test, el arreglo no está verificado).

Commits previstos: `fix(worker): bind id lists with sql.join` · `test(worker): cover maintenance on the production role` ·
`feat(db): add a tenant-sweep helper for global maintenance` · `fix(worker): run maintenance per tenant with the app role` ·
`test(worker): prove expiry releases stock` · `docs: correct the worker maintenance claims`.

**WS-2 `fix/web-security-posture`** — F-01, F-02, F-20, F-27, F-30 (parte).

Ficheros: `apps/web/lib/config.ts`, `apps/web/middleware.ts`, `apps/web/next.config.ts`,
`apps/web/lib/config.test.ts` (nuevo), `playwright.config.ts`, `playwright.prod.config.ts`,
`tests/e2e/prod-headers.spec.ts`, `.github/workflows/ci.yml`.

Commits previstos: `fix(web): derive the security profile with the fail-closed helper` ·
`fix(web): require the tenant proof secret in deployed profiles` · `test(web): cover the production posture` ·
`fix(e2e): run the production header suite in CI` · `fix(e2e): align the prod config with its spec` ·
`chore(web): drop the unused nonce request header`.

Cierre de fase: `verify.sh` completo en cada rama, dos merges a `main`, suite completa en `main`.

### Fase 2 — Base de datos y paginación (paralelo)

**WS-3 `fix/db-migrations`** — B-03, B-13, B-23, B-24, B-39.

Ficheros: `packages/db/migrations/schema/0031*` (guardar, no reescribir historia), migración nueva
`0036_*` de reparación, `packages/db/migrations/indexes/0007*`, `packages/db/src/{schema.ts,migrate.ts,fase13.migration.test.ts}`,
`scripts/analyze-migrations.mjs`, `scripts/analyze-migrations.test.mjs`.

Regla clave: los arreglos de esquema van en migraciones **nuevas**; las ya publicadas solo se tocan
para que una instalación limpia sea correcta y para que la actualización no explote. La reparación
de la FK va `NOT VALID` + `VALIDATE`, y reporta filas malas en vez de borrarlas.

Commits previstos: `fix(db): guard the reservation order FK so upgrades apply` ·
`fix(db): install the composite tenant FK on fresh installs` · `test(db): assert constraint names are unique across migrations` ·
`fix(db): only rebuild tenant FKs that are missing or invalid` · `fix(db): fail when a NOT VALID constraint cannot validate` ·
`feat(db): mirror the remaining domain tables` · `fix(scripts): stop flagging harmless migrations` · `test(scripts): cover the destructive heuristic`.

**WS-4 `fix/api-pagination`** — B-04, B-21, B-25, L-06.

Ficheros: `apps/api/src/{pagination,payment-store,webhook-store,persistent-identity-store,app}.ts`,
`apps/api/src/*.test.ts`, `docs/api/openapi.yaml`.

Commits previstos: `fix(api): carry full timestamp precision in cursors` · `test(api): cover rows sharing the cursor timestamp` ·
`fix(api): stop emitting a cursor on an exactly-full last page` · `feat(api): paginate webhook deliveries` ·
`feat(api): paginate members` · `docs(api): document the pagination parameters`.

### Fase 3 — Autorización del API y flujo de datos web (paralelo)

**WS-5 `fix/api-authz`** — B-07, B-14, B-18, B-32, B-33, L-01, L-02, L-03, L-04, L-07.

Ficheros: `apps/api/src/{app,api-key-store,persistent-identity-store,webhook-store}.ts`,
`packages/domain/src/index.ts`, `packages/contracts/src/index.ts`, `apps/api/src/route-permissions.test.ts` (nuevo),
`docs/api/openapi.yaml`, `docs/permissions-matrix.md`.

Es el workstream que más valor estructural deja: permisos propios para API keys, flags y DLQ; el
`requirePermission` de API keys intersectando scopes con el rol actual del dueño; enum de scopes en
un solo sitio; y una prueba que falla si una ruta de tenant no declara permiso.

Commits previstos: `feat(domain): add api_keys, flags and dlq permissions` · `fix(api): gate API key admin with its own permission` ·
`fix(api): gate flags and DLQ with dedicated permissions` · `fix(api): intersect API key scopes with the owner role` ·
`feat(contracts): publish the API key scope enum` · `fix(api): reject unknown scopes with 400` ·
`fix(api): validate webhook events against the registry` · `test(api): assert every tenant route declares a permission` ·
`docs: refresh the permissions matrix`.

**WS-6 `fix/web-dataflow`** — F-03, F-04, F-05, F-06, F-07, F-10, F-31.

Ficheros: `apps/web/lib/{api,api-transport,context,idempotency}.ts`, `apps/web/app/(app)/*/page.tsx`,
`apps/web/app/(app)/actions.ts`, `apps/web/app/api/**`, `apps/web/app/loading.tsx` (nuevo).

Regla: F-05 (timeout) va antes que F-04 (tratamiento de errores); F-04 reescribe el patrón de fetch de
todas las páginas, así que F-06 y F-07 van después.

Commits previstos: `feat(web): add a timeout to server-side API calls` · `fix(web): stop rendering API failures as empty data` ·
`feat(web): add a root loading boundary` · `fix(web): keep the idempotency intent across retries` ·
`feat(web): paginate the orders list` · `fix(web): cap the upload body before buffering` ·
`fix(web): cap the BFF response body`.

### Fase 4 — Robustez del worker y cadena de herramientas (paralelo)

**WS-7 `fix/worker-outbox`** — B-05, B-08, B-12, B-17, B-22, B-28, B-29, B-38, B-40.

Ficheros: `apps/worker/src/{queues,processor,dedup,scheduler,readiness,main}.ts`,
`apps/worker/src/relay/outboxRelay.ts`, `apps/api/src/{api-key-store,dlq-store}.ts`.

Commits previstos: `fix(worker): treat a failed job as not published` · `fix(worker): release the dedupe lease when the handler ignores abort` ·
`feat(worker): expose stuck outbox events` · `fix(worker): report scheduler health from the last success` ·
`fix(worker): bound the redrive batch` · `fix(api): stop touching the key on every request` ·
`fix(api): dedupe key prefixes globally` · `fix(api): sanitise the inbound request id` ·
`fix(worker): compare the metrics token in constant time`.

**WS-8 `chore/ci-scripts`** — F-11, F-24, F-28, F-29, F-08.

Ficheros: `package.json`, `.github/workflows/*.yml`, `scripts/check-docs-links.mjs`,
`scripts/rolling-deploy-check.mjs`, `turbo.json`, `apps/web/package.json`.

Commits previstos: `fix(ci): run every script test` · `feat(ci): run the documentation link checker` ·
`fix(scripts): scan every root markdown file` · `fix(scripts): make the rolling deploy check conclusive` ·
`fix(turbo): track the web build environment` · `fix(web): give the web workspace a real integration target`.

### Fase 5 — Observabilidad y documentación/OSS (paralelo)

**WS-9 `fix/observability-health`** — B-09, B-10, B-20, B-36.

Ficheros: `packages/observability/src/metrics.ts`, `apps/api/src/{health,app}.ts`, `docs/api/openapi.yaml`.

Commits previstos: `fix(api): collapse unmatched routes to one metric label` · `fix(api): stop readiness from tracking outbox lag` ·
`feat(api): rate limit the remaining mutating routes` · `docs(api): align the 429 coverage`.

**WS-10 `docs/second-pass`** — F-09, F-22, F-23, F-25, F-26, L-05, más la consolidación de la
auditoría en `docs/audit/2026-12-01-second-pass.md`.

Ficheros: `README.md`, `README.es.md`, `SECURITY.md`, `docs/**`, `CITATION.cff`, borrado de
`IMPLEMENTATION_PLAN_2026-11-28.md`.

Commits previstos: `docs: retire the superseded root plan` · `docs: correct the role list in both READMEs` ·
`docs: refresh the security posture` · `docs: index the failure scenarios` · `docs: add the translation header` ·
`docs(audit): publish the second pass`.

### Fase 6 — Extracción en `app.ts` y pulido de UI (paralelo)

**WS-11 `refactor/api-extraction`** — pasos (a)-(c) de la sección "Files most in need of refactoring":
helpers HTTP, esquemas zod y serializadores, contexto y guardas de petición. **No** se hace la
división completa por dominios en esta ronda: es donde más fácil se rompe el contrato y no hace
falta para el objetivo. También B-27, B-30, B-31, B-37.

Commits previstos: `refactor(api): extract the http helpers` · `refactor(api): extract the request schemas and views` ·
`refactor(api): extract the tenant context and guards` · `fix(api): make the store composition explicit` ·
`refactor(contracts): keep one webhook url policy`.

**WS-12 `fix/web-ux-copy`** — F-12, F-13, F-14, F-15, F-18, F-19, F-21, F-32, F-33, F-34, F-35.

Ficheros: `apps/web/lib/i18n.ts`, `apps/web/lib/{format,context,api}.ts`, `apps/web/app/(app)/*.tsx`,
`apps/web/components/**`.

### Fase 7 — Consolidación y entrega (secuencial, lead)

1. Merge final de todas las ramas a `main`, un merge por workstream.
2. Suite completa: `verify.sh all` + `dbint`/`apiint`/`workerint` + `pnpm --filter @platform/web test`.
3. `pnpm format` si hace falta, y `verify.sh format` de nuevo.
4. `CHANGELOG.md` y `ROADMAP.md` actualizados en un solo commit por documento.
5. Revisión del diff completo (`git diff origin/main...main --stat`) y del historial.
6. `git push origin main`.

## 7. Plan de commits

Objetivo: **un commit por cambio lógico**, entre 55 y 70 en total. La distribución por workstream
está en §6; las reglas de formato, en §5.2. Los merges van como `merge: <ws>` con `--no-ff`, igual
que el historial existente.

Previsión por fase: F1 ≈ 12, F2 ≈ 14, F3 ≈ 16, F4 ≈ 15, F5 ≈ 8, F6 ≈ 12, F7 ≈ 4.

## 8. Criterios de salida

- Todos los P1 cerrados con prueba que falla antes y pasa después.
- Todos los P2 cerrados o explícitamente diferidos con razón escrita.
- P3: implementados los seguros y baratos; el resto listado en el informe de la segunda pasada.
- Suite completa verde en `main`, incluida la parte que necesita PostgreSQL y Redis reales.
- `openapi:check` y el hash actualizados; `migrate:check` en 0 warnings; `docs` sin enlaces rotos.
- Un commit por cambio, mensajes en el estilo del repo, e historial legible por workstream.
- `main` pusheado a `origin`.

## 9. Riesgos y rollback

| Riesgo                                                 | Mitigación                                                                                                                                       |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Una migración nueva rompe una actualización            | Todo cambio de esquema va en migración nueva; las publicadas solo se corrigen para instalación limpia; ensayo sobre base migrada antes y después |
| El arreglo de B-01 concede demasiado al rol del worker | Se elige el camino estrecho (barrido por tenant con `platform_app`), no el de políticas globales                                                 |
| El cambio de cursor rompe clientes                     | El cursor es opaco y se acepta el formato numérico anterior; test de compatibilidad                                                              |
| El arreglo de F-01 rompe el desarrollo local           | `NODE_ENV=development` explícito en `scripts/dev.mjs`, `.env.example` y el `webEnv` de E2E                                                       |
| Cambios de comportamiento en autorización (B-07)       | Se documenta en `CHANGELOG.md` como cambio de comportamiento; hay test negativo por rol                                                          |
| Conflictos de merge entre workstreams                  | Worktrees separados, ficheros disjuntos por fase, y el lead resuelve y re-verifica tras cada merge                                               |
| La extracción de `app.ts` rompe el contrato            | Solo pasos mecánicos (a)-(c); `openapi:check` y los 182 tests del API son la red                                                                 |

## 10. Fuera de alcance de esta ronda

- División completa de `app.ts` por dominios (fase 6 hace los pasos seguros).
- Traducción completa de `docs/api/openapi.yaml` al inglés (se hace la cabecera y las operaciones
  nuevas; el corpus entero es un trabajo de traducción aparte).
- E2E de navegador en esta máquina y despliegue real; quedan en CI.
- KMS/egress proxy/Kubernetes, backups y PITR: siguen como trabajo futuro ya documentado.
