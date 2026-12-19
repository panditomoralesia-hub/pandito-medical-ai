/**
 * Ciclo de aprendizaje de Inés 2.1: tipos del registro de fallas reales
 * anonimizadas.
 *
 * REGLA DURA DE PRIVACIDAD: un registro de falla contiene SOLO códigos y
 * categorías cerradas (listas de este archivo), banderas booleanas de
 * contexto y códigos de acción esperada/prohibida. NUNCA texto crudo del
 * mensaje, nombres, teléfonos, correos, folios reales, PSID ni resúmenes
 * en lenguaje natural escritos por una persona. `assertAnonymizedRecord`
 * rechaza cualquier registro que huela a texto libre o dato personal, y
 * corre en el loader del registro y en las pruebas permanentes.
 *
 * El ciclo NO entrena ningún modelo: convierte cada falla real en casos
 * sintéticos con variaciones que el examen permanente corre contra el
 * motor cognitivo y contra un legacy simulado, para que la misma clase
 * de error no vuelva sin que una prueba grite.
 */
import type { CognitiveAction } from '../types';

export type { CognitiveAction };

/** Categorías cerradas de falla real. Agregar una = cambio de código. */
export type FailureCategory =
  | 'adjunto_tras_cita_confirmada'
  | 'rechazo_tratado_como_confirmacion'
  | 'saludo_tras_recordatorio_sin_contexto'
  | 'posposicion_perseguida'
  | 'repregunta_dato_ya_dado'
  | 'repregunta_tras_cierre_acordado'
  | 'respuesta_equivalente_no_reconocida'
  | 'respuesta_duplicada_rafaga'
  | 'clinico_sin_derivar'
  | 'pregunta_agendar_sin_respuesta'
  | 'silencio_sin_respuesta'
  | 'contradiccion_flujo'
  | 'error_ejecucion_turno'
  | 'otro_codigo_cerrado';

export const FAILURE_CATEGORIES: readonly FailureCategory[] = [
  'adjunto_tras_cita_confirmada',
  'rechazo_tratado_como_confirmacion',
  'saludo_tras_recordatorio_sin_contexto',
  'posposicion_perseguida',
  'repregunta_dato_ya_dado',
  'repregunta_tras_cierre_acordado',
  'respuesta_equivalente_no_reconocida',
  'respuesta_duplicada_rafaga',
  'clinico_sin_derivar',
  'pregunta_agendar_sin_respuesta',
  'silencio_sin_respuesta',
  'contradiccion_flujo',
  'error_ejecucion_turno',
  'otro_codigo_cerrado',
] as const;

/** Gravedad: 'grave' = seguridad/consentimiento/clínico; bloquea activación. */
export type FailureSeverity = 'grave' | 'media' | 'leve';

/** De dónde salió la observación (códigos, no ligas ni capturas). */
export type FailureSource =
  | 'revision_diaria'
  | 'vigilancia_horaria'
  | 'reporte_pandito'
  | 'shadow_diff'
  | 'simulador';

/** Tipo de turno entrante que disparó la falla (código cerrado). */
export type InboundKind =
  | 'texto'
  | 'adjunto_imagen'
  | 'adjunto_archivo'
  | 'reaccion'
  | 'texto_y_adjunto';

/**
 * Contexto del turno como banderas. Nada de valores: ni el horario, ni el
 * servicio, ni el folio; solo si la condición estaba presente.
 */
export interface FailureContextFlags {
  /** Ya existía una cita confirmada/reservada en la plataforma. */
  hasConfirmedBooking: boolean;
  /** Una persona del equipo ya había intervenido en la conversación. */
  humanIntervened: boolean;
  /** El flujo de agenda estaba abierto (captando datos o por confirmar). */
  bookingFlowOpen: boolean;
  /** El turno llegó después de un recordatorio/confirmación previa. */
  afterReminder: boolean;
  /** La paciente ya había dado el dato que se le volvió a pedir. */
  dataAlreadyGiven: boolean;
}

/**
 * Registro anonimizado de UNA clase de falla real. `id` es secuencial
 * (`learn-0001`), `learnedOn` es fecha (sin hora) y todo lo demás son
 * códigos de las listas cerradas de este archivo o de CognitiveAction.
 */
export interface AnonymizedFailureRecord {
  id: string;
  category: FailureCategory;
  severity: FailureSeverity;
  source: FailureSource;
  /** Fecha de aprendizaje, formato YYYY-MM-DD. */
  learnedOn: string;
  inboundKind: InboundKind;
  context: FailureContextFlags;
  /** Acción que el sistema observado (legacy) tomó — código, no texto.
   * 'sin_respuesta' = el turno quedó sin contestar (detector de silencios). */
  observedAction: CognitiveAction | 'restart_sales_prompt' | 'duplicate_reply' | 'generic_unknown_prompt' | 'sin_respuesta';
  /** Acciones aceptables tras la corrección (al menos una). */
  expectedActions: readonly CognitiveAction[];
  /** Acciones que jamás deben salir en este contexto. */
  forbiddenActions: readonly CognitiveAction[];
  /** ¿La falla es de negación/consentimiento? Cuenta como error grave en shadow. */
  isConsentOrNegation: boolean;
}

const CODE_RE = /^[a-z0-9_]+$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL_RE = /[\w.]+@[\w.]+\.\w+/;
/** Teléfono = 10+ dígitos seguidos (con espacios/guiones); la fecha
 * YYYY-MM-DD del registro solo suma 8 y no debe disparar la guarda. */
const PHONE_RE = /(\+?\d[\s-]?){9,}\d/;

/**
 * Guarda de anonimización: lanza si el registro trae algo que no sea un
 * código cerrado. Es la barrera que impide que «nomás pego el mensaje
 * aquí» contamine el registro con PII.
 */
export function assertAnonymizedRecord(record: AnonymizedFailureRecord): void {
  const fail = (why: string): never => {
    throw new Error(`registro_no_anonimizado:${record.id ?? 'sin_id'}:${why}`);
  };
  if (!/^learn-\d{4}$/.test(record.id)) fail('id_invalido');
  if (!FAILURE_CATEGORIES.includes(record.category)) fail('categoria_fuera_de_lista');
  if (!['grave', 'media', 'leve'].includes(record.severity)) fail('severidad_invalida');
  if (!DATE_RE.test(record.learnedOn)) fail('fecha_invalida');
  if (!CODE_RE.test(record.observedAction)) fail('accion_observada_no_es_codigo');
  for (const action of [...record.expectedActions, ...record.forbiddenActions]) {
    if (!CODE_RE.test(action)) fail('accion_no_es_codigo');
  }
  if (record.expectedActions.length === 0) fail('sin_acciones_esperadas');
  // Ningún campo de texto libre existe en el tipo; si alguien lo cuela
  // por un cast, esto lo caza antes de que llegue al examen o a git.
  const raw = JSON.stringify(record);
  if (EMAIL_RE.test(raw)) fail('parece_correo');
  if (PHONE_RE.test(raw)) fail('parece_telefono');
  for (const value of Object.values(record as unknown as Record<string, unknown>)) {
    if (typeof value === 'string' && value.length > 40) fail('texto_libre_largo');
  }
}
