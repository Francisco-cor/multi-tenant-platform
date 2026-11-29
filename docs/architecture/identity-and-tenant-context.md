# Identidad, sesión y contexto tenant

- Estado: implementado y verificado el 2026-11-29
- Alcance: `apps/api`, `apps/web`, `packages/auth`, `packages/db`
- Autoridad: el host resuelve el tenant; la sesión y la membresía resuelven la autorización

## 1. Secuencia de una request tenant-scoped

1. La API obtiene el token de la cookie `platform_session` o de `Authorization: Bearer`.
2. La sesión se busca por hash de token y se valida que no haya expirado; el usuario debe estar `active`.
3. El host se toma de `Host`. La API no consulta `x-forwarded-host`; el BFF web solo lo hace con `TRUST_PROXY=1`.
4. Se acepta exactamente un subdominio bajo `TENANT_BASE_DOMAIN`.
5. Se busca la organización por slug y se exige estado `active`.
6. Se exige una membresía activa del usuario en esa organización. Sin ella, la respuesta es `403`.
7. Si el usuario tiene más de una membresía, la sesión debe haber seleccionado una organización explícitamente; si no, `409 ORGANIZATION_SELECTION_REQUIRED`.
8. Las policies RBAC se aplican en la API antes de cada acción. La UI puede ocultar acciones, pero no es autoridad.
9. La transacción de base de datos fija `app.tenant_id` y `app.user_id`; RLS vuelve a filtrar.

`x-api-key` es un camino M2M separado: resuelve el tenant por host, verifica `prefix + hash` y aplica scopes. No crea una sesión humana.

## 2. Cookies y topología de sesión

| Cookie             | Dónde vive    | Atributos                                                         | Propósito                                                     |
| ------------------ | ------------- | ----------------------------------------------------------------- | ------------------------------------------------------------- |
| `platform_session` | API y BFF web | `HttpOnly`, `SameSite=Lax`, `Path=/`, 8 h, `Secure` en producción | Token de sesión de la API; el BFF lo guarda para el navegador |
| `oidc_state`       | API           | `HttpOnly`, `SameSite=Lax`, `Path=/v1/auth`, 10 min               | State/nonce del login OIDC directo                            |
| `oidc_state`       | BFF web       | `HttpOnly`, `SameSite=Lax`, 10 min                                | State del callback OIDC que termina en el BFF                 |

- La cookie del BFF es **host-only** por defecto (`SESSION_COOKIE_DOMAIN` vacío). No hay SSO entre subdominios de tenant; cada tenant tiene su propia sesión de navegador.
- El token de la API nunca se expone a JavaScript del cliente ni en HTML. Las rutas `/api/v1/*` del BFF leen la cookie server-side y reenvían `Authorization: Bearer`.
- El callback OIDC del web (`/api/auth/callback`) canjea `code + state` contra la API y aplica la cookie de sesión en el origen del tenant. La API directa usa `/v1/auth/callback`.
- `POST /v1/auth/refresh` extiende la sesión deslizante; existe un límite absoluto (`absolute_expires_at`) además de la expiración deslizante.

## 3. Rutas de identidad

| Ruta                                         | Control                                                                      |
| -------------------------------------------- | ---------------------------------------------------------------------------- |
| `GET /v1/auth/login`                         | Inicia OIDC con `state`, `nonce` y cookie de state                           |
| `GET /v1/auth/callback`                      | State de un solo uso, canje de code, validación de ID token y sesión         |
| `POST /v1/auth/dev-login`                    | Solo fuera de producción; usuario demo                                       |
| `GET /v1/auth/me`                            | Sesión activa; devuelve identidad y organizaciones disponibles               |
| `POST /v1/auth/logout`                       | Revoca la sesión actual                                                      |
| `POST /v1/auth/refresh`                      | Extiende la sesión si sigue vigente                                          |
| `POST /v1/auth/switch-organization`          | Membresía activa y selección explícita                                       |
| `POST /v1/organizations`                     | Sesión; crea organización y owner; audita                                    |
| `GET /v1/context`                            | Host, organización activa, membresía y permisos efectivos                    |
| `GET /v1/members`                            | `members:read`                                                               |
| `POST /v1/members/invitations`               | `members:invite`; token hasheado, TTL y uso único                            |
| `POST /v1/members/invitations/:token/accept` | Sesión, host objetivo, email coincidente y tenant validado antes del consumo |
| `PATCH /v1/members/:membershipId`            | `members:update_role`; mantiene un owner                                     |
| `DELETE /v1/members/:membershipId`           | `members:remove`; mantiene un owner                                          |
| `GET /v1/audit`                              | `audit:read`; eventos tenant-scoped append-only                              |

### 3.1 Aceptación de invitaciones

