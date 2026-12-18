// Contrato UI invitaciones fase 1 (vista Equipo del panel):
// formulario admin -> POST existente /api/auth/invitations, confirmación
// de correo antes de enviar, y resultado honesto con email.status +
// vencimiento. Sin endpoints nuevos: la página de aceptar invitación
// sigue siendo del Worker y el token/enlace nunca llega a la SPA.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  buildInvitationInput, emailStatusInfo, invitableRolesFor,
  isCreateInvitationResult, validateInvitationForm, type InvitationForm,
} from '../src/admin/views/Invitations';

const read = (rel: string) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const api = read('src/lib/api.ts');
const view = read('src/admin/views/Invitations.tsx');
const shell = read('src/admin/AdminApp.tsx');

const FORM: InvitationForm = {
  fullName: '  Dra.   Prueba  ',
  email: ' Doctora@Example.com ',
  emailConfirmation: 'doctora@example.com',
  role: 'doctor',
};

describe('invitaciones UI: roles por actor (espejo del servidor)', () => {
  it('clinic_admin invita doctor/recepción, nunca clinic_admin', () => {
    expect(invitableRolesFor('clinic_admin')).toEqual(['doctor', 'receptionist']);
  });
  it('solo superadmin puede invitar clinic_admin', () => {
    expect(invitableRolesFor('superadmin')).toContain('clinic_admin');
  });
  it('doctor/recepción no invitan a nadie', () => {
    expect(invitableRolesFor('doctor')).toEqual([]);
    expect(invitableRolesFor('receptionist')).toEqual([]);
  });
  it('validación rechaza clinic_admin invitando clinic_admin aunque la UI lo oculte', () => {
    const errors = validateInvitationForm({ ...FORM, role: 'clinic_admin' }, 'clinic_admin');
    expect(errors.role).toBeTruthy();
    expect(validateInvitationForm({ ...FORM, role: 'clinic_admin' }, 'superadmin')).toEqual({});
  });
});

describe('invitaciones UI: confirmación de correo y forma', () => {
  it('formulario válido con mayúsculas/espacios normalizados no da errores', () => {
    expect(validateInvitationForm(FORM, 'clinic_admin')).toEqual({});
  });
  it('correos que no coinciden bloquean el envío', () => {
    const errors = validateInvitationForm(
      { ...FORM, emailConfirmation: 'otra@example.com' }, 'clinic_admin');
    expect(errors.emailConfirmation).toMatch(/no coinciden/);
  });
  it('confirmación vacía también bloquea', () => {
    const errors = validateInvitationForm({ ...FORM, emailConfirmation: '' }, 'clinic_admin');
    expect(errors.emailConfirmation).toBeTruthy();
  });
  it('correo inválido y nombre corto se avisan en su campo', () => {
    const errors = validateInvitationForm(
      { fullName: 'Al', email: 'no-es-correo', emailConfirmation: 'no-es-correo', role: 'doctor' },
      'clinic_admin');
    expect(errors.fullName).toBeTruthy();
    expect(errors.email).toBeTruthy();
    // Con el correo principal inválido no se duplica el error en la
    // confirmación: primero se corrige el correo.
    expect(errors.emailConfirmation).toBeUndefined();
  });
  it('la vista pide confirmar el correo y no manda si no coincide', () => {
    expect(view).toContain('Confirma el correo');
    expect(view).toContain('equipo-correo-confirmar');
    // submit valida antes de llamar al POST y enfoca el primer error.
    const submit = view.slice(view.indexOf('async function submit'));
    expect(submit.indexOf('validateInvitationForm')).toBeLessThan(submit.indexOf('createInvitation'));
  });
});

