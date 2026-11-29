# Plataforma SaaS multi-tenant

Una arquitectura de referencia de código abierto para productos SaaS multi-tenant. Implementa la capa de plataforma que casi todos los SaaS reconstruyen: identidad y sesiones con tenant, organizaciones y membresías, control de acceso por roles, seguridad a nivel de fila (RLS) en PostgreSQL, auditoría, outbox transaccional con workers, archivos en S3 y webhooks firmados. Branches, orders, inventory y payments se incluyen como módulos de referencia que muestran cómo se conecta un dominio a ese núcleo.

El código es TypeScript en todo el stack y se ejecuta en local con Docker Compose y pnpm. Es una referencia funcional, no un producto alojado ni una certificación de producción. La sección [estado](#estado) enumera lo que está probado y lo que no.

## Qué es

- Un núcleo de plataforma reutilizable para aislamiento por tenant, identidad, autorización, auditoría, trabajo en segundo plano, archivos y webhooks.
- Un conjunto de módulos de dominio de referencia que muestran los límites del núcleo sin pretender ser una aplicación de negocio completa.
- Un código base que prioriza la evidencia: migraciones, tests unitarios y de integración, un gate de conformidad OpenAPI, controles de seguridad y CI para calidad, integración, Docker y E2E de navegador.

## Qué no es

- No es un producto SaaS terminado. No incluye facturación, gestión de planes, consola de soporte ni alta de clientes.
- No es una suite de operaciones para un sector concreto. Branches, orders, inventory y payments son ejemplos de módulos de dominio, no la identidad del producto.
- No está certificado para producción. No hay informe SOC 2 ni ISO 27001, compromiso de disponibilidad ni servicio gestionado.
- No es una distribución de Kubernetes o Terraform. Hay Compose local e imágenes de contenedor; no hay manifiestos de clúster.
- No es un runtime de no-code o de plugins. Extenderlo implica código y adaptadores reemplazables.

## Módulos

### Núcleo

| Módulo               | Qué aporta                                                                                                                       |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Identidad y sesiones | Login OIDC con state, nonce y PKCE; state de un solo uso; cookies de sesión; `dev-login` solo para tests                         |
| Tenants y membresías | Organizaciones, membresías, invitaciones con aceptación web, ajustes por tenant, subdominios por tenant y cambio de organización |
| RBAC                 | Comprobación de permisos en la API, matriz de roles y permisos, y roles owner/admin/member/auditor                               |
| RLS en PostgreSQL    | Transacciones con `app.tenant_id`, `FORCE ROW LEVEL SECURITY` y roles de base de datos separados                                 |
| Auditoría            | Log de auditoría append-only por tenant y log de plataforma para eventos sin tenant                                              |
| Outbox y workers     | Outbox transaccional, relay con `SKIP LOCKED`, workers BullMQ, dedupe, leases y cola de mensajes muertos                         |
| Archivos             | Upload y download presignados en S3, paso de finalize, comprobaciones de tenant y recolección de basura                          |
| Webhooks             | Firmas HMAC, dedupe de entrada, entregas, replay y guarda SSRF para egreso                                                       |

La infraestructura de apoyo incluye caché y rate limit con Redis, circuit breakers, trazas OpenTelemetry, métricas Prometheus y dashboards Grafana.

### Módulos de dominio de referencia

| Módulo    | Qué aporta                                                                                                                        |
| --------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Branches  | Ubicaciones con alcance de organización y comprobaciones de membresía                                                             |
| Orders    | Creación y consulta de órdenes con idempotencia y conexión con la saga de pago. Aún no hay líneas de orden ni precios capturados. |
| Inventory | Reservas temporales con decremento atómico y expiración, incluido un test de concurrencia con stock 1                             |
| Payments  | Máquina de estados de pago, proveedor fake, adaptador Stripe (solo con tests unitarios), HMAC de webhook y reconciliador          |

Estos módulos son ejemplos opcionales de integración. Un fork puede eliminarlos o usarlos como plantilla para su propio dominio.

## Resumen de arquitectura

Una app Next.js sirve la UI y el BFF del servidor. Una API Fastify sirve `/v1`. Un proceso worker ejecuta los jobs BullMQ y el relay del outbox. PostgreSQL es la fuente de verdad. Redis aporta caché, rate limit, colas y dedupe. S3 almacena archivos mediante URLs presignadas. Un proveedor OIDC externo gestiona el inicio de sesión.

```text
navegador
  -> web (Next.js, host del tenant, BFF)
  -> api (Fastify, /v1)
       -> PostgreSQL (RLS, migraciones, outbox, auditoría)
       -> Redis (caché, rate limit, BullMQ)
       -> S3 (archivos presignados)
       -> proveedor OIDC
  worker (BullMQ + relay del outbox)
       -> PostgreSQL, Redis, S3, proveedor de pago, endpoints de webhook
```

El aislamiento por tenant tiene tres capas:

1. El contexto autenticado es la única fuente válida de `tenant_id`.
2. Los repositories con alcance de tenant reciben un contexto explícito; no hay búsquedas globales por ID.
3. PostgreSQL aplica `FORCE ROW LEVEL SECURITY` dentro de transacciones que fijan `app.tenant_id`.

Los roles de base de datos están separados: `platform_app` para peticiones de tenant, `platform_auth` para credenciales y sesiones, y `platform_worker` para el relay global. El worker usa políticas globales explícitas y `NOINHERIT` en lugar de `BYPASSRLS`, y nunca sirve peticiones de tenant. Ver [aislamiento por tenant](docs/architecture/tenant-isolation.md), [contexto del sistema](docs/architecture/system-context.md) y los [ADRs](docs/adr/).

## Requisitos

- Node.js `24.x`
- pnpm `11.x`
- Docker Engine o Docker Desktop con Compose v2
- Un proveedor OIDC si quieres una sesión de navegador autenticada

## Inicio rápido

```bash
pnpm install
cp .env.example .env
docker compose up -d
pnpm --filter @platform/db migrate
pnpm --filter @platform/db seed   # opcional, idempotente, crea datos de demo
pnpm dev
```

En PowerShell, sustituye `cp` por `Copy-Item .env.example .env`.

Compose arranca PostgreSQL, Redis, S3Mock, el collector de OpenTelemetry, Prometheus, Grafana y Alertmanager. No arranca la API, la web ni el worker; `pnpm dev` ejecuta esos procesos desde el workspace con `tsx watch`.

Los entornos desplegados deben partir de [`.env.production.example`](.env.production.example), no del `.env.example` local. La [referencia de configuración](docs/CONFIGURATION.md) enumera todas las variables y las comprobaciones fail-closed de producción.

Endpoints locales:

- Web: <http://localhost:3000>, tenant de demo: <http://acme.app.localhost:3000>
- API: <http://localhost:4000>
- Liveness de la API: <http://localhost:4000/health/live>
- Readiness del worker: <http://localhost:4010/health/ready>
- Grafana: <http://localhost:3001>
- Prometheus: <http://localhost:9090>
- S3Mock: <http://localhost:9000>

El seed crea las organizaciones de demo `acme` y `contoso`, dos usuarios de demo, branches y productos. El login del navegador usa OIDC y el stack local de Compose no incluye un proveedor de identidad: configura `OIDC_ISSUER_URL`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` y `OIDC_REDIRECT_URI` con un proveedor que controles antes de iniciar sesión. La ruta `dev-login` es para tests y para el store de identidad en memoria; no está validada contra la base de datos persistente del seed. Ver [identidad y contexto de tenant](docs/architecture/identity-and-tenant-context.md).

`pnpm dev` carga `.env` mediante `scripts/dev.mjs`. Ejecutar un script de app directamente, por ejemplo `pnpm --filter @platform/api dev`, no carga `.env`; exporta las variables o usa `node --env-file=.env`.

Compose local usa Adobe S3Mock como doble de pruebas compatible con S3 porque las imágenes públicas de MinIO ya exigen autenticación de registro. Producción debe apuntar `S3_ENDPOINT` a S3 o MinIO reales.

## Verificación

```bash
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test:unit
pnpm openapi:check
node scripts/check-docs-links.mjs
```

`pnpm test:integration` espera PostgreSQL, Redis y almacenamiento compatible con S3. CI lo ejecuta con contenedores de servicio. La suite E2E de navegador se ejecuta con `pnpm test:e2e`; CI la ejecuta para pull requests de este repositorio y para pushes a `main`. Los pull requests desde forks omiten E2E porque no reciben contexto del repositorio, y el gate de CI registra la omisión en lugar de tratarla como un pase.

La lista completa de gates vive en [`.github/workflows/ci.yml`](.github/workflows/ci.yml).

## Estructura del repositorio

```text
apps/web         UI Next.js, middleware de tenant y BFF del servidor
apps/api         API Fastify, auth, contexto de tenant y rutas de dominio
apps/worker      Relay del outbox, jobs BullMQ y reconciliadores
packages/auth    Contratos de identidad y autorización
packages/config  Configuración de entorno validada
packages/contracts Esquemas HTTP y envelopes de error
packages/db      Acceso a datos con alcance de tenant, migraciones y seed
packages/domain  Reglas de dominio, roles y máquinas de estado
packages/observability Correlation IDs, logging, trazas y métricas
packages/testing Utilidades compartidas para tests
docs/            Arquitectura, ADRs, contrato de API, runbooks y auditorías
infra/           Configuración local de observabilidad
scripts/         Runner de desarrollo, check de OpenAPI y check de enlaces
```

## Estado

Es una arquitectura de referencia en desarrollo activo, no una versión de producción soportada. Habrá cambios incompatibles hasta que exista un release etiquetado.

- Los flujos del núcleo están implementados y cubiertos por tests unitarios y de integración: aislamiento por tenant, RBAC, invitaciones, auditoría, outbox, archivos, webhooks y observabilidad.
- El shell web, el login, la aceptación de invitaciones, la página 404 de tenant y todas las páginas autenticadas (panel, sucursales, pedidos, inventario, archivos y miembros) se renderizan desde un catálogo de mensajes inglés/español (`DEFAULT_LOCALE`, `SUPPORTED_LOCALES`). Los emails de invitación enlazan al subdominio de la organización y `/invitations/<token>` completa la aceptación tras el login.
- Los ajustes por tenant guardan idioma, zona horaria y branding por organización y se editan en `/settings`. El shell todavía no aplica el tema ni el locale guardados; esa precedencia está en el roadmap.
- Los módulos de dominio de referencia son parciales. Orders no captura líneas ni precios; el checkout puede vincular una reserva de inventario activa (`reservationId`) y el worker la consume al pagar, pero la liberación automática ante un pago fallido depende de la expiración (15 minutos) o del endpoint explícito de release. El adaptador Stripe tiene tests unitarios, pero no se ha probado contra la API real de Stripe.
- Los gaps de producción son explícitos: no hay integración con KMS o Vault, ni proxy de egreso, ni manifiestos de Kubernetes o Terraform, ni backup automático o point-in-time recovery, ni CDN o antivirus para archivos.
- El endpoint `/metrics` de la API comprueba `METRICS_TOKEN`. Si el token está configurado, una petición sin un Bearer válido recibe `403`; un proceso production-like sin token responde `503`. La autenticación por token no sustituye la restricción de red: mantén el endpoint en una red privada o detrás de un proxy con allowlist.
- La evidencia de CI cubre calidad, unit, integración, seguridad, Docker y E2E del mismo repositorio. No cubre un proveedor de pago real, un tenant OIDC real ni un clúster de producción.

El alcance y la lista de tareas autoritativos del trabajo de generalización actual están en [IMPLEMENTATION_PLAN_2026-11-28.md](IMPLEMENTATION_PLAN_2026-11-28.md). La auditoría histórica de hardening está en [docs/audit/2026-11-13-hardening.md](docs/audit/2026-11-13-hardening.md). La auditoría profunda consolidada es [docs/audit/2026-11-28-deep-audit.md](docs/audit/2026-11-28-deep-audit.md).

## Documentación

- [Índice de documentación](docs/README.md), por ahora mayoritariamente en español mientras se añaden guías en inglés.
- [Referencia de configuración](docs/CONFIGURATION.md) y [plantilla de entorno de producción](.env.production.example)
- [Extensión de la plataforma](docs/EXTENDING.md)
- [Traducciones y política de idioma](docs/TRANSLATIONS.md)
- [Metadatos de citación](CITATION.cff)
- [Recorrido de producto y política de claims](docs/tour.md)
- [Contexto del sistema](docs/architecture/system-context.md)
- [Aislamiento por tenant](docs/architecture/tenant-isolation.md)
- [Identidad y contexto de tenant](docs/architecture/identity-and-tenant-context.md)
- [Matriz de permisos](docs/permissions-matrix.md)
- [Contrato de API](docs/api/README.md)
- [Runbooks](docs/runbooks/)
- [Roadmap](ROADMAP.md) y [changelog](CHANGELOG.md)

## Contribuir

Lee [CONTRIBUTING.md](CONTRIBUTING.md) antes de abrir un pull request. Al participar aceptas el [Código de Conducta](CODE_OF_CONDUCT.md). Las decisiones se describen en [GOVERNANCE.md](GOVERNANCE.md) y los maintainers actuales están en [MAINTAINERS.md](MAINTAINERS.md).

## Seguridad y soporte

Reporta vulnerabilidades de forma privada como se describe en [SECURITY.md](SECURITY.md). No abras un issue público para un informe de seguridad. Las preguntas de uso y las vías de soporte están en [SUPPORT.md](SUPPORT.md).

## Licencia

MIT. Ver [LICENSE](LICENSE). Copyright (c) 2026 Francisco Cordero.
