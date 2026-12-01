# Documentos internos

Este directorio conserva material de trabajo, planes históricos y anexos que no forman parte de la documentación de producto. No está pensado como punto de entrada para lectores nuevos ni se enlaza desde el README público.

## Contenido

| Documento                                                                            | Estado                                                                                                             |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| [`IMPLEMENTATION_PLAN.md`](./IMPLEMENTATION_PLAN.md)                                 | Plan histórico (2026-11-13). Se conserva como registro de ejecución; las afirmaciones vigentes están en el README. |
| [`../../IMPLEMENTATION_PLAN_2026-11-28.md`](../../IMPLEMENTATION_PLAN_2026-11-28.md) | Plan de la sesión de generalización y hardening de 2026-11-28. Es la fuente de estado de esa sesión.               |
| [`../../IMPLEMENTATION_PLAN_2026-12-01.md`](../../IMPLEMENTATION_PLAN_2026-12-01.md) | Plan de la segunda pasada de auditoría (2026-12-01): fases, workstreams, plan de commits y gates.                  |
| [`second-pass-notes.md`](./second-pass-notes.md)                                     | Decisiones, aplazamientos y su razones, por workstream, de la segunda pasada. Se movió aquí al cerrar la sesión.   |

## Reglas

- Los documentos internos pueden estar en español y no requieren espejo en inglés.
- No se usan para afirmar el estado actual del producto: eso vive en [README.md](../../README.md), [ROADMAP.md](../../ROADMAP.md) y [CHANGELOG.md](../../CHANGELOG.md).
- Si un anexo interno se convierte en guía pública, se mueve a `docs/` y se añade al índice.
- El link checker recorre `docs/` completo, así que los enlaces relativos deben seguir funcionando.
