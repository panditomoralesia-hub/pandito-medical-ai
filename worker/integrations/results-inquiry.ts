/**
 * Consulta del portal de resultados desde Inés (Messenger) — pedido de
 * Pandito 2026-12-19: cuando la paciente pregunta «¿ya están mis
 * resultados?», Inés CONSULTA el estado real del portal en vez de
 * contestar un desvío genérico.
 *
 * Identidad: la paciente se resuelve SOLO por el PSID de la
 * conversación (patients.messenger_psid, tenant-scoped, mismo criterio
 * que la verificación de cancelaciones). Si el PSID no liga a
 * exactamente una paciente activa, la identidad es dudosa y NO se
 * revela ni se entrega nada: la ruta genérica (cola humana) atiende.
 *
 * - Resultado aprobado y vigente -> «ya está listo» + acceso por el
 *   mecanismo del portal (issueResultAccess, modo reenvío). Si el
 *   acceso ya se entregó y sigue válido (avisado, liga vigente y con
 *   descargas disponibles), NO se reemite: reemitir mataría la liga
 *   anterior y duplicaría avisos; se le dice dónde están la liga y el
 *   código, como el recordatorio de 3 días.
 * - Subido sin aprobar / sin resultado -> «sigue en proceso» + cola
 *   humana (lo marca quien llama, en deepseek.ts).
 *
 * Jamás se abre el archivo, jamás se interpreta contenido y en logs
 * solo van conteos/estados, nunca datos clínicos ni del resultado.
 */
import {
  RESULT_DOWNLOAD_LIMIT,
  issueResultAccess,
} from '../routes/results';
import type { IntegrationEnv } from './types';

export type ResultsInquiry =
  | { kind: 'ready'; resultId: string; accessDelivered: boolean }
  | { kind: 'pending' }
  | { kind: 'none' }
  | { kind: 'unknown' };

type ResultRow = {
  id: string;
  status: string;
  notified_at: string | null;
  token_expires_at: string | null;
  download_count: number | null;
  r2_key: string | null;
};

/**
 * Estado de los resultados de la paciente de ESTA conversación.
 * 'unknown' = sin PSID, PSID sin paciente o PSID compartido por más
 * de una paciente (identidad dudosa: no se revela estado alguno).
 */
export async function lookupResultsForPsid(
  env: IntegrationEnv,
  tenantId: string,
  psid: string | undefined,
): Promise<ResultsInquiry> {
  if (!psid) return { kind: 'unknown' };
  const { results: patients } = await env.DB.prepare(
    `SELECT id FROM patients
      WHERE tenant_id = ? AND messenger_psid = ? AND is_active = 1
      LIMIT 2`,
  )
    .bind(tenantId, psid)
    .all<{ id: string }>();
  if (patients.length !== 1) return { kind: 'unknown' };
  const patientId = patients[0].id;
  const { results } = await env.DB.prepare(
    `SELECT id, status, notified_at, token_expires_at, download_count, r2_key
       FROM lab_results
      WHERE tenant_id = ? AND patient_id = ?
      ORDER BY created_at DESC, id DESC
      LIMIT 20`,
  )
    .bind(tenantId, patientId)
    .all<ResultRow>();
  const now = new Date().toISOString();
  const ready = results.find(
    (r) =>
      r.status === 'approved' &&
      !(typeof r.r2_key === 'string' && r.r2_key.startsWith('deleted:')) &&
      (!r.token_expires_at || r.token_expires_at > now),
  );
  if (ready) {
    const accessDelivered =
      Boolean(ready.notified_at) &&
      Number(ready.download_count ?? 0) < RESULT_DOWNLOAD_LIMIT;
    return { kind: 'ready', resultId: ready.id, accessDelivered };
  }
  if (results.some((r) => r.status === 'pending_approval')) {
    return { kind: 'pending' };
  }
  return { kind: 'none' };
}

/** Base pública para armar la liga, misma regla que routes/results. */
function inquiryBaseUrl(env: IntegrationEnv): string {
  const configured =
    typeof env.APP_BASE_URL === 'string' ? env.APP_BASE_URL.trim() : '';
  try {
    const u = new URL(configured || 'https://app.recepcionmedica.com');
    if (u.protocol === 'https:' || u.hostname === 'localhost') return u.origin;
  } catch { /* cae al respaldo */ }
  return 'https://app.recepcionmedica.com';
}

/**
 * Entrega el acceso de un resultado aprobado por el mecanismo del
 * portal (reenvío: token/código nuevos y avisos por los canales de la
 * paciente, con la separación liga/código de siempre). Devuelve si el
 * aviso salió de verdad; si no salió, quien llama deriva a humano.
 */
export async function deliverResultAccessForInquiry(
  env: IntegrationEnv & { MEDIA?: R2Bucket },
  tenantId: string,
  resultId: string,
): Promise<{ notified: boolean }> {
  const r = await issueResultAccess(env, {
    tenantId,
    resultId,
    approve: false,
    userId: null,
    baseUrl: inquiryBaseUrl(env),
    auditSource: 'ines_inquiry',
  });
  return { notified: r.ok && r.notified };
}
