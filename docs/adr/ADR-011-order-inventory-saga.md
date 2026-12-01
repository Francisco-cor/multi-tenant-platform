# ADR-011 — Vínculo orden↔reserva y transiciones de inventario

- Estado: aceptado
- Fecha: 2026-11-28
- Contexto: auditoría 2026-11-28 (N-01, N-15)

## Contexto

`inventory_reservations.order_id` existía desde la migración 0006 pero nunca se
escribía. Una orden podía pagarse sin reservar stock y las reservas de una orden
pagada podían expirar y devolver unidades ya vendidas. El worker ya consumía
reservas por `order_id` y, como fallback, por correlación del outbox; ese
fallback existía precisamente porque el checkout no vinculaba la reserva.

## Decisión

1. `POST /v1/orders` acepta `reservationId` opcional. En el store persistente la
   reserva se bloquea con `FOR UPDATE`, se valida (`active`, mismo branch, no
   expirada) y se vincula a la orden **dentro de la misma transacción** que crea
   orden, payment attempt, idempotencia y outbox. Una reserva inválida aborta la
   orden con 409; no se crea una orden sin stock reservado.
2. `POST /v1/inventory/reservations/{id}/release` devuelve el stock y registra
   un movimiento `release` con correlación `release:<id>` (idempotente a nivel
   de efecto; un segundo intento responde 409 sin doble crédito).
3. `POST /v1/inventory/reservations/{id}/consume` pasa la reserva a `consumed`
   sin tocar `available` (el stock se descontó al reservar). Requiere
   `inventory:adjust`.
4. El worker sigue consumiendo reservas al recibir el pago. Si el pago falla, la
   reserva permanece activa hasta la expiración (15 min) o hasta que el cliente
   llame a `release`; se prefiere no liberar automáticamente ante un estado
   incierto del proveedor. La expiración y la reconciliación de pagos se
   ejecutan por tenant como `platform_app` dentro de una transacción tenant;
   `platform_worker` solo descubre los tenants con trabajo
   (`platform_due_tenants`, migración `0035`) y nunca lee las tablas tenant.
5. `inventory_reservations.order_id` obtiene FK `NOT VALID` e índice parcial para
   no reescribir datos históricos en el despliegue.

## Consecuencias

- Un cliente que no envía `reservationId` conserva el comportamiento anterior
  (orden sin vínculo), pero el flujo de referencia de la web reserva primero.
- La liberación automática por pago fallido queda fuera de alcance; la
  expiración y el endpoint explícito cubren el caso sin arriesgar doble venta.
- Los stores en memoria implementan las mismas transiciones para tests; el
  vínculo in-memory se hace después de crear la orden, por lo que no es
  transaccional fuera de PostgreSQL (solo afecta a desarrollo/tests).
- Ningún job cross-tenant necesita grants sobre `inventory_reservations` ni
  `payment_attempts`: el rol global solo enumera tenants y el trabajo de filas
  corre como `platform_app` con RLS forzado. Ver
  `apps/worker/src/maintenance.integration.test.ts`.
- Sigue faltando el modelo de líneas de pedido y precios calculados en servidor:
  el importe continúa siendo responsabilidad del llamante en este vertical de
  referencia.
