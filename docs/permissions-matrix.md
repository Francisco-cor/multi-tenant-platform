# Matriz de permisos

- Fuente de verdad: `packages/domain/src/index.ts` (`PERMISSIONS`, `ROLE_PERMISSIONS`)
- Última verificación: 2026-12-01
- Aplicación: la API comprueba permisos en cada ruta; la UI solo oculta acciones por ergonomía

## Matriz por recurso

| Recurso          | Owner                                           | Admin                                 | Manager                               | Operator             | Auditor |
| ---------------- | ----------------------------------------------- | ------------------------------------- | ------------------------------------- | -------------------- | ------- |
| Organización     | read, update                                    | read, update                          | read                                  | read                 | read    |
| Miembros         | read, invite, update_role, remove, assign_owner | read, invite, update_role, remove     | read                                  | —                    | read    |
| Sucursales       | read, create, update, archive                   | read, create, update, archive         | read, update                          | read                 | read    |
| Órdenes          | read, create, approve, update, cancel           | read, create, approve, update, cancel | read, create, approve, update, cancel | read, create, update | read    |
| Inventario       | read, adjust, reserve                           | read, adjust, reserve                 | read, adjust, reserve                 | read, reserve        | read    |
| Archivos         | read, upload, delete                            | read, upload, delete                  | read, upload                          | read, upload         | read    |
| Automatizaciones | read, manage                                    | read, manage                          | read                                  | —                    | —       |
| Webhooks         | read, manage, replay                            | read, manage, replay                  | read                                  | —                    | —       |
| API keys         | read, manage                                    | read, manage                          | —                                     | —                    | —       |
| Feature flags    | read, manage                                    | read, manage                          | read                                  | read                 | read    |
| DLQ              | read, manage                                    | read, manage                          | —                                     | —                    | —       |
| Settings         | read, update                                    | read, update                          | read                                  | read                 | read    |
| Auditoría        | read                                            | read                                  | read                                  | —                    | read    |
| Billing          | manage                                          | —                                     | —                                     | —                    | —       |

## Notas

- `owner` es el único rol con `billing:manage` y `members:assign_owner`.
- `admin` tiene todos los permisos de `owner` salvo `billing:manage` y `members:assign_owner`.
- `manager` puede leer auditoría, flags y ajustar inventario, pero no invitar miembros, gestionar webhooks, administrar API keys ni tocar la DLQ.
- `operator` puede crear/actualizar órdenes, reservar inventario y leer flags; no puede invitar, ajustar inventario, gestionar webhooks, administrar API keys, tocar la DLQ ni leer auditoría.
- `auditor` es read-only: lee auditoría y flags, pero no puede mutar órdenes, inventario, archivos ni flags.
- `POST /v1/files/presigned-upload`, `POST /v1/files/presign` y `POST /v1/files/{id}/finalize` usan `files:upload`; la descarga usa `files:read`.
- `GET /v1/settings` usa `organization:read` y `PATCH /v1/settings` usa `organization:update`.
- La API M2M usa scopes de API key (`ApiKeyScope` en `@platform/contracts`), no esta matriz de roles humanos. La autoridad efectiva de una key es la intersección del scope con los permisos del rol **actual** de su propietario: una degradación recorta la key sin esperar a revocarla.
- La administración de API keys exige sesión humana y `api_keys:read`/`api_keys:manage`; ninguna key puede administrar otras keys, flags ni la DLQ porque esos permisos no están en `ApiKeyScope`.
- Las operaciones cross-tenant administrativas, si se agregan, tendrán una superficie separada y no reutilizarán estos permisos.
- La matriz debe cambiar junto con `ROLE_PERMISSIONS`; una feature nueva añade permiso explícito y prueba negativa. `apps/api/src/route-permissions.test.ts` falla si una ruta autenticada no declara su permiso en `route-permissions.ts`.
