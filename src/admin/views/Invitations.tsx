// Equipo e invitaciones (fase 1): formulario admin que usa el POST
// existente /api/auth/invitations (authApi.createInvitation). Sin lista
// de invitaciones ni reenvío/revocación todavía: eso necesita endpoints
// de lectura que hoy no existen y no se fingen aquí.
//
// Contrato que la vista respeta (worker/routes/user-invite.ts):
// - Solo clinic_admin/superadmin llegan (nav adminOnly + guarda en el
//   shell); el servidor además responde 403 a cualquier otro rol.
// - clinic_admin invita doctor/receptionist a SU consultorio (tenant de
//   la sesión) y no puede invitar clinic_admin; solo superadmin puede
//   ese rol y debe mandar tenantId en el cuerpo (withAdminTenant no
//   propaga ?tenantId= a /api/auth/*).
// - Crear revoca la invitación pendiente previa de ese correo y manda
//   un enlace de 72 h de un solo uso. La respuesta no trae token ni
//   enlace: solo invitation.expiresAt y email.status. 'sent' es el
//   único envío real; cualquier otro estado = invitación creada pero
//   correo NO enviado (HTTP 202) y se dice tal cual.
import { useRef, useState } from 'react';
import { MailCheck, MailWarning, ShieldCheck, UserPlus } from 'lucide-react';
import { Alert, Badge, Button, Input, Label, Select } from '../../components';
import {
  authApi, errMsg, fmtDateTime,
  type CreateInvitationInput, type CreateInvitationResult, type InvitableRole, type Role,
} from '../../lib/api';
import { PageHeader, type Toast } from '../ui';

export const INVITABLE_ROLE_LABEL: Record<InvitableRole, string> = {
  clinic_admin: 'Administración del consultorio',
  doctor: 'Doctora',
  receptionist: 'Recepción',
};
const INVITABLE_ROLE_HELP: Record<InvitableRole, string> = {
  clinic_admin: 'Administra el consultorio en el panel. Solo una cuenta superadmin puede invitar este rol.',
  doctor: 'Acceso de doctora al panel del consultorio.',
  receptionist: 'Acceso de recepción al panel (sin resultados clínicos).',
};

/** Roles que cada actor puede invitar, espejo del servidor: clinic_admin
 *  jamás clinic_admin; doctor/receptionist no invitan a nadie. */
export function invitableRolesFor(actorRole: Role): InvitableRole[] {
  if (actorRole === 'superadmin') return ['doctor', 'receptionist', 'clinic_admin'];
  if (actorRole === 'clinic_admin') return ['doctor', 'receptionist'];
  return [];
}

export interface InvitationForm {
  fullName: string; email: string; emailConfirmation: string; role: InvitableRole;
}
export type InvitationFormErrors = Partial<Record<keyof InvitationForm, string>>;

// Mismas reglas de forma que cleanEmail/cleanName del servidor, para
// avisar en el campo antes de gastar un intento (el servidor sigue
// siendo la autoridad y su error se muestra tal cual si difiere).
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const normalizeInvitationEmail = (v: string) => v.trim().toLowerCase();
export const normalizeInvitationName = (v: string) => v.trim().replace(/\s+/g, ' ');

export function validateInvitationForm(form: InvitationForm, actorRole: Role): InvitationFormErrors {
  const errors: InvitationFormErrors = {};
  const fullName = normalizeInvitationName(form.fullName);
  if (fullName.length < 3 || fullName.length > 120 || /[\u0000-\u001f\u007f<>]/.test(fullName)) {
    errors.fullName = 'Escribe el nombre completo de la persona (3 a 120 caracteres, sin < ni >).';
  }
  const email = normalizeInvitationEmail(form.email);
  if (email.length > 254 || !EMAIL_RE.test(email)) {
    errors.email = 'Escribe un correo válido, por ejemplo nombre@ejemplo.com.';
  }
  // Confirmación de correo: el enlace (y la revocación de la invitación
  // pendiente anterior) va a esta dirección; un dedazo manda el acceso
  // a otra persona o a nadie. Comparación sin mayúsculas ni espacios,
  // igual que el servidor normaliza el correo destino.
  if (!errors.email && normalizeInvitationEmail(form.emailConfirmation) !== email) {
    errors.emailConfirmation = 'Los correos no coinciden. Revisa ambos: la invitación se manda a esa dirección.';
  }
  if (!invitableRolesFor(actorRole).includes(form.role)) {
    errors.role = 'Tu cuenta no puede invitar ese rol.';
  }
  return errors;
}