describe('invitaciones UI: cuerpo del POST existente', () => {
  it('clinic_admin no manda tenantId (sale de su sesión)', () => {
    expect(buildInvitationInput(FORM, 'clinic_admin', 'tenant-ajeno')).toEqual({
      email: 'doctora@example.com', fullName: 'Dra. Prueba', role: 'doctor',
    });
  });
  it('superadmin manda tenantId en el cuerpo (no viaja por ?tenantId= en /api/auth/*)', () => {
    expect(buildInvitationInput(FORM, 'superadmin', 'ginecologia')).toEqual({
      email: 'doctora@example.com', fullName: 'Dra. Prueba', role: 'doctor',
      tenantId: 'ginecologia',
    });
  });
  it('authApi.createInvitation usa el POST existente, sin endpoint nuevo', () => {
    expect(api).toContain("apiPost<CreateInvitationResult>('/api/auth/invitations', input)");
    expect(view).toContain('authApi.createInvitation');
    // La SPA nunca toca la página del enlace ni su accept (Worker).
    expect(view).not.toContain('/api/auth/invite');
    expect(api).not.toContain('/api/auth/invite');
  });
  it('superadmin sin consultorio elegido no envía nada', () => {
    expect(view).toContain('superadminSinTenant');
    expect(view).toContain('disabled={superadminSinTenant}');
  });
});

describe('invitaciones UI: email.status y vencimiento honestos', () => {
  it("solo 'sent' afirma envío", () => {
    expect(emailStatusInfo('sent').sent).toBe(true);
    for (const status of ['failed', 'test_logged', 'not_configured', 'unknown_maybe_sent', 'lo_que_sea']) {
      expect(emailStatusInfo(status).sent, status).toBe(false);
      expect(emailStatusInfo(status).label, status).not.toMatch(/^Correo enviado$/);
    }
  });
  it('estados sin envío dicen NO enviado y el siguiente paso', () => {
    expect(emailStatusInfo('test_logged').label).toContain('NO enviado');
    expect(emailStatusInfo('not_configured').label).toContain('NO enviado');
    expect(emailStatusInfo('failed').label).toContain('NO enviado');
    expect(emailStatusInfo('test_logged').detail).toMatch(/revoca esta/);
  });
  it('la vista muestra email.status crudo y el vencimiento formateado', () => {
    expect(view).toContain('email.status: {result.email.status}');
    expect(view).toContain('fmtDateTime(result.invitation.expiresAt)');
    expect(view).toContain('Vencimiento del enlace');
    expect(view).toContain('72 horas, un solo uso');
  });
  it('avisa antes de enviar que una nueva invitación revoca la pendiente', () => {
    expect(view).toMatch(/ya tenía una\s+invitación pendiente, enviar esta la revoca/);
  });
  it('respuesta mal formada no se pinta como éxito', () => {
    expect(isCreateInvitationResult(null)).toBe(false);
    expect(isCreateInvitationResult({ ok: true })).toBe(false);
    expect(isCreateInvitationResult({
      invitation: { id: 'i1', email: 'a@b.co', fullName: 'A B', role: 'doctor', tenantId: 't1', expiresAt: '2026-12-20T00:00:00.000Z' },
      email: { status: 'sent', provider: 'resend' },
    })).toBe(true);
    expect(view).toContain('isCreateInvitationResult(r)');
  });
  it('nunca se muestra token ni enlace de invitación en la vista', () => {
    expect(view).not.toMatch(/#token|invite#|token_hash/);
  });
});

describe('invitaciones UI: cableado en el panel', () => {
  it('sección Equipo solo para administración (nav + render)', () => {
    expect(shell).toContain("{ id: 'equipo', label: 'Equipo e invitaciones', icon: UserPlus, adminOnly: true }");
    expect(shell).toContain("{activeView === 'equipo' && isAdmin && <Invitations toast={toastVista} role={user.role} />}");
    expect(shell).toContain("lazyView('equipo', () => import('./views/Invitations'))");
  });
  it('los campos de invitación no disparan «cambios sin guardar»', () => {
    for (const id of ['equipo-nombre', 'equipo-correo', 'equipo-correo-confirmar', 'equipo-rol']) {
      expect(shell, id).toContain(`'${id}'`);
      expect(view, id).toContain(`id="${id}"`);
    }
  });
});
