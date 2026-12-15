# E2E sintéticos — Recepcion Medica

Viajes completos (booking web, cola humana admin, Messenger
booking/cancel/reschedule, landing/legal) sin browser, sin red y sin
datos reales. Complementan la suite unitaria/integración existente y el
smoke local (`scripts/smoke-local.mjs`, ver `docs/SMOKE.md`); no los
sustituyen.

## Qué quedó listo

`tests/e2e-synthetic-journeys.test.ts` — 5 tests, un tenant 100%
sintético por test:

| Viaje | Recorrido |
| --- | --- |
| Booking web | `GET /api/public/site` → `availability` → crear 201 → doble reserva mismo horario 409 → `manage/:token` ver → reagendar → cancelar → horario libre otra vez. Extra: sin correo no agenda (400, cero citas). |
| Admin cola humana | anónimo 401 → `human-queue` (conteo sin PII: sin nombre/mensaje/PSID) → abrir hilo marca leído → responder como persona (Zapier mock, `accepted_by_zapier`) → cola en 0 con Inés pausada → `resume-ai` devuelve el hilo. |
| Messenger (tools) | intake sintético en el chat → `get_available_slots` → `request_appointment` → un PSID ajeno **no** puede cancelar con el folio → `reschedule_appointment` → `cancel_appointment` (+ reintento idempotente `alreadyCancelled`) → horario libre. |
| Landing/legal smoke | `recepcionmedica.com/` + `/privacidad` `/terminos` `/eliminar-datos` + `/api/health`: 200, HTML propio (no SPA), `nosniff`, sin textos `PENDIENTE`. |

## Cómo correrlo

```bash
# Solo estos viajes (rápido, no arrastra la suite completa):
npx vitest run tests/e2e-synthetic-journeys.test.ts

# También corren dentro de la suite normal:
npm test
```

No se agregó script a `package.json` a propósito (evitar conflictos con
trabajo/deploy en curso); si se quiere, el alias sería
`"test:e2e": "vitest run tests/e2e-synthetic-journeys.test.ts"`.

## Aislamiento (reglas que el propio test hace cumplir)

- **D1 en memoria, solo migraciones** `0001_init.sql` + `0002_fixes.sql`.
  No se carga `seed-demo.sql`: ese seed trae datos de contacto del
  consultorio real y estos viajes no deben depender de ellos.
- **Datos inventados**: tenant `clinica-sintetica-e2e`, paciente
  `@example.com`, teléfono sintético de prueba, PSID/página `9000…`, claves
  del env sintéticas obvias.
- **fetch con allowlist cerrada**: el mock solo acepta
  `api.resend.com` y `hooks.zapier.com`; cualquier otro host (Meta,
  DeepSeek, Google…) truena el test. Cero mensajes a pacientes, cero
  gasto de saldo, cero red real.
- Booking web corre en **demo explícito** (avisos `test_logged`, cero
  salidas: el test afirma `calls == []`); admin/Messenger corren en
  producción *simulada* para que Zapier/Resend intenten salir… al mock.
- Fechas relativas (día hábil a ~1 semana): no caduca ni depende de un
  horario fijo del consultorio real.
- No despliega, no toca `.wrangler/state` ni producción, no usa el
  navegador.

## Qué NO cubre (honesto)

- **Browser real**: render React, clicks, Turnstile en navegador,
  PWA/service worker, accesibilidad visual. Hoy eso solo se verifica a
  mano o por lectura de código en otros tests.
- **El LLM**: Messenger se prueba en la frontera de tools
  (`executeTool`), no con DeepSeek generando tool-calls; el webhook
  Zapier/Pabbly entrante ya tiene sus tests (`zapier-bridge*.test.ts`,
  `pabbly-shadow.test.ts`, `human-queue.test.ts`).
- **Entrega real** de correo/Messenger: los mocks prueban el contrato,
  no que Resend/Meta entreguen.

## Plan siguiente: browser E2E (cuando no choque con deploy)

1. Playwright como devDependency nueva + `tests-browser/` separado de
   Vitest (que no lo recoja `npm test` hasta estabilizarlo).
2. Levantar el stack local igual que el smoke: D1 temporal aislada +
   migraciones + seed **sintético** (no el demo con datos reales) +
   `wrangler dev` en `127.0.0.1` con todas las integraciones vacías
   (reusar `EMPTY_INTEGRATION_VARS` de `scripts/smoke-local.mjs`).
3. Recorridos mínimos: landing → reservar (Turnstile con llaves de
   prueba de Cloudflare o demo sin llaves) → comprobante → manage
   reagendar/cancelar; login admin demo → cola humana → responder;
   legales desde el footer.
4. Reglas duras: solo `127.0.0.1`, jamás producción ni pacientes
   reales, screenshots/trazas sin PII, y correrlo fuera del camino
   crítico de deploy (job nocturno o manual) hasta que sea estable.
