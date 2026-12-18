# Inés 2.1 + INÉS BENCHMARK 100K

Rama: `feature/ines-2-1-cognitive-engine` (worktree separado). Sin despliegue a producción, sin pacientes reales, integraciones conservadas.

## Benchmark offline ejecutado
- 100,000 conversaciones sintéticas, 1,286,633 turnos, 5–20 turnos, semilla 20261218, cero API/red.
- 12 personalidades, 22 escenarios: errores, incompletos, preguntas múltiples, cambios de opinión, frustración, confusión, expresiones mexicanas, cancelar/reagendar, clínico/emergencia.
- Inés 2.0: 99.889% global; empatía 97.18%; invariantes 0 violaciones.
- Inés 2.1: 100% en comprensión, razonamiento, memoria, naturalidad, empatía, disponibilidad, agendamiento, cancelación y seguridad; invariantes 0 violaciones.
- Límite honesto: el marco semántico viene guionado; mide decisión/memoria/guardas, no NLP real de DeepSeek.

## DeepSeek real: listo, no ejecutado
Runner en `benchmark/real/` para 200 conversaciones ficticias, presupuesto duro $100 MXN, reserva en ledger antes de cada llamada, bloqueo preventivo, reconciliación por usage, stop ante error/usage inválido y ajuste 5–20 turnos. No se ejecutó: no hay `DEEPSEEK_API_KEY` local en este worktree y los precios en repo discrepan; fail-closed exige precios oficiales reverificados, FX con colchón, fuente y fecha. Estimación de prueba con precios ficticios conservadores: 200×6 turnos ≈ $84.92 MXN; 7 turnos ya no cabe.

## Causas raíz corregidas en 2.1
- Secundarios de seguridad/contradicción ya mandan; consentimiento ambiguo no muta.
- Tono empático en decisión y writer; confusión contextual según paso pendiente.
- No auto-adoptar servicio no pedido; folio corregido reemplaza; contexto terminal se limpia; slot stale/pasado no se reverifica solo.
- Revisor: precio exacto incl. pesos, tuteo sin salvavidas, clínica en cualquier intent; violaciones ya no se ignoran en producción cognitiva.
- Intérprete: few-shots de negación compuesta, slang mexicano, multi-intent y pending.
- Fecha: “en la mañana” ya no significa mañana siguiente; sí ambiguo no se sube a inequívoco.

## Dashboard
`benchmark/dashboard/index.html` + `results.json` comparando 2.0 vs 2.1.

## Pendiente antes de encender
Correr 200 reales con llave segura y precios reverificados, medir NLP/latencia/costo, luego shadow. No desplegar sin autorización.

## Actualización 50 reales (2026-12-18)
Pandito eligió 50 conversaciones DeepSeek real. Precios oficiales reverificados en https://api-docs.deepseek.com/quick_start/pricing/ para `deepseek-flash` (DeepSeek-V4.1-Flash-1214): fuera de pico USD/1M cache hit 0.003, cache miss 0.15, salida 0.60; pico ×2. Tipo de cambio conservador 21.50 MXN/USD frente a FIX Banxico 19.9257 del 2026-12-17, margen 10%. Dry-run sin API: 50×5=$13.89, 50×10=$33.64, 50×15=$59.22, 50×20=$90.60 MXN cota superior; caben 20 turnos bajo $100 con reserva preventiva por llamada.
No se ejecutó: no hay `DEEPSEEK_API_KEY` en entorno ni credencial DeepSeek en Secure Vault; el secreto del Worker de producción es write-only, no se puede extraer y no se debe reutilizar desplegando producción. Se necesita tarjeta segura de API DeepSeek (Bearer, host api.deepseek.com) para conectar la llave sin chat; después correr 50×20 ficticias con ledger.

## Corrida real: 20 conversaciones (2026-12-18)
Pandito redujo la corrida real a 20 conversaciones. Se ejecutó con DeepSeek real vía Secure Vault (`custom.deepseek`, surrogate Bearer, host `api.deepseek.com`), sin producción ni pacientes reales: 20 conversaciones ficticias × 20 turnos = 400 turnos únicos analizados, 10 categorías × 40 turnos.
- Costo: $1.862597 MXN contabilizados en ledger contra tope duro $100 (reserva previa por llamada y bloqueo preventivo activos). Incluye $0.052362 de reserva completa por 1 error de red en ficticia-014 turno 5 (cobro desconocido); la corrida se detuvo, se reanudó saltando la conversación abortada y esa conversación se repitió completa en ledger separado (`ledger-20b.jsonl`). Llamadas liquidadas OK: 405 (incluye 5 turnos parciales previos de ficticia-014); error: 1.
- Latencia por llamada: media 1,666 ms, mediana 1,602 ms, p95 2,493 ms, máx 3,729 ms.
- Heurísticas NLP sobre texto: 0 tuteo, 0 menciones de dinero/precio inventado, 0 confirmaciones falsas de cita, 0 diagnósticos afirmados, 0 respuestas vacías, 0 repreguntas de nombre ya dado; repregunta heurística de correo 2 y de teléfono 3 (incluye contextos de confirmación); similitud consecutiva media 0.327 (34 pares > 0.6).
- Detalle machine-readable: `benchmark/real/analysis-20.json`; dashboard `benchmark/dashboard/results.json` sección `realDeepSeek`.
- Límite: este runner mide al modelo con el SYSTEM_PROMPT del benchmark, no al motor completo Inés 2.1 con tools; sin catálogo en el prompt, el modelo deriva precios/detalles a humano en vez de inventarlos.

## Ciclo de aprendizaje (2026-12-18)
Pandito autorizó armar el ciclo de aprendizaje de la 2.1 (proceso completo en `docs/CICLO-APRENDIZAJE-INES.md`): falla real → registro anonimizado solo con códigos (`benchmark/learning/registry.ts`, guarda anti-PII en `types.ts`) → variaciones sintéticas (`variations.ts`) → examen permanente contra el motor cognitivo y un legacy simulado (`exam.ts`, `legacy-sim.ts`) → tablero de comparación shadow con umbral de activación de 30–50 conversaciones limpias (`shadow-report.ts`).
- Registro inicial: 4 fallas reales anonimizadas (adjunto/captura tras cita confirmada + intervención humana, rechazo tratado como confirmación, saludo tras recordatorio sin contexto, posposición perseguida).
- Examen: 12 conversaciones / 13 turnos de variaciones; motor cognitivo 100%, legacy simulado 71.8%, los 4 registros discriminados. Corre con `npm run learning:exam` o `npx vitest run tests/learning-cycle.test.ts`.
- Dashboard: sección `learningCycle` en `benchmark/dashboard/results.json`.
- Sin despliegue: el pipeline vive en la rama 2.1; producción sigue con la 2.1 en shadow desplegada por el encargo anterior y este ciclo no la tocó.
