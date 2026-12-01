# Auditoría — segunda pasada (2026-12-01)

> Sesión de auditoría profunda y ejecución. Complementa y corrige
> [`2026-11-28-deep-audit.md`](./2026-11-28-deep-audit.md), que sigue siendo el registro de la
> ronda anterior. El plan con fases y estrategia vive en
> [`IMPLEMENTATION_PLAN_2026-12-01.md`](../../IMPLEMENTATION_PLAN_2026-12-01.md); las decisiones
> diferidas y el detalle de cada arreglo, en
> [`docs/internal/second-pass-notes.md`](../internal/second-pass-notes.md).

## Qué se hizo

Dos sondeos con alcance disjunto más una revisión del lead sobre `main` (`415b77e`), con
PostgreSQL 16 y Redis 7 reales en lugar de solo lectura de código:

| Sondeo                    | Hallazgos | Desglose                  |
| ------------------------- | --------- | ------------------------- |
| Backend (api, worker, db) | 40        | P1 ×3, P2 ×13, P3 ×24     |
| Web, infra, CI y docs     | 35        | P1 ×2, P2 ×9, P3 ×24      |
| Revisión del lead         | 7         | P2 ×4, P3 ×3              |
| **Total**                 | **82**    | **P1 ×5, P2 ×26, P3 ×51** |

Los informes completos, con evidencia `path:line` y pruebas ejecutables, quedaron en `.artifacts/`
(gitignorado, no se versiona). Cada P1 se reprodujo además de forma independiente antes de
convertirlo en plan, y dos hipótesis propias del lead se refutaron en el proceso.

## Qué se corrigió

Ocho ramas, ocho merges, 72 commits sobre `main` (128 ficheros, +6 979/−891).

| Fase | Workstream           | Hallazgos cerrados                                         |
| ---- | -------------------- | ---------------------------------------------------------- |
| 1    | Worker maintenance   | B-01, B-02, B-15, B-16                                     |
| 1    | Web security posture | F-01, F-02, F-20, F-27, F-30 (parte)                       |
| 2    | DB migrations        | B-03, B-13, B-23, B-24 (B-39 diferido con plan)            |
| 2    | API pagination       | B-04, B-21, B-25, L-06                                     |
| 3    | API authorization    | B-07, B-14, B-18, B-32, B-33, L-01, L-02, L-03, L-04, L-07 |
| 3    | Web data flow        | F-03, F-04, F-05, F-06, F-07, F-10, F-31                   |
| 4    | Worker outbox        | B-05, B-08, B-12, B-17, B-22, B-28, B-29, B-38, B-40       |
| 4    | CI and scripts       | F-08, F-11, F-24, F-25, F-28, F-29                         |

Los cinco P1 verificados están cerrados:

1. **B-01** — las tareas de mantenimiento corrían con `platform_worker`, que no tiene permisos sobre
   las tablas de tenant (`42501`): stock retenido para siempre y pagos sin reconciliar. Ahora
   descubren tenants con un helper `SECURITY DEFINER` de solo lectura y ejecutan cada tenant como
   `platform_app` dentro de una transacción con RLS.
2. **B-02** — tres sentencias usaban `any(${array})`, que PostgreSQL rechaza con `42846`. Ahora
   enlazan una lista `IN`, con un test que impide reintroducir el patrón.
3. **B-03** — `schema/0031` chocaba con `indexes/0007` y las instalaciones nuevas acababan con una
   FK de una sola columna que permitía referenciar órdenes de otro tenant. Un shim de orden más una
   migración de reparación convergen todos los estados de actualización, y un test de catálogo
   rechaza FKs de tenant no compuestas. El historial de migraciones aplicadas no se reescribió.
4. **F-01** — el tier web derivaba su postura de `NODE_ENV === 'production'` y fallaba abierto. Ahora
   usa la misma regla que la API y el worker, y un perfil desplegado sin `INTERNAL_TENANT_SECRET` se
   niega a firmar el tenant proof.
5. **F-02** — el único test de CSP/HSTS de producción estaba excluido de todos los runs de CI. Ahora
   es el job `prod-headers`.

## Qué queda abierto

Cinco P2 y el resto de P3. Ninguno bloquea el estado actual, pero todos están verificados.