1. Un miembro con `members:invite` crea la invitación; la API guarda solo el hash del token y envía por email un enlace en el subdominio de la organización (`https://<slug>.<base>/invitations/<token>`), construido a partir de `WEB_PUBLIC_URL`.
2. La página `/invitations/<token>` es pública: el middleware no exige cookie de sesión para esa ruta. Si no hay sesión, ofrece OIDC o dev-login y conserva la ruta en `next`; el BFF guarda ese retorno en una cookie HttpOnly de 10 minutos y la consume en el callback.
3. Con sesión, la persona confirma la aceptación mediante un server action. El BFF llama a `POST /v1/members/invitations/:token/accept` con el host del tenant.
4. La API comprueba el token de un solo uso (hash, TTL y `accepted_at`), que el email de la sesión coincida y que la organización resuelta por host sea la esperada. Después crea la membresía activa y audita `invitation.accepted`.
5. Los errores distinguen `INVITATION_INVALID` (desconocida, usada o caducada) de `INVITATION_EMAIL_MISMATCH` (el email de la sesión no es el invitado). La UI vuelve a la página de invitación con el motivo y mantiene el token.

El enlace incluye el subdominio del tenant porque la aceptación resuelve la organización por `Host`; un enlace en el dominio base no puede validar la organización esperada.

## 4. Persistencia y RLS

El adaptador persistente es el camino normal cuando existe `DATABASE_URL`:

- `platform_app` sirve requests tenant-scoped y solo ve filas con `app.tenant_id`.
- `platform_auth` es el camino estrecho de credenciales (`users`, `sessions`, `invitations`, organizaciones). Desde la migración `0033` lee organizaciones con un `SELECT` limitado a `id, slug, name, status`; el slug se resuelve antes de que exista tenant.
- `platform_worker` es el relay global y no sirve requests de usuario.
- `platform_app` no puede borrar organizaciones ni membresías; eso queda en `platform_auth`.
- Las sesiones ya no son legibles por tenant sin `app.user_id`: la policy `sessions_user_bound` las ata al usuario.
- Los eventos globales de auditoría se guardan en `platform_audit_log`; `audit_log` exige `tenant_id NOT NULL`.

`users` es identidad global y tiene RLS `FORCE` (migración `0033`):

- `platform_auth` conserva acceso completo para login, alta OIDC y sesiones.
- `platform_app` solo ve su propia fila y las filas de miembros activos del tenant actual, y únicamente cuando `app.user_id` es miembro activo de ese tenant. Sin `app.tenant_id` o sin `app.user_id` devuelve cero filas.
- `platform_auditor` mantiene lectura global de las columnas concedidas.
- La vista `tenant_users` sigue siendo `security_invoker`; ahora hereda la policy de `users` además de la de `memberships`.

La resolución de membresías propias (`platform_list_my_memberships()`) es `SECURITY INVOKER` y se apoya en la policy `memberships_self_read` (`user_id = app_user_id()`), por lo que ya no depende de que el owner de la función sea superusuario o `BYPASSRLS` (hallazgo R-04). La función antigua que aceptaba un `user_id` de argumento se eliminó. Los helpers `platform_resolve_organization_by_slug` y `platform_get_organization_by_id` siguen siendo `SECURITY DEFINER` solo por compatibilidad con pods antiguos durante un rolling deploy; el código nuevo no los usa y están marcados como deprecados para eliminarlos en la siguiente release de contract. Ver [ADR-012](../adr/ADR-012-users-rls-and-invoker-membership.md).

En tests unitarios existe un store en memoria; no es el camino de producción y no debe citarse como evidencia de aislamiento real.

## 5. Demostración local

`dev-login` está pensado para el store en memoria (`user-alice`, `user-acme-only`, `user-contoso-only`) y para tests. El camino persistente está cableado a `platform_auth` mediante `withAuthTransaction`/`withAuthBootstrapTransaction`; la suite [`apps/api/src/persistent-identity.integration.test.ts`](../../apps/api/src/persistent-identity.integration.test.ts) cubre login de desarrollo, selección de organización, contexto, miembros y aislamiento contra PostgreSQL real (`RUN_DB_INTEGRATION=1`). Sigue siendo una ruta de desarrollo: `ALLOW_DEV_LOGIN=1` se rechaza en perfiles production-like.

Para una demo verificable:

1. Arrancar la infraestructura: `docker compose up -d postgres redis`.
2. Aplicar migraciones: `pnpm --filter @platform/db migrate`.
3. Ejecutar `pnpm --filter @platform/api test src/fase13.isolation.test.ts` (store en memoria) y `pnpm --filter @platform/api test src/persistent-identity.integration.test.ts` con `DATABASE_URL` y `RUN_DB_INTEGRATION=1` (camino persistente).
4. Para el flujo completo de invitación, abrir el enlace del email en el subdominio del tenant; la página `/invitations/<token>` guía el login y la confirmación. No hay un E2E de navegador en esta sesión: la evidencia es la suite de API y los tests unitarios del BFF.

No se deben usar datos seed ni `dev-login` fuera de desarrollo/test. La topología de cookie y BFF se describe en las secciones 1–3.
