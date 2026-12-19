#!/usr/bin/env node
/**
 * Baja las señales anonimizadas pa la evaluación diaria de shadow
 * (benchmark/learning/daily-eval.ts): códigos de `cognitive_turns` y
 * agregados por conversación del lado legacy. SIN cuerpos de mensaje,
 * sin nombres, sin folios, sin PSID: la llave de conversación es un
 * prefijo opaco del id interno y solo sirve pa agrupar.
 *
 * Uso:
 *   node scripts/fetch-shadow-signals.mjs [salida.json]
 * (default: /tmp/shadow-signals.json). Solo lectura vía el conector
 * de Cloudflare de la casa; no escribe nada en producción.
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const DB = '3773463c-0969-4e66-8d8c-13d1cd2dba64';
const outPath = process.argv[2] ?? '/tmp/shadow-signals.json';
const SINCE = '2026-12-18T00:00:00.000Z'; // arranque de shadow 2.1

const queries = {
  legacy_signals: `SELECT substr(c.id,1,8) conv, c.status, c.ai_paused, c.pause_reason,
    (SELECT COUNT(*) FROM messages m WHERE m.conversation_id=c.id AND m.direction='inbound') inbound_n,
    (SELECT COUNT(*) FROM messages m WHERE m.conversation_id=c.id AND m.direction='outbound') outbound_n,
    (SELECT MAX(m.created_at) FROM messages m WHERE m.conversation_id=c.id AND m.direction='inbound') last_in,
    (SELECT MAX(m.created_at) FROM messages m WHERE m.conversation_id=c.id AND m.direction='outbound') last_out,
    (SELECT COUNT(*) FROM messages m WHERE m.conversation_id=c.id AND m.direction='outbound' AND m.sender_type='human') human_out,
    (SELECT COUNT(*) FROM appointments a WHERE a.patient_id=c.patient_id AND a.status IN ('reserved','confirmed')) appts
    FROM conversations c WHERE c.last_message_at>='${SINCE}' ORDER BY c.last_message_at ASC`,
  cog_turns: `SELECT substr(conversation_id,1,8) conv, intent, action, outcome, created_at FROM cognitive_turns ORDER BY conversation_id, created_at ASC`,
};
const code = `async()=>{const out={snapshot_at:new Date().toISOString()};const qs=${JSON.stringify(queries)};for(const [k,sql] of Object.entries(qs)){try{const r=await cloudflare.request({method:'POST',path:'/accounts/'+accountId+'/d1/database/${DB}/query',body:{sql}});out[k]=r.result?.[0]?.results??r.result;}catch(e){out[k]={error:String(e).slice(0,500)};}}return out;}`;
const out = execFileSync(
  '/opt/hatch/bin/cloudflare',
  ['execute', '--arguments-json', JSON.stringify({ code })],
  { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 },
);
const j = JSON.parse(out);
if (j.isError) throw new Error(out);
writeFileSync(outPath, j.content[0].text);
const d = JSON.parse(j.content[0].text);
console.log(
  `señales en ${outPath}: snapshot ${d.snapshot_at}, ` +
  `${Array.isArray(d.legacy_signals) ? d.legacy_signals.length : '?'} conversaciones legacy, ` +
  `${Array.isArray(d.cog_turns) ? d.cog_turns.length : '?'} turnos shadow`,
);