| ID                                               | Sev | Qué                                                                                                                                                                                                               | Por qué sigue abierto                                                  |
| ------------------------------------------------ | --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| B-06                                             | P2  | Aceptar una re-invitación de un miembro dado de baja choca con el unique → 409 eterno                                                                                                                             | Reproducido; el arreglo es un upsert y quedó sin empezar               |
| B-09                                             | P2  | Las URLs no emparejadas se vuelven etiquetas de métrica (memoria y `/metrics` sin cota)                                                                                                                           | Sin asignar                                                            |
| B-10                                             | P2  | La readiness del API devuelve 503 con lag de outbox > 30 s, así que una caída del worker drena el API                                                                                                             | Sin asignar                                                            |
| B-11                                             | P2  | Un fallo del email de invitación se traga y no hay endpoint de reenvío                                                                                                                                            | Sin asignar                                                            |
| F-09                                             | P2  | El plan de 2026-11-28 sigue en la raíz y `README.md:158` lo enlaza como autoritativo aunque la auditoría dice que se movió                                                                                        | Sin asignar                                                            |
| B-39                                             | P3  | `processed_jobs` usa una clave global mientras el código filtra por tenant                                                                                                                                        | Plan escrito en `second-pass-notes.md`; necesita ventana de despliegue |
| B-27, B-30, B-31, B-37                           | P3  | Composición de stores, mapa global de `providerRef`, `delta = 0` en movimientos de consumo, política SSRF duplicada                                                                                               | Sin asignar                                                            |
| B-34, B-35, B-36                                 | P3  | Persistencia del state OIDC por `NODE_ENV`, lookup de tenant antes de verificar HMAC, cobertura 429 del contrato                                                                                                  | Sin asignar                                                            |
| F-12 … F-19, F-21, F-22, F-23, F-26, F-32 … F-35 | P3  | Pulido de web y documentación: estado denegado por regex, prosa fuera del catálogo, plurales, roles como slug, README con un rol inexistente, `SECURITY.md` desactualizado, cabecera de traducción, `formatMoney` | Sin asignar                                                            |
| L-05                                             | P3  | `docs/api/openapi.yaml` está en español mientras el corpus público es inglés                                                                                                                                      | Necesita una decisión de política, no solo traducción                  |

También queda pendiente la extracción de `apps/api/src/app.ts` (4 100 líneas): el plan describe los
tres pasos mecánicos y seguros, pero no se empezó porque el riesgo de contrato es alto y no hace
falta para ninguno de los arreglos de esta ronda.

## Estado verificado al cerrar

`main` (`18abf13` + este cierre), con PostgreSQL 16 y Redis 7 reales:

| Gate                 | Resultado                                      |
| -------------------- | ---------------------------------------------- |
| `typecheck` / `lint` | 11/11 paquetes                                 |
| `test:unit`          | 439 pasan, 0 fallan, 91 omitidas por servicios |
| `@platform/web test` | 119 pasan                                      |
| `test:scripts`       | 36 pasan                                       |
| `openapi:check`      | 69 operaciones, spec y rutas coinciden         |
| `check-docs-links`   | 87 markdown, 0 enlaces rotos                   |
| `migrate:check`      | 0 warnings                                     |
| `format:check`       | limpio                                         |
| DB integration       | 25/25                                          |
| API integration      | 28 pasan, 1 omitida                            |
| Worker integration   | 13/13                                          |

No se ejecutaron E2E de navegador (sin binarios de Playwright en la máquina), Docker build ni
despliegue real; siguen cubiertos solo por CI. La evidencia de los sondeos vive en `.artifacts/` y
se reproduce por sesión, no se versiona.

## Lección estructural

Los tres P1 de backend sobrevivieron a 499 tests verdes porque ningún test ejercía la tupla real
(rol de PostgreSQL, handle de conexión, forma de la sentencia). El test de integración que se añadió
en `apps/worker/src/maintenance.integration.test.ts` es deliberadamente de ese tipo: falla si el
worker vuelve a usar el rol equivocado o si una sentencia no compila. Extender ese criterio — probar
la configuración de producción, no una cómoda — es el trabajo con más retorno que queda.