/** Cuerpo del POST ya normalizado. tenantId solo viaja con superadmin
 *  (clinic_admin: el servidor usa el tenant de su sesión); sin tenant
 *  válido el superadmin no debe enviar (la vista bloquea el botón). */
export function buildInvitationInput(
  form: InvitationForm, actorRole: Role, tenantId: string,
): CreateInvitationInput {
  const input: CreateInvitationInput = {
    email: normalizeInvitationEmail(form.email),
    fullName: normalizeInvitationName(form.fullName),
    role: form.role,
  };
  if (actorRole === 'superadmin' && tenantId) input.tenantId = tenantId;
  return input;
}

export interface EmailStatusInfo {
  sent: boolean;
  tone: 'green' | 'gold' | 'red' | 'gray';
  label: string;
  detail: string;
}
/** email.status -> texto honesto. Solo 'sent' afirma envío; un estado
 *  desconocido se nombra como no reconocido, nunca como enviado. */
export function emailStatusInfo(status: string): EmailStatusInfo {
  switch (status) {
    case 'sent':
      return {
        sent: true, tone: 'green', label: 'Correo enviado',
        detail: 'El enlace para crear su contraseña ya salió a ese correo. Pídele que revise también spam o promociones.',
      };
    case 'test_logged':
      return {
        sent: false, tone: 'gold', label: 'Correo NO enviado (adaptador de prueba)',
        detail: 'La invitación quedó creada, pero el correo no salió: el envío está en modo de prueba sin clave de Resend. Revisa Resend en «IA e integraciones» y vuelve a invitar (la nueva invitación revoca esta).',
      };
    case 'not_configured':
      return {
        sent: false, tone: 'gold', label: 'Correo NO enviado (sin configurar)',
        detail: 'La invitación quedó creada, pero el correo no salió: falta configurar el remitente en Resend. Revisa «IA e integraciones» y vuelve a invitar (la nueva invitación revoca esta).',
      };
    case 'unknown_maybe_sent':
      return {
        sent: false, tone: 'gold', label: 'Envío sin confirmar',
        detail: 'La invitación quedó creada y el correo pudo haber salido, pero el proveedor no lo confirmó. Pregunta a la persona si le llegó antes de volver a invitar (una nueva invitación revoca esta).',
      };
    case 'failed':
      return {
        sent: false, tone: 'red', label: 'Correo NO enviado (falló el envío)',
        detail: 'La invitación quedó creada, pero el envío falló. Revisa Resend en «IA e integraciones» y vuelve a invitar (la nueva invitación revoca esta).',
      };
    default:
      return {
        sent: false, tone: 'gray', label: 'Estado de correo no reconocido',
        detail: 'La invitación quedó creada, pero el servidor reportó un estado de correo que esta pantalla no reconoce: no se afirma que el correo haya salido. Verifica con la persona antes de volver a invitar.',
      };
  }
}

/** Guarda de forma de la respuesta: sin invitation/email utilizables no
 *  se pinta un éxito inventado (el POST pudo aplicarse igual). */
export function isCreateInvitationResult(v: unknown): v is CreateInvitationResult {
  if (!v || typeof v !== 'object') return false;
  const r = v as Record<string, unknown>;
  const inv = r.invitation as Record<string, unknown> | null;
  const email = r.email as Record<string, unknown> | null;
  return !!inv && typeof inv === 'object' && !!email && typeof email === 'object'
    && typeof inv.email === 'string' && typeof inv.fullName === 'string'
    && typeof inv.role === 'string' && typeof inv.expiresAt === 'string'
    && typeof email.status === 'string';
}

const TENANT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

export default function Invitations({ toast, role }: { toast: Toast; role: Role }) {
  const roles = invitableRolesFor(role);
  const [form, setForm] = useState<InvitationForm>({
    fullName: '', email: '', emailConfirmation: '', role: 'doctor',
  });
  const [errors, setErrors] = useState<InvitationFormErrors>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CreateInvitationResult | null>(null);
  const busyRef = useRef(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLInputElement>(null);
  const roleRef = useRef<HTMLSelectElement>(null);

  // Superadmin: el consultorio destino es el elegido en el selector del
  // shell (?tenantId=). El shell ya bloquea esta vista sin tenant, pero
  // si el parámetro falta o viene mal formado no se manda nada: sin
  // tenantId el servidor respondería 400 y con uno ajeno invitaría al
  // consultorio equivocado.
  const tenantParam = role === 'superadmin'
    ? new URLSearchParams(window.location.search).get('tenantId')?.trim() ?? ''
    : '';
  const tenantId = TENANT_ID_RE.test(tenantParam) ? tenantParam : '';
  const superadminSinTenant = role === 'superadmin' && !tenantId;

  const update = (patch: Partial<InvitationForm>) => {
    setForm((f) => ({ ...f, ...patch }));
    // Al corregir un campo su error se apaga; el resto se queda hasta
    // el próximo intento de envío.
    setErrors((e) => {
      const next = { ...e };
      for (const k of Object.keys(patch) as (keyof InvitationForm)[]) delete next[k];
      return next;
    });
  };

  async function submit(ev: React.FormEvent) {
    ev.preventDefault();
    if (busyRef.current || superadminSinTenant) return;
    const found = validateInvitationForm(form, role);
    setErrors(found);
    const firstInvalid = (['fullName', 'email', 'emailConfirmation', 'role'] as const)
      .find((k) => found[k]);
    if (firstInvalid) {
      ({ fullName: nameRef, email: emailRef, emailConfirmation: confirmRef, role: roleRef })[firstInvalid]
        .current?.focus();
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const r: unknown = await authApi.createInvitation(buildInvitationInput(form, role, tenantId));
      if (!isCreateInvitationResult(r)) {
        setError('El servidor respondió algo que no se pudo leer. La invitación pudo haberse creado: verifica con la persona si le llegó el correo antes de intentarlo otra vez (una nueva invitación revoca la pendiente anterior).');
        return;
      }
      setResult(r);
      const info = emailStatusInfo(r.email.status);
      toast(
        info.sent
          ? `Invitación enviada a ${r.invitation.email}.`
          : `Invitación creada para ${r.invitation.email}, pero el correo no se confirmó como enviado.`,
        info.sent ? true : 'info',
      );
      // Formulario limpio para la siguiente persona; el resultado queda
      // visible arriba con estado y vencimiento. El rol se conserva.
      setForm((f) => ({ fullName: '', email: '', emailConfirmation: '', role: f.role }));
    } catch (e) {
      // El error del servidor tal cual (correo ya con acceso, límite de
      // invitaciones, sin permiso…); los datos se conservan para corregir.
      setError(errMsg(e));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  const resultInfo = result ? emailStatusInfo(result.email.status) : null;

  return (
    <div>
      <PageHeader title="Equipo e invitaciones"
        desc="Invita a una persona al panel por correo. Ella crea su propia contraseña desde el enlace; nadie debe pedírsela por chat." />

      {superadminSinTenant && (
        <div className="mb-5 max-w-2xl">
          <Alert tone="info">
            <span className="font-semibold">Elige primero un consultorio</span> en el selector de
            arriba: como superadmin, la invitación se crea en el consultorio elegido y sin elegir
            no se manda nada.
          </Alert>
        </div>
      )}

      {result && resultInfo && (
        <section aria-label="Resultado de la invitación" className="a-surface mb-5 max-w-2xl rounded-3xl p-6">
          <h2 className="flex items-center gap-2 font-serif text-xl">
            {resultInfo.sent
              ? <MailCheck className="a-accent size-5" aria-hidden />
              : <MailWarning className="a-accent size-5" aria-hidden />}
            {resultInfo.sent ? 'Invitación enviada' : 'Invitación creada, envío sin confirmar'}
          </h2>
          <dl className="mt-4 space-y-2 text-sm">
            <div className="flex flex-wrap gap-x-2">
              <dt className="font-semibold">Persona:</dt>
              <dd className="break-words">{result.invitation.fullName} · {INVITABLE_ROLE_LABEL[result.invitation.role] ?? result.invitation.role}</dd>
            </div>
            <div className="flex flex-wrap gap-x-2">
              <dt className="font-semibold">Correo:</dt>
              <dd className="break-all">{result.invitation.email}</dd>
            </div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <dt className="font-semibold">Estado del correo:</dt>
              <dd className="flex flex-wrap items-center gap-2">
                <Badge tone={resultInfo.tone}>{resultInfo.label}</Badge>
                <code className="a-muted text-xs">email.status: {result.email.status}</code>
              </dd>
            </div>
            <div className="flex flex-wrap gap-x-2">
              <dt className="font-semibold">Vencimiento del enlace:</dt>
              <dd>{fmtDateTime(result.invitation.expiresAt)} (72 horas, un solo uso)</dd>
            </div>
          </dl>
          <p className="a-muted mt-3 text-sm leading-relaxed">{resultInfo.detail}</p>
          <Button size="sm" variant="outline" className="mt-4"
            onClick={() => { setResult(null); nameRef.current?.focus(); }}>
            Invitar a otra persona
          </Button>
        </section>
      )}

      <form onSubmit={(e) => void submit(e)} noValidate className="a-surface max-w-2xl rounded-3xl p-6">
        <h2 className="flex items-center gap-2 font-serif text-xl">
          <UserPlus className="a-accent size-5" aria-hidden /> Nueva invitación
        </h2>
        <p className="a-muted mt-2 text-sm leading-relaxed">
          El enlace vence en 72 horas y solo funciona una vez. Si esa persona ya tenía una
          invitación pendiente, enviar esta la revoca y solo vale la nueva.
        </p>

        {error && <div className="mt-4"><Alert tone="error">{error}</Alert></div>}

        <div className="mt-5 space-y-4">
          <div>
            <Label htmlFor="equipo-nombre">Nombre completo <span aria-hidden>*</span><span className="sr-only">(obligatorio)</span></Label>
            <Input id="equipo-nombre" ref={nameRef} required autoComplete="off" maxLength={120}
              value={form.fullName} onChange={(e) => update({ fullName: e.target.value })}
              aria-invalid={!!errors.fullName || undefined}
              aria-describedby={errors.fullName ? 'equipo-nombre-error' : undefined}
              placeholder="Ej. Dra. Nombre Apellido" />
            {errors.fullName && <p id="equipo-nombre-error" role="alert" className="mt-1 text-sm font-semibold text-red-700 dark:text-red-300">{errors.fullName}</p>}
          </div>
          <div>
            <Label htmlFor="equipo-correo">Correo de la persona <span aria-hidden>*</span><span className="sr-only">(obligatorio)</span></Label>
            <Input id="equipo-correo" ref={emailRef} required type="email" inputMode="email"
              autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={254}
              value={form.email} onChange={(e) => update({ email: e.target.value })}
              aria-invalid={!!errors.email || undefined}
              aria-describedby={errors.email ? 'equipo-correo-error' : undefined}
              placeholder="nombre@ejemplo.com" />
            {errors.email && <p id="equipo-correo-error" role="alert" className="mt-1 text-sm font-semibold text-red-700 dark:text-red-300">{errors.email}</p>}
          </div>
          <div>
            <Label htmlFor="equipo-correo-confirmar">Confirma el correo <span aria-hidden>*</span><span className="sr-only">(obligatorio)</span></Label>
            <Input id="equipo-correo-confirmar" ref={confirmRef} required type="email" inputMode="email"
              autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={254}
              value={form.emailConfirmation} onChange={(e) => update({ emailConfirmation: e.target.value })}
              aria-invalid={!!errors.emailConfirmation || undefined}
              aria-describedby={errors.emailConfirmation ? 'equipo-correo-confirmar-error' : 'equipo-correo-confirmar-ayuda'}
              placeholder="Repite el mismo correo" />
            {errors.emailConfirmation
              ? <p id="equipo-correo-confirmar-error" role="alert" className="mt-1 text-sm font-semibold text-red-700 dark:text-red-300">{errors.emailConfirmation}</p>
              : <p id="equipo-correo-confirmar-ayuda" className="a-muted mt-1 text-sm">Escríbelo otra vez: el enlace de acceso se manda a esa dirección.</p>}
          </div>
          <div>
            <Label htmlFor="equipo-rol">Rol en el panel</Label>
            <Select id="equipo-rol" ref={roleRef} value={form.role}
              onChange={(e) => update({ role: e.target.value as InvitableRole })}
              aria-invalid={!!errors.role || undefined}
              aria-describedby={errors.role ? 'equipo-rol-error' : 'equipo-rol-ayuda'}>
              {roles.map((r) => <option key={r} value={r}>{INVITABLE_ROLE_LABEL[r]}</option>)}
            </Select>
            {errors.role
              ? <p id="equipo-rol-error" role="alert" className="mt-1 text-sm font-semibold text-red-700 dark:text-red-300">{errors.role}</p>
              : <p id="equipo-rol-ayuda" className="a-muted mt-1 text-sm">{INVITABLE_ROLE_HELP[form.role]}</p>}
          </div>
        </div>

        <p className="a-muted mt-5 flex items-start gap-2 text-sm leading-relaxed">
          <ShieldCheck className="a-accent mt-0.5 size-4 shrink-0" aria-hidden />
          La persona elige su contraseña en el enlace del correo. Nunca le pidas la contraseña
          por chat ni la crees por ella.
        </p>
        <Button type="submit" className="mt-5 w-full sm:w-auto" loading={busy} disabled={superadminSinTenant}>
          Enviar invitación
        </Button>
      </form>
    </div>
  );
}
