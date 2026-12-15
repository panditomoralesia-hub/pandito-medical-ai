// QA contacto público — 17 casos (estáticos + adaptador Resend sin red).
// Tombstone de contacto vigente: settings.site presente —vacío, inválido
// o con campos ''/null/espacios— NO resucita teléfono/WhatsApp, correo ni
// Messenger confirmados (ni desde raíz, alias legacy, clinics o FAQ de
// respaldo). El fallback confirmado solo entra con settings.site ausente
// (null/undefined) o API caída (FALLBACK_SITE / payload nulo), y solo en
// tenant demo; otro tenant nunca hereda el contacto del consultorio.
// Datos confirmados por Pandito (2026-12-07):
// - Correo de CONTACTO del consultorio: ginecologiaintegralgto@gmail.com
//   (seed clinics.email + settings.site.email, editable en admin,
//   compartible tal cual). NO es el remitente de Resend:
//   RESEND_FROM_EMAIL debe ser un remitente en dominio propio verificado
//   y hoy no está configurado en ningún archivo del repo. La cuenta de
//   Resend ya está abierta a nombre de Pandito y el dominio
//   recepcionmedica.com ya se compró, pero el subdominio de envío
//   citas.recepcionmedica.com sigue en verificación con el DKIM
//   pendiente de propagación/verificación y sin clave cargada: el
//   adaptador sigue en modo prueba / no configurado y los docs deben
//   decirlo así, sin afirmar dominio
//   verificado, conexión ni envío real.
// - Teléfono/WhatsApp de la Dra. Blanca Carranza autorizado publicar:
//   956 509 1964 (tel:+19565091964 · https://wa.me/19565091964), de
//   McAllen, EE.UU. (+1, nunca +52; confirmado por Pandito), SOLO
//   como contacto visible/directo para atención humana. La automatización
//   sigue siendo solo Messenger (+ correo Resend en modo prueba): sin
//   WhatsApp Cloud API, sin webhook ni canal de notificaciones WhatsApp.
// Seed, admin (SiteEditor), público (data/PublicApp), PHASES y DEPLOY-API
// ya traen el teléfono confirmado y se asertan en estricto. README,
// CONTRACT, INTEGRATIONS-SETUP y KB-FAQ aún pueden venir en estado
// "teléfono pendiente": para esos docs el test está preparado en doble
// estado — o pendiente completo (sin número, sin tel:/wa.me) o confirmado
// completo (número exacto, solo contacto, automatización Messenger, sin
// Cloud API y sin restos de "teléfono por confirmar" en pendientes).
// Un estado a medias (número publicado pero listado como pendiente, u
// otro número) falla en ambos casos.
// Sin datos de la página descartada (username redactado en docs, correo
// de otra cuenta ausente).
import { describe, it, expect, vi, afterEach } from 'vitest';
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join, relative, extname } from 'node:path';
import { isResendConfigured, sendEmail } from '../worker/integrations/resend';
import type { IntegrationEnv } from '../worker/integrations/types';
import {
  CONFIRMED_EMAIL as DATA_CONFIRMED_EMAIL,
  CONFIRMED_MESSENGER_URL as DATA_CONFIRMED_MESSENGER_URL,
  CONFIRMED_PHONE as DATA_CONFIRMED_PHONE,
  FALLBACK_SITE,
  normalizePhone,
  normalizeSite,
  phoneHref,
  whatsappHref,
} from '../src/public/data';
import type { PublicSite } from '../src/lib/api';
import { publicContactFields } from '../worker/routes/public';

const ROOT = process.cwd();
const CONTACT_EMAIL = 'ginecologiaintegralgto@gmail.com';
const CONFIRMED_PHONE = '956 509 1964';
const CONFIRMED_INTL = '19565091964';
const TEL_HREF = `tel:+${CONFIRMED_INTL}`;
const WA_HREF = `https://wa.me/${CONFIRMED_INTL}`;
// Teléfono con separadores (462 123 4567 / +52 ... / +1 956 ...). No
// casa page_id (16 dígitos pegados) ni precios/horarios. Un +52 sobre
// el confirmado daría dígitos 529565091964 != CONFIRMED_INTL y falla.
const PHONE_RE = /(?:\+(?:52|1)[\s.-]?)?\b\d{3}[\s.-]\d{3,4}[\s.-]\d{4}\b/g;
// Enlaces tel:/wa.me/api.whatsapp con dígitos pegados.
const LINK_PHONE_RE = /(?:tel:\+?|wa\.me\/|api\.whatsapp\.com\/[^\s"'`)]*?phone=)(\d{10,15})/g;
// Únicos otros teléfonos con formato permitidos: ficticios demo
// etiquetados (pacientes/placeholder 462 000 0000–0005).
const DEMO_PHONE_RE = /^462 000 000[0-5]$/;

const read = (rel: string): string => {
  const p = join(ROOT, rel);
  expect(existsSync(p), `Falta ${rel}`).toBe(true);
  return readFileSync(p, 'utf8');
};
// Docs envueltos a ~72 columnas: una frase partida por un salto de línea
// ("sigue en modo\nprueba:") es la misma afirmación. Las aserciones de
// prosa corren sobre texto aplanado para no fallar por el wrap (falso
// positivo) sin aflojar el contenido exigido.
const flat = (s: string): string => s.replace(/\s+/g, ' ');
const readFlat = (rel: string): string => flat(read(rel));
/** Conceptos exigidos cerca de alguna aparición del ancla (docs que se
 *  redactan en paralelo cambian la frase, no el contenido exigido). */
function expectNear(name: string, doc: string, anchor: string, patterns: RegExp[], window = 420): void {
  const flatDoc = flat(doc);
  const starts = [...flatDoc.matchAll(new RegExp(anchor.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'))]
    .map((m) => m.index ?? 0);
  expect(starts.length, `${name}: falta el ancla ${anchor}`).toBeGreaterThan(0);
  for (const re of patterns) {
    const ok = starts.some((i) => re.test(flatDoc.slice(Math.max(0, i - 120), i + window)));
    expect(ok, `${name}: cerca de ${anchor} debe decir ${re}`).toBe(true);
  }
}

const seed = read('migrations/seed-demo.sql');
const siteEditor = read('src/admin/views/SiteEditor.tsx');
const system = read('src/admin/views/System.tsx');
const dataTs = read('src/public/data.ts');
const publicApp = read('src/public/PublicApp.tsx');
const resendTs = read('worker/integrations/resend.ts');
const wrangler = read('wrangler.jsonc');
const readme = readFlat('README.md');
const contract = readFlat('CONTRACT.md');
const integrationsDoc = readFlat('docs/INTEGRATIONS-SETUP.md');
const phasesDoc = readFlat('docs/PHASES.md');
const kbDoc = readFlat('docs/KB-FAQ.md');
const deployApiDoc = readFlat('docs/DEPLOY-API.md');

/** settings.site del seed, parseado como JSON real (no solo substring). */
function seedSite(): Record<string, unknown> {
  const start = seed.indexOf("('tenant-demo', 'site', '{");
  expect(start, 'seed: falta el INSERT de settings.site').toBeGreaterThanOrEqual(0);
  const jsonStart = seed.indexOf('{', start);
  const end = seed.indexOf("\n}', 1)", jsonStart);
  expect(end, 'seed: settings.site no cierra como JSON').toBeGreaterThan(jsonStart);
  return JSON.parse(seed.slice(jsonStart, end + 2)) as Record<string, unknown>;
}

/** Archivos del repo donde podría colarse una asignación de remitente. */
function repoFiles(dir = ROOT, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (['node_modules', 'dist', '.git', '.wrangler', 'tests'].includes(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) repoFiles(p, out);
    else if (['.ts', '.tsx', '.md', '.sql', '.jsonc', '.json', '.html', '.mjs', '.yml', '.yaml', '.toml'].includes(extname(name))) {
      if (name !== 'package-lock.json') out.push(p);
    }
  }
  return out;
}
const repo = repoFiles().map((p) => ({ rel: relative(ROOT, p), text: readFileSync(p, 'utf8') }));

/**
 * Todo teléfono con formato y todo tel:/wa.me de una superficie debe ser
 * el autorizado (o un ficticio demo etiquetado): ningún otro número del
 * consultorio, venga de donde venga.
 */
function expectOnlyAuthorizedPhones(name: string, text: string): void {
  for (const p of text.match(PHONE_RE) ?? []) {
    const digits = p.replace(/\D/g, '');
    // Únicas excepciones, acotadas a fixtures de RECHAZO/redacción en
    // comentarios: números de ejemplo que el código siguiente debe
    // borrar (redactDetail en messenger.ts) o rechazar como id de
    // auditoría (isSafeBookingAuditId en appointments.ts). Cada uno solo
    // pasa si es esa aparición única, en ese archivo, en esa línea de
    // comentario exacta y con su guarda presente; el mismo número en
    // cualquier otro archivo, línea o contexto (o sin la guarda) sigue
    // fallando como no autorizado.
    const rejectionFixtures: Array<{
      file: string; phone: string; comment: string; guards: string[];
    }> = [
      {
        file: 'worker/integrations/messenger.ts',
        phone: '+52 477 123 4567',
        comment: '// +52 477 123 4567, PSID con espacios): 10+ dígitos en total.',
        guards: [".replace(/\\+?\\d(?:[\\s().-]*\\d){9,}/g, '[número redactado]')"],
      },
      {
        file: 'worker/booking/appointments.ts',
        phone: '477-111-2233',
        comment: '// Un teléfono pelado o con separadores (477-111-2233, MX',
        guards: [
          '!/^\\d{7,}$/.test(value)',
          "!(/^[0-9][0-9 .()-]*$/.test(value) && value.replace(/\\D/g, '').length >= 7)",
        ],
      },
    ];
    const isRejectionFixture = rejectionFixtures.some(
      (fx) => name === fx.file
        && p === fx.phone
        && text.split(fx.phone).length - 1 === 1
        && text.split('\n').some((line) => line.trim() === fx.comment)
        && fx.guards.every((g) => text.includes(g)),
    );
    expect(
      digits === CONFIRMED_INTL || digits === '9565091964' || DEMO_PHONE_RE.test(p)
        || isRejectionFixture,
      `${name}: teléfono no autorizado: ${p}`,
    ).toBe(true);
  }
  for (const m of text.matchAll(LINK_PHONE_RE)) {
    expect(m[1], `${name}: enlace tel:/wa.me no autorizado: ${m[0]}`).toBe(CONFIRMED_INTL);
  }
}

/** Restos de "teléfono pendiente" que no pueden convivir con el número publicado. */
function expectNoStalePendingPhone(name: string, rawDoc: string): void {
  const doc = flat(rawDoc);
  expect(doc, `${name}: teléfono sigue como por confirmar`).not.toMatch(
    /teléfono[^.\n]{0,40}por confirmar/i,
  );
  expect(doc, `${name}: teléfono sigue en la lista de por confirmar`).not.toMatch(
    /por confirmar(?:\s+y\s+no\s+inventar)?:[^.\n]{0,80}teléfono/i,
  );
  expect(doc, `${name}: teléfono sigue en pendientes`).not.toMatch(
    /pendientes?[^.]{0,220}teléfono del\s+consultorio/is,
  );
  expect(doc, `${name}: teléfono sigue como dato pendiente`).not.toMatch(
    /-\s*Teléfono del consultorio\./,
  );
  expect(doc, `${name}: checklist de confirmar teléfono sin actualizar`).not.toMatch(
    /confirmar teléfono del consultorio/i,
  );
}

/**
 * Doc con el teléfono confirmado: número exacto, solo contacto visible,
 * automatización solo Messenger y sin WhatsApp Cloud API/automatización.
 */
function expectConfirmedPhoneDoc(name: string, rawDoc: string): void {
  const doc = flat(rawDoc);
  expect(doc, `${name}: falta el teléfono confirmado`).toContain(CONFIRMED_PHONE);
  expectOnlyAuthorizedPhones(name, doc);
  expect(doc, `${name}: debe decir solo contacto visible/directo/manual`).toMatch(
    /solo (como )?contacto (visible|directo|manual|humano)|contacto manual( visible)?|contacto visible|contacto directo/i,
  );
  expect(doc, `${name}: la automatización debe seguir solo por Messenger`).toMatch(
    /automatización[^.]{0,140}Messenger|Messenger[^.]{0,80}automatización|único canal de automatización/i,
  );
  expect(doc, `${name}: sin WhatsApp Cloud API ni automatización WhatsApp`).toMatch(
    /sin (WhatsApp )?Cloud API|no habilita WhatsApp Cloud API|sin automatización( ni integración)? de WhatsApp|sin automatización WhatsApp|WhatsApp[^.]{0,60}no[^.]{0,40}automatización|sin WhatsApp \(automatización\)|WhatsApp como canal (integrado\/)?automatizado queda fuera de alcance/i,
  );
  expectNoStalePendingPhone(name, doc);
}

/**
 * Doble estado preparado para docs que aún no traen el teléfono: o
 * pendiente completo o confirmado completo, nunca a medias.
 */
function expectDocPhoneState(name: string, rawDoc: string): void {
  const doc = flat(rawDoc);
  if (doc.includes(CONFIRMED_PHONE) || doc.includes(CONFIRMED_INTL)) {
    expectConfirmedPhoneDoc(name, doc);
    return;
  }
  // Pendiente: ningún número ni enlace, y declarado pendiente tal cual.
  expect(doc.match(PHONE_RE) ?? [], `${name}: teléfono inventado`).toEqual([]);
  expect([...doc.matchAll(LINK_PHONE_RE)], `${name}: tel:/wa.me sin confirmar`).toEqual([]);
  expect(doc, `${name}: teléfono pendiente debe declararse`).toMatch(
    /teléfono del\s+consultorio|teléfono por confirmar|por confirmar[^.\n]{0,80}teléfono/i,
  );
  expect(doc, `${name}: WhatsApp fuera de alcance mientras no se confirme`).toMatch(
    /sin WhatsApp|WhatsApp queda fuera|no ofrecer WhatsApp|WhatsApp no forma parte/i,
  );
}

afterEach(() => vi.unstubAllGlobals());

describe('QA contacto: correo y teléfono confirmados en seed y settings', () => {
  it('seed clinics: email confirmado, phone = 956 509 1964 autorizado y postal NULL (no inventado)', () => {
    // Columnas ... postal_code, phone, email ... con valores NULL, teléfono, correo.
    expect(seed).toMatch(
      /INSERT OR IGNORE INTO clinics\s*\n\s*\(id, tenant_id, name, slug, address, city, state, postal_code, phone, email, sort_order\)[\s\S]*?'Guanajuato', 'Gto\.', NULL,\s*\n\s*'956 509 1964', 'ginecologiaintegralgto@gmail\.com', 1\)/,
    );
    expect(seed).toMatch(/Teléfono\/WhatsApp confirmado y publicable: 956 509 1964/);
    expect(seed).toMatch(/solo contacto visible humano, sin automatización WhatsApp/);
    expect(seed).toMatch(/CP por confirmar -> NULL/);
    expect(seed).not.toMatch(/Teléfono\/CP por confirmar/);
  });

  it('seed settings.site (JSON): email y teléfono/WhatsApp confirmados con tel:/wa.me exactos, sin pendientes de contacto', () => {
    const site = seedSite();
    expect(site.email).toBe(CONTACT_EMAIL);
    expect(site.phone).toBe(CONFIRMED_PHONE);
    expect(site.whatsapp).toBe(CONFIRMED_PHONE);
    expect(site.phoneUrl).toBe(TEL_HREF);
    expect(site.whatsappUrl).toBe(WA_HREF);
    const note = String(site.contactNote);
    expect(note).toMatch(/solo como contacto visible/);
    expect(note).toMatch(/automatización es solo por Messenger/);
    expect(note).toMatch(/sin WhatsApp Cloud API/);
    // El correo sigue sin ser envío automático: dominio Resend verificado, sin clave/remitente.
    expect(note).toMatch(/dominio verificado pero aún sin clave ni remitente/);
    expect(note).toMatch(/no se promete confirmación ni recordatorio por correo/);
    const pending = site.pendingConfirmation as string[];
    expect(pending).not.toContain('teléfono');
    expect(pending).not.toContain('correo');
    expect(String(site.disclaimer)).toContain(CONFIRMED_PHONE);
    expect(String(site.disclaimer)).not.toMatch(/teléfono[^.]*por confirmar/i);
    expect(String(site.disclaimer)).not.toMatch(/correo[^.]*por confirmar/i);
  });

  it('seed: los parches para DBs ya sembradas solo rellenan email/phone si siguen NULL y no tocan Resend', () => {
    expect(seed).toMatch(
      /UPDATE clinics SET email = 'ginecologiaintegralgto@gmail\.com'\s*\n\s*WHERE id = 'clinic-demo' AND email IS NULL;/,
    );
    expect(seed).toMatch(/Correo de contacto confirmado en DBs ya sembradas[\s\S]{0,120}No toca Resend/);
    expect(seed).toMatch(
      /UPDATE clinics SET phone = '956 509 1964'\s*\n\s*WHERE id = 'clinic-demo' AND phone IS NULL;/,
    );
    expect(seed).toMatch(/Teléfono\/WhatsApp confirmado en DBs ya sembradas[\s\S]{0,160}Solo contacto visible/);
    expect(seed).not.toMatch(/RESEND_FROM_EMAIL/);
  });

  it('seed KB + reglas IA: comparten correo y teléfono confirmados, solo contacto visible y automatización Messenger', () => {
    const kb = seed.slice(seed.indexOf("'kb-telefono-correo'"), seed.indexOf("'kb-hablar-con-persona'"));
    expect(kb).toContain(`Nuestro correo de contacto es ${CONTACT_EMAIL}`);
    expect(kb).toContain(CONFIRMED_PHONE);
    expect(kb).toContain(TEL_HREF);
    expect(kb).toContain(WA_HREF);
    expect(kb).toMatch(/solo contacto visible para atención humana/);
    expect(kb).toMatch(/automatización sigue solo por Messenger/);
    expect(kb).toMatch(/sin WhatsApp Cloud API/);
    expect(kb).toMatch(/no remitente automático/);
    expect(kb).toMatch(/Resend con dominio verificado pero sin clave ni remitente/);
    expect(kb).not.toMatch(/Todavía no tengo confirmado un teléfono/);
    expectOnlyAuthorizedPhones('seed KB contacto', kb);
    // Reglas del asistente (ai-settings): correo y teléfono compartibles,
    // sin inventar el resto ni prometer envíos por correo en modo prueba.
    expect(seed).toContain(`Correo de contacto confirmado: ${CONTACT_EMAIL}`);
    expect(seed).toMatch(
      /Teléfono\/WhatsApp confirmado y publicable de la Dra\. Blanca Carranza: 956 509 1964 \(tel:\+19565091964 · https:\/\/wa\.me\/19565091964\), solo como contacto visible/,
    );
    expect(seed).toMatch(/Cédula confirmada de la Dra\. Blanca Carranza Sánchez[^"]*Céd\. Prof\. 979408, Céd\. Esp\. 3273113, SSG 7413/);
    expect(seed).toMatch(/NO inventes formas de pago/);
    expect(seed).toMatch(/Canal de automatización: solo Messenger/);
    expect(seed).toMatch(/Sin WhatsApp Cloud API ni canal de notificaciones por WhatsApp/);
    expect(seed).toMatch(/no es remitente de correos automáticos/);
  });

  it('settings en admin (SiteEditor): CONTACT_EMAIL y CONTACT_PHONE confirmados, relleno solo si nunca se guardó (tombstone)', () => {
    expect(siteEditor).toContain(`const CONTACT_EMAIL = '${CONTACT_EMAIL}';`);
    expect(siteEditor).toContain(`const CONTACT_PHONE = '${CONFIRMED_PHONE}';`);
    expect(siteEditor).toMatch(/phone: CONTACT_PHONE, email: CONTACT_EMAIL,/);
    // Tombstone: el default solo entra si la clave nunca se guardó
    // (undefined). Si administración dejó '' y guardó, no resucita al
    // recargar; el relleno anterior por vacío/espacios ya no debe existir.
    expect(siteEditor).toContain(
      'if (data.site?.email === undefined) merged.email = CONTACT_EMAIL;',
    );
    expect(siteEditor).toContain(
      'if (data.site?.phone === undefined) merged.phone = CONTACT_PHONE;',
    );
    expect(siteEditor).not.toMatch(/if \(!String\(merged\.(?:email|phone) \?\? ''\)\.trim\(\)\)/);
    expect(siteEditor).toMatch(/Teléfono\/WhatsApp público autorizado/);
    expect(siteEditor).toMatch(/solo contacto visible, la automatización sigue por Messenger, sin WhatsApp Cloud API/);
    expect(siteEditor).toMatch(/Por confirmar: cédula\./);
    expect(siteEditor).not.toMatch(/cédula y teléfono por confirmar/i);
    expect(siteEditor).not.toMatch(/correo por confirmar/i);
    expect(siteEditor).not.toMatch(/Por confirmar \(sin tel\. público\)/);
    expectOnlyAuthorizedPhones('SiteEditor', siteEditor);
  });

  it('admin aclara que el correo de contacto no es el remitente de Resend (SiteEditor + System)', () => {
    expect(siteEditor).toMatch(/NO es remitente de Resend hasta verificar un dominio propio/);
    expect(siteEditor).toMatch(/No es el remitente de Resend/);
    expect(system).toContain(CONTACT_EMAIL);
    expect(system).toMatch(/no es remitente hasta verificar un dominio propio en Resend/);
    expect(system).toMatch(/no es el remitente de Resend/);
    expectOnlyAuthorizedPhones('System', system);
  });

  it('público: teléfono/WhatsApp confirmado con tel:/wa.me exactos, solo contacto visible y sin resucitar clinics', () => {
    // Funciones reales de data.ts, no solo texto.
    expect(DATA_CONFIRMED_PHONE).toBe(CONFIRMED_PHONE);
    expect(phoneHref(CONFIRMED_PHONE)).toBe(TEL_HREF);
    expect(whatsappHref(CONFIRMED_PHONE)).toBe(WA_HREF);
    expect(normalizePhone('')).toBe(CONFIRMED_PHONE);
    // Sin fallback (tombstone): el helper no resucita el confirmado.
    expect(normalizePhone('', '')).toBe('');
    expect(normalizePhone(CONFIRMED_INTL)).toBe(CONFIRMED_PHONE);
    // McAllen, EE.UU.: +1 en tel:/wa.me desde cualquier forma del
    // confirmado (display, +1, dígitos), y la forma +52 errónea ya
    // guardada en settings/D1 se corrige al publicar, sin cambiar el
    // display. Otro 10 dígitos sigue siendo MX (+52).
    expect(phoneHref('+1 956 509 1964')).toBe(TEL_HREF);
    expect(whatsappHref(CONFIRMED_INTL)).toBe(WA_HREF);
    expect(normalizePhone('+1 956 509 1964')).toBe(CONFIRMED_PHONE);
    expect(phoneHref('529565091964')).toBe(TEL_HREF);
    expect(whatsappHref('529565091964')).toBe(WA_HREF);
    expect(normalizePhone('529565091964')).toBe(CONFIRMED_PHONE);
    expect(whatsappHref('462 123 4567')).toBe('https://wa.me/524621234567');
    // Servidor (publicContactFields): settings legacy con wa.me/+52
    // erróneo sale corregido a +1; display intacto.
    const legacy = publicContactFields({
      phone: CONFIRMED_PHONE,
      whatsapp: CONFIRMED_PHONE,
      whatsappUrl: 'https://wa.me/529565091964',
    });
    expect(legacy.phone).toBe(CONFIRMED_PHONE);
    expect(legacy.phoneUrl).toBe(TEL_HREF);
    expect(legacy.whatsapp).toBe(CONFIRMED_PHONE);
    expect(legacy.whatsappUrl).toBe(WA_HREF);
    const soloWa = publicContactFields({ whatsappUrl: WA_HREF });
    expect(soloWa.whatsapp).toBe(CONFIRMED_PHONE);
    expect(soloWa.whatsappUrl).toBe(WA_HREF);
    const norm = normalizeSite(FALLBACK_SITE);
    expect(norm.phone).toBe(CONFIRMED_PHONE);
    expect(norm.whatsapp).toBe(CONFIRMED_PHONE);
    expect(norm.email).toBe(CONTACT_EMAIL);
    expect(phoneHref(norm.phone)).toBe(TEL_HREF);
    expect(whatsappHref(norm.whatsapp)).toBe(WA_HREF);
    // Contacto desde settings.site (editable), no desde clinics demo:
    // cada campo se resuelve en contact* y eso es lo que se publica.
    expect(dataTs).toMatch(/const contactPhone = validPhoneDisplay\(phoneCandidate\.value\)\s*\|\| \(confirmedContactFallback && !rootContactPresent && !phoneCandidate\.present\s*\? CONFIRMED_PHONE : ''\);/);
    expect(dataTs).toMatch(/const contactWhatsapp = validPhoneDisplay\(whatsappCandidate\.value\)\s*\|\| \(confirmedContactFallback && !rootContactPresent && !whatsappCandidate\.present\s*\? CONFIRMED_PHONE : ''\);/);
    expect(dataTs).toMatch(/phone: contactPhone,\s*\n\s*whatsapp: contactWhatsapp,\s*\n\s*email: contactEmail,/);
    expect(dataTs).toMatch(/messengerUrl: contactMessengerUrl,/);
    // Fallback confirmado SOLO con settings.site ausente en tenant demo
    // (es contacto del consultorio de la Dra. Blanca, no de cualquier
    // tenant SaaS): settings presente vacío/inválido es tombstone y no
    // resucita correo, Messenger ni teléfono/WhatsApp.
    expect(DATA_CONFIRMED_EMAIL).toBe(CONTACT_EMAIL);
    expect(DATA_CONFIRMED_MESSENGER_URL).toBe('https://m.me/1121622451045438');
    expect(dataTs).toMatch(/const settingsAbsent = siteInput === undefined \|\| siteInput === null;/);
    expect(dataTs).toMatch(/const confirmedContactFallback = tenantSlug === 'demo' && settingsAbsent;/);
    expect(dataTs).toMatch(/const contactEmail = EMAIL_RE\.test\(emailValue\) \? emailValue\s*: confirmedContactFallback && !emailCandidate\.present \? CONFIRMED_EMAIL : '';/);
    expect(dataTs).toMatch(/const contactMessengerUrl = safeHttpsUrl\(messengerCandidate\.value\)\s*\|\| \(confirmedContactFallback && !messengerCandidate\.present\s*\? CONFIRMED_MESSENGER_URL : ''\);/);
    expect(norm.email).toBe(CONTACT_EMAIL);
    expect(norm.messengerUrl).toBe('https://m.me/1121622451045438');
    expect(dataTs).not.toMatch(/phone:\s*str\([^)]*c0|email:\s*str\([^)]*c0/);
    const fallback = dataTs.slice(dataTs.indexOf('export const FALLBACK_SITE'), dataTs.indexOf('export const DAY_NAMES'));
    expect(fallback).toMatch(/phone: CONFIRMED_PHONE, whatsapp: CONFIRMED_PHONE,/);
    expect(fallback).toContain(CONFIRMED_PHONE);
    expect(fallback).not.toMatch(/FOTOGRAFOOSCARMORALES/i);
    // Solo contacto visible: automatización por Messenger/correo, sin
    // canal de notificaciones ni recordatorios por WhatsApp.
    expect(dataTs).toMatch(/SOLO contacto visible: la automatización sigue\s*\n\/\/ por Messenger\/correo, sin canal de notificaciones por WhatsApp/);
    expect(dataTs).toMatch(/son solo contacto directo, no un canal de recordatorios/);
    expectOnlyAuthorizedPhones('data.ts', dataTs);
  });

  it('público: settings presente vacío/inválido no resucita contacto (tombstone); fallback confirmado solo sin settings.site en demo', () => {
    const payload = (site: unknown, slug = 'demo'): PublicSite => ({
      tenant: { id: `tenant-${slug}`, slug, name: slug === 'demo' ? 'Ginecología Integral Gto' : 'Otro consultorio' },
      settings: { site, faq: null, privacy: null },
      services: [], clinics: [], doctors: [], businessHours: [],
    } as unknown as PublicSite);
    const expectNoContact = (norm: ReturnType<typeof normalizeSite>, label: string): void => {
      expect(norm.email, `${label}: correo no resucita`).toBe('');
      expect(norm.messengerUrl, `${label}: Messenger no resucita`).toBe('');
      expect(norm.phone, `${label}: teléfono no resucita`).toBe('');
      expect(norm.whatsapp, `${label}: WhatsApp no resucita`).toBe('');
      // La FAQ de respaldo tampoco resucita el contacto quitado.
      const faqText = norm.faq.map((f) => `${f.question} ${f.answer}`).join('\n');
      expect(faqText, `${label}: FAQ sin teléfono confirmado`).not.toContain(CONFIRMED_PHONE);
      expect(faqText, `${label}: FAQ sin correo confirmado`).not.toContain(CONTACT_EMAIL);
      expect(faqText, `${label}: FAQ sin Messenger confirmado`).not.toContain('m.me/1121622451045438');
    };
    // Settings presente vacío (objeto o JSON '{}'): tombstone deliberado,
    // el contacto confirmado NO reaparece aunque el tenant sea demo.
    expectNoContact(normalizeSite(payload({})), 'settings {}');
    expectNoContact(normalizeSite(payload('{}')), "settings '{}'");
    // Settings presente sin claves de contacto tampoco cae al confirmado:
    // el fallback es por settings.site ausente, no por campo ausente.
    expectNoContact(normalizeSite(payload({ clinicName: 'Ginecología Integral Gto' })), 'settings sin contacto');
    // Settings presente pero inválido (string no-JSON/vacío, JSON que no es
    // objeto, arreglo, número, booleano): presente al fin, no es ausencia
    // y no habilita el fallback confirmado ni en demo.
    for (const badSettings of ['', '   ', 'no-json', '[]', '123', '"texto"', [], 123, true]) {
      expectNoContact(
        normalizeSite(payload(badSettings)),
        `settings presente inválido: ${JSON.stringify(badSettings)}`,
      );
    }
    // Tombstone total explícito: los cuatro campos quitados en el editor
    // ('' / null / espacios) quedan vacíos, sin resurrección cruzada.
    for (const tombstone of ['', null, '   ']) {
      expectNoContact(normalizeSite(payload({
        email: tombstone, phone: tombstone, whatsapp: tombstone, messengerUrl: tombstone,
      })), `tombstone total: ${JSON.stringify(tombstone)}`);
    }
    // Ni la raíz de GET /site ni clinics[] resucitan un tombstone de
    // settings: manda settings.site por campo.
    const rootResurrect = {
      ...payload({ email: '', phone: '', whatsapp: null, messengerUrl: '' }),
      phone: CONFIRMED_PHONE,
      whatsapp: CONFIRMED_PHONE,
      clinics: [{
        id: 'clinic-demo', name: 'Ginecología Integral Gto',
        phone: CONFIRMED_PHONE, email: CONTACT_EMAIL,
      }],
    } as unknown as PublicSite;
    expectNoContact(normalizeSite(rootResurrect), 'tombstone vs raíz/clinics');
    // Alias legacy tampoco resucitan si la clave canónica está presente
    // vacía: whatsapp '' manda sobre whatsappPhone y messengerUrl ''
    // sobre messenger_url.
    expectNoContact(normalizeSite(payload({
      whatsapp: '', whatsappPhone: CONFIRMED_PHONE,
      messengerUrl: '', messenger_url: 'https://m.me/1121622451045438',
    })), 'tombstone vs alias legacy');
    // Correo presente inválido o esquema inyectado: no se publica ni se
    // sustituye por el confirmado (tombstone del campo).
    for (const bad of ['', '   ', null, 'no-es-correo', 'javascript:alert(1)', 'a@b', 'x@y.z']) {
      // Ni el correo ni ningún otro campo resucita el confirmado.
      expectNoContact(normalizeSite(payload({ email: bad })), `correo inválido: ${String(bad)}`);
    }
    // Teléfono/WhatsApp presentes inválidos: quedan vacíos, sin cruce
    // entre campos y sin resucitar el confirmado.
    for (const bad of ['', '   ', null, '123', 'abc', 'llama al 956 509 1964']) {
      expectNoContact(
        normalizeSite(payload({ phone: bad, whatsapp: bad })),
        `teléfono/WhatsApp inválido: ${String(bad)}`,
      );
    }
    // Messenger inseguro (javascript/data/http/protocol-relative): se
    // rechaza y queda vacío; nunca otra página ni la correcta resucitada.
    for (const bad of [
      'javascript:alert(1)',
      'data:text/html;base64,AAAA',
      'http://m.me/1121622451045438',
      '//m.me/1121622451045438',
      '',
      null,
    ]) {
      expectNoContact(
        normalizeSite(payload({ messengerUrl: bad })),
        `messenger inseguro: ${String(bad)}`,
      );
    }
    // Contacto explícito válido en settings presente se respeta tal cual,
    // con tel:/wa.me exactos del número confirmado cuando ese es el dato.
    const explicit = normalizeSite(payload({
      email: CONTACT_EMAIL,
      phone: CONFIRMED_PHONE,
      whatsapp: CONFIRMED_INTL,
      messengerUrl: 'https://m.me/1121622451045438',
    }));
    expect(explicit.email).toBe(CONTACT_EMAIL);
    expect(explicit.messengerUrl).toBe('https://m.me/1121622451045438');
    expect(explicit.phone).toBe(CONFIRMED_PHONE);
    expect(explicit.whatsapp).toBe(CONFIRMED_PHONE);
    expect(phoneHref(explicit.phone)).toBe(TEL_HREF);
    expect(whatsappHref(explicit.whatsapp)).toBe(WA_HREF);
    // Un solo campo explícito no resucita los demás (sin cruce ni fallback
    // parcial con settings presente).
    const onlyEmail = normalizeSite(payload({ email: CONTACT_EMAIL }));
    expect(onlyEmail.email).toBe(CONTACT_EMAIL);
    expect(onlyEmail.phone).toBe('');
    expect(onlyEmail.whatsapp).toBe('');
    expect(onlyEmail.messengerUrl).toBe('');
    const onlyPhone = normalizeSite(payload({ phone: CONFIRMED_PHONE }));
    expect(onlyPhone.phone).toBe(CONFIRMED_PHONE);
    expect(phoneHref(onlyPhone.phone)).toBe(TEL_HREF);
    expect(onlyPhone.whatsapp).toBe('');
    expect(onlyPhone.email).toBe('');
    expect(onlyPhone.messengerUrl).toBe('');
    // Fallback confirmado: SOLO settings.site ausente (null/undefined) en
    // tenant demo. Ahí sí, contacto completo con tel:/wa.me exactos y la
    // página correcta única.
    for (const absent of [null, undefined]) {
      const norm = normalizeSite(payload(absent));
      expect(norm.email, `settings.site ${String(absent)} en demo: correo confirmado`).toBe(CONTACT_EMAIL);
      expect(norm.messengerUrl, `settings.site ${String(absent)} en demo: Messenger confirmado`)
        .toBe('https://m.me/1121622451045438');
      expect(norm.phone, `settings.site ${String(absent)} en demo: teléfono confirmado`).toBe(CONFIRMED_PHONE);
      expect(norm.whatsapp, `settings.site ${String(absent)} en demo: WhatsApp confirmado`).toBe(CONFIRMED_PHONE);
      expect(phoneHref(norm.phone)).toBe(TEL_HREF);
      expect(whatsappHref(norm.whatsapp)).toBe(WA_HREF);
    }
    // API caída: payload nulo (tenant demo por defecto) y FALLBACK_SITE
    // exhiben el contacto confirmado completo; es la otra única vía del
    // fallback, además de settings.site ausente en demo.
    for (const [label, norm] of [
      ['API caída: normalizeSite(null)', normalizeSite(null)],
      ['API caída: FALLBACK_SITE', normalizeSite(FALLBACK_SITE)],
    ] as const) {
      expect(norm.tenantSlug, `${label}: tenant demo`).toBe('demo');
      expect(norm.email, `${label}: correo confirmado`).toBe(CONTACT_EMAIL);
      expect(norm.messengerUrl, `${label}: Messenger confirmado`).toBe('https://m.me/1121622451045438');
      expect(norm.phone, `${label}: teléfono confirmado`).toBe(CONFIRMED_PHONE);
      expect(norm.whatsapp, `${label}: WhatsApp confirmado`).toBe(CONFIRMED_PHONE);
      expect(phoneHref(norm.phone)).toBe(TEL_HREF);
      expect(whatsappHref(norm.whatsapp)).toBe(WA_HREF);
    }
    // Y en la UI la caída solo usa FALLBACK_SITE si el tenant es demo;
    // otro tenant cae a página genérica con settings.site null (sin
    // contacto ajeno, asertado abajo) y apiDown encendido.
    expect(publicApp).toMatch(
      /setSite\(normalizeSite\(tenant === 'demo' \? FALLBACK_SITE : \{\s*\n\s*tenant: \{ id: '', slug: tenant \}, settings: \{ site: null, faq: null, privacy: null \},/,
    );
    expect(publicApp).toMatch(/setColors\(FALLBACK_COLORS\); setApiDown\(true\);/);
    // Otro tenant sin settings.site NO hereda el fallback demo.
    for (const absent of [null, undefined]) {
      expectNoContact(normalizeSite(payload(absent, 'otro')), `otro tenant sin settings.site (${String(absent)})`);
    }
    // Mapa inseguro no se publica (queda vacío, sin fallback inventado).
    expect(normalizeSite(payload({ mapUrl: 'javascript:alert(1)' })).mapUrl).toBe('');
    expect(normalizeSite(payload({ mapUrl: 'http://maps.example.com/x' })).mapUrl).toBe('');
    // Contacto demo acotado: otro tenant sin contacto válido NO hereda
    // página, correo ni teléfono/WhatsApp del demo (datos ajenos en un
    // SaaS multiconsultorio). Si esto falla es un rojo real de data.ts,
    // no un falso positivo: no aflojar.
    const otherTenant = {
      ...payload({ messengerUrl: 'javascript:alert(1)', email: 'no-es-correo', phone: '123', whatsapp: 'abc' }),
      tenant: { id: 'tenant-otro', slug: 'otro', name: 'Otro consultorio' },
    } as unknown as PublicSite;
    const other = normalizeSite(otherTenant);
    expect(other.messengerUrl, 'otro tenant: sin página demo').toBe('');
    expect(other.email, 'otro tenant: sin correo demo').toBe('');
    expect(other.phone, 'otro tenant: sin teléfono demo 956 509 1964').toBe('');
    expect(other.whatsapp, 'otro tenant: sin WhatsApp demo 956 509 1964').toBe('');
  });

  it('página correcta única: page_id 1121622451045438 en wrangler/seed/editor y cero m.me de otra página', () => {
    expect(wrangler).toMatch(/"META_PAGE_ID":\s*"1121622451045438"/);
    expect(seed).toContain('"facebookPageId": "1121622451045438"');
    expect(seed).toContain('"messengerUrl": "https://m.me/1121622451045438"');
    expect(siteEditor).toContain("messengerUrl: 'https://m.me/1121622451045438'");
    expect(siteEditor).toContain("facebookPageId: '1121622451045438'");
    // Todo literal m.me/facebook.com en superficies funcionales y docs
    // vigentes es la página correcta; datos de la página descartada
    // (username/correo) ya se exigen en cero en el test de Gmail único.
    for (const f of repo.filter((x) => !x.rel.startsWith('docs/REVIEW'))) {
      for (const m of f.text.matchAll(/(?:m\.me|facebook\.com)\/([A-Za-z0-9._-]+)/g)) {
        expect(m[1], `${f.rel}: enlace a otra página de Facebook`).toBe('1121622451045438');
      }
    }
  });
});

describe('QA contacto: correo confirmado en docs, teléfono confirmado o pendiente completo', () => {
  it('README + CONTRACT: correo de contacto confirmado, no remitente Resend, teléfono en estado completo', () => {
    expect(readme).toContain(`**Correo solo de contacto:** \`${CONTACT_EMAIL}\``);
    expect(readme).toMatch(/puede compartirse como tal; no es un canal de automatización y solo puede ir en el \*\*cuerpo\/contacto\*\* de un correo, \*\*nunca como remitente ni como `reply_to`\*\*/);
    // Resend, estado real vigente: cuenta abierta a nombre de Pandito y
    // dominio recepcionmedica.com comprado, pero el subdominio de envío
    // citas.recepcionmedica.com sigue en verificación con el DKIM
    // pendiente de propagación/verificación y sin clave cargada: modo
    // prueba / no configurado, sin
    // envío real. Comprar el dominio NO es dominio verificado.
    expect(readme).toMatch(
      /cuenta de Resend ya se abrió a nombre de Pandito y el dominio `recepcionmedica\.com` ya se compró, pero el subdominio de envío `citas\.recepcionmedica\.com` sigue en verificación con el \*\*DKIM pendiente de propagación\/verificación\*\* \(modo prueba \/ no configurado\), así que todavía no envía correos reales/,
    );
    expect(readme).toMatch(
      /clave se cargará solo por flujo seguro, nunca por chat ni en el repo/,
    );
    // CONTRACT, mismo estado honesto: cuenta abierta, modo prueba / no
    // configurado, sin envío real ni promesa de confirmación/recordatorio.
    // La verificación pendiente puede venir dicha como «sin clave cargada
    // en el Worker y sin dominio verificado» o ya con el detalle DKIM del
    // README; cualquiera de las dos exige lo anterior, nunca a medias.
    expect(contract).toMatch(/Pandito ya abrió su cuenta de Resend|cuenta abierta/);
    expect(contract).toMatch(/modo prueba \/ no configurado/);
    expect(contract).toMatch(/no es un canal activo ni envía correos reales hoy|no envía correos reales/);
    expect(contract).toMatch(/no se promete confirmación ni recordatorio por correo/);
    expect(
      /sin clave cargada en el Worker y sin dominio verificado/.test(contract)
        || /DKIM pendiente de propagación\/verificación/.test(contract),
      'CONTRACT: Resend debe declarar verificación pendiente (sin dominio verificado o DKIM pendiente)',
    ).toBe(true);
    // Ninguno de los dos docs puede afirmar DKIM/dominio verificado ni
    // Resend conectado/activo mientras siga en modo prueba.
    for (const [name, doc] of [['README', readme], ['CONTRACT', contract]] as const) {
      expect(doc, `${name}: DKIM no puede afirmarse verificado/confirmado/activo`).not.toMatch(
        /DKIM (ya )?(está )?(verificado|confirmado|activo|propagado)/,
      );
      expect(doc, `${name}: subdominio de envío no puede afirmarse verificado`).not.toMatch(
        /citas\.recepcionmedica\.com`? (ya )?(está )?verificado/,
      );
      expect(doc, `${name}: Resend no puede afirmarse conectado/activo`).not.toMatch(
        /Resend (ya )?(está )?(conectado|activo|enviando correos reales)/,
      );
    }
    // CONTRACT (redacción actual): contacto editable, solo contacto, y el
    // único remitente posible es RESEND_FROM_EMAIL de dominio propio.
    // CONTRACT: cerca del correo debe decir editable, solo contacto y
    // nunca remitente ni reply_to; el único remitente es RESEND_FROM_EMAIL
    // de dominio propio verificado.
    expectNear('CONTRACT', contract, CONTACT_EMAIL, [
      /editable en admin/i,
      /solo contacto visible|solo puede ir en el \*\*cuerpo\/contacto\*\*/i,
      /nunca es el remitente ni el `reply_to`|nunca como remitente ni como `reply_to`|no es el remitente/i,
    ]);
    expect(contract).toMatch(/único remitente posible (a futuro )?es `RESEND_FROM_EMAIL` de un dominio propio verificado/);
    // Redacción vigente, más estricta que la anterior: la clave debe ser
    // utilizable, el remitente de dominio propio y tampoco hay envío en
    // demo/contradicción; el no envío se registra test_logged/not_configured.
    expect(contract).toMatch(
      /Sin `RESEND_API_KEY` utilizable, sin remitente válido de dominio propio o en demo\/contradicción, el correo se registra como no enviado \(`test_logged`\/`not_configured`\)/,
    );
    // Teléfono: confirmado completo donde ya esté, pendiente completo si no.
    expectDocPhoneState('README', readme);
    expectDocPhoneState('CONTRACT', contract);
  });

  it('INTEGRATIONS-SETUP + PHASES: correo confirmado compartible, remitente Resend pendiente de dominio', () => {
    for (const [name, doc] of [['INTEGRATIONS-SETUP', integrationsDoc], ['PHASES', phasesDoc]] as const) {
      expect(doc, `${name}: falta el correo confirmado`).toContain(CONTACT_EMAIL);
      expect(doc, `${name}: debe decir que no es remitente Resend`).toMatch(/no\*{0,2} es el remitente de Resend|nunca como remitente ni `reply_to`|nunca remitente ni `reply_to`/);
      // Teléfono: confirmado completo o pendiente completo, nunca a medias.
      expectDocPhoneState(name, doc);
      // Cuenta Resend abierta (Pandito), DKIM/dominio aún sin verificar y
      // sin clave cargada: modo prueba, sin envío real.
      expect(doc, `${name}: cuenta Resend sin clave/dominio, modo prueba`).toMatch(/modo prueba/);
      expect(doc, `${name}: sin RESEND_API_KEY cargada`).toMatch(
        /sin `RESEND_API_KEY` cargada|no hay `RESEND_API_KEY` cargada|clave no está cargada|`RESEND_API_KEY` no está cargada|sin clave Sending (creada\/cargada|creada ni cargada|cargada)/i,
      );
      expect(doc, `${name}: sin dominio verificado`).toMatch(
        /(sin|ni|no hay|falta)[^.]{0,60}dominio verificado|dominio verificado para el remitente|dominio (aún )?no verificado|todavía NO se da por verificado|DKIM (aún )?pendiente/,
      );
    }
    // INTEGRATIONS-SETUP ya trae el detalle DKIM: SPF verificado y DMARC
    // publicado NO verifican el dominio mientras DKIM siga pendiente, y
    // sin clave Sending el adaptador no envía ni está conectado.
    expect(integrationsDoc).toMatch(
      /cuenta abierta a nombre de Pandito; dominio `citas\.recepcionmedica\.com` agregado en Resend/,
    );
    expect(integrationsDoc).toMatch(
      /SPF verificado, DKIM aún pendiente y DMARC publicado\. El dominio todavía NO se da por verificado/,
    );
    expect(integrationsDoc).toMatch(
      /Sin clave Sending creada ni cargada\*\*: `RESEND_API_KEY` no está cargada/,
    );
    expect(integrationsDoc).toMatch(
      /Adaptador en modo prueba: no envía correos reales y no debe afirmarse que Resend está conectado/,
    );
    expect(integrationsDoc).toMatch(/Pandito abrió la cuenta a su nombre/);
    expect(phasesDoc).toMatch(/\*\*Cuenta Resend abierta a nombre de Pandito\*\*/);
    expect(phasesDoc).toMatch(/Adaptador en modo prueba/);
    // PHASES ya trae el teléfono confirmado: se aserta en estricto.
    expectConfirmedPhoneDoc('PHASES', phasesDoc);
    expect(phasesDoc).toMatch(/teléfono autorizado `956 509 1964` con enlaces `wa\.me`\/`tel:` \(contacto manual, no automatización\)/);
    // Redacción sincronizada de PHASES: automatización Messenger +
    // Resend (modo prueba); se acepta también la frase anterior exacta.
    expect(phasesDoc).toMatch(
      /\*\*la automatización (?:sigue solo por Messenger|es solo Messenger \+ Resend)\*\*/,
    );
    // Compartible como contacto; nunca como remitente (redacción actual).
    expect(integrationsDoc).toMatch(/sí pueden darse como contacto, sin prometer atención automatizada por WhatsApp/);
    expect(integrationsDoc).toMatch(/[Nn]unca el Gmail de contacto/);
    expect(integrationsDoc).toMatch(
      new RegExp(`Nunca\\s+\`${CONTACT_EMAIL.replace(/\./g, '\\.')}\` como remitente`),
    );
  });

  it('KB-FAQ: único correo compartible tal cual; teléfono confirmado compartible o pendiente sin inventarlo', () => {
    expect(kbDoc).toContain(`| Correo de contacto | ${CONTACT_EMAIL} |`);
    expect(kbDoc).toMatch(/es el único correo que puede\s+compartirse, tal cual/);
    expect(kbDoc).toMatch(/no\*{0,2} el remitente de Resend/);
    expectDocPhoneState('KB-FAQ', kbDoc);
    if (kbDoc.includes(CONFIRMED_PHONE)) {
      // Confirmado: compartible como contacto visible, sin automatizar WhatsApp.
      expect(kbDoc).toMatch(/956 509 1964/);
      expectNoStalePendingPhone('KB-FAQ', kbDoc);
    } else {
      // Pendiente: prohibido inventarlo y listado como dato por confirmar.
      expect(kbDoc).toMatch(/\*\*No inventar\*\* cédula profesional, teléfono/);
      expect(kbDoc).toMatch(/- Teléfono del consultorio\./);
    }
  });
});

describe('QA contacto: nunca como RESEND_FROM_EMAIL', () => {
  it('wrangler.jsonc: sin RESEND_FROM_EMAIL y sin el correo de contacto en vars', () => {
    expect(wrangler).not.toMatch(/RESEND_FROM_EMAIL/);
    expect(wrangler).not.toContain(CONTACT_EMAIL);
    expect(wrangler).not.toMatch(/@gmail\.com/);
    // Tampoco credenciales de WhatsApp Cloud API: solo contacto visible.
    expect(wrangler).not.toMatch(/WHATSAPP_[A-Z_]+/);
  });

  it('ningún archivo del repo asigna el correo de contacto (ni otro Gmail) a RESEND_FROM_EMAIL', () => {
    // Solo asignaciones reales (env/JSON/TS): RESEND_FROM_EMAIL=<correo>,
    // "RESEND_FROM_EMAIL": "<correo>" o RESEND_FROM_EMAIL: 'Nombre <correo>'.
    // La prosa correcta que menciona ambos en la misma línea (p. ej.
    // PHASES: "falta también RESEND_FROM_EMAIL; correo de contacto
    // confirmado (...), pero no es remitente Resend") NO es asignación.
    const ASSIGN_RE =
      /RESEND_FROM_EMAIL["']?\s*[:=]\s*(?:["'`][^"'`\n]*@|[^\s"'`]*@)/;
    // Y el correo de contacto tras un := en la misma línea, aunque el valor
    // lleve nombre visible sin comillas (RESEND_FROM_EMAIL=Nombre <correo>).
    const CONTACT_ASSIGN_RE = new RegExp(
      `RESEND_FROM_EMAIL["'\`]?\\s*[:=][^\\n]*${CONTACT_EMAIL.replace(/\./g, '\\.')}`,
    );
    const hits: string[] = [];
    for (const f of repo) {
      f.text.split('\n').forEach((line, i) => {
        if (ASSIGN_RE.test(line) || CONTACT_ASSIGN_RE.test(line)) {
          hits.push(`${f.rel}:${i + 1} ${line.trim()}`);
        }
      });
    }
    expect(hits, `El correo de contacto no debe ser remitente Resend:\n${hits.join('\n')}`).toEqual([]);
  });

  it('resend.ts: remitente solo desde env, sin correo hardcodeado y fail-closed sin RESEND_FROM_EMAIL', async () => {
    expect(resendTs).not.toContain(CONTACT_EMAIL);
    expect(resendTs).not.toMatch(/@gmail\.com/);
    // Remitente solo desde env, con type-guard (un valor no-string no
    // revienta ni configura) y tras la puerta parseResendFromEmail que
    // devuelve not_configured sin red si no es dominio propio válido.
    expect(resendTs).toMatch(
      /const from =\s+typeof env\.RESEND_FROM_EMAIL === 'string'\s+\? env\.RESEND_FROM_EMAIL\.trim\(\)\s+: '';/,
    );
    expect(resendTs).toMatch(/if \(!parseResendFromEmail\(env\.RESEND_FROM_EMAIL\)\) \{/);
    const fetchMock = vi.fn(async () => { throw new Error('no debe llamar a la red'); });
    vi.stubGlobal('fetch', fetchMock);
    const env = { RESEND_API_KEY: 'fake-key' } as IntegrationEnv;
    expect(isResendConfigured(env)).toBe(false);
    expect(isResendConfigured({} as IntegrationEnv)).toBe(false);
    // RESEND_FROM_EMAIL no-string (env corrupto) tampoco configura.
    expect(
      isResendConfigured({
        RESEND_API_KEY: 'fake-key',
        RESEND_FROM_EMAIL: 123,
      } as unknown as IntegrationEnv),
    ).toBe(false);
    const result = await sendEmail(env, {
      to: 'paciente@demo.panditomedical.ai', subject: 'QA', text: 'QA',
    });
    expect(result.status).toBe('not_configured');
    expect(fetchMock).not.toHaveBeenCalled();
    // Decisión alineada: el correo de contacto NO va como reply_to
    // (retirado hasta autorización explícita). Resend lo rechaza
    // fail-closed sin red y notifications no pasa replyTo.
    const replyResult = await sendEmail(env, {
      to: 'paciente@demo.panditomedical.ai', subject: 'QA', text: 'QA',
      replyTo: CONTACT_EMAIL,
    });
    expect(replyResult.status).toBe('failed');
    expect(replyResult.detail).not.toContain(CONTACT_EMAIL);
    expect(fetchMock).not.toHaveBeenCalled();
    const notifications = read('worker/integrations/notifications.ts');
    expect(notifications).not.toContain('replyTo,');
    expect(notifications).not.toContain('const replyTo');
    // reply_to no usado en ningún caller: fuera de resend.ts (donde solo
    // existe el tipo + el rechazo fail-closed) ningún código src/worker
    // pasa replyTo: ni arma un payload reply_to:. Comentarios/prosa que
    // dicen "reply_to no se usa" no cuentan.
    const replyHits: string[] = [];
    for (const f of repo.filter((x) => /^(src|worker)\//.test(x.rel) && /\.(ts|tsx)$/.test(x.rel))) {
      f.text.split('\n').forEach((line, i) => {
        if (/^\s*(\/\/|\/\*|\*)/.test(line)) return;
        // Solo posición de clave de objeto/asignación: la prosa en strings
        // ("tampoco se usa como reply_to: reply_to no se usa") no es payload.
        if (/(?:^|[{,]\s*)['"]?reply_to['"]?\s*:|\.\s*reply_to\s*=/.test(line)) {
          replyHits.push(`${f.rel}:${i + 1} payload reply_to`);
        }
        if (f.rel !== 'worker/integrations/resend.ts'
          && (/(?:^|[{,]\s*)replyTo\s*:/.test(line) || /(?:^|[{,]\s*)replyTo\s*[,}]/.test(line))) {
          replyHits.push(`${f.rel}:${i + 1} caller pasa replyTo`);
        }
      });
    }
    expect(replyHits, `reply_to retirado/no usado:\n${replyHits.join('\n')}`).toEqual([]);
  });

  it('únicos Gmail en seed/settings/docs/código: contacto confirmado y dueño; el correo descartado no reaparece', () => {
    const surfaces = repo.filter((f) => !f.rel.startsWith('docs/REVIEW'));
    // Username de la página descartada, partido para no reintroducir el dato.
    const discardedUsername = new RegExp('ginecointegral' + 'delamujer', 'i');
    const gmails = new Set<string>();
    for (const f of surfaces) {
      for (const m of f.text.matchAll(/[A-Za-z0-9._%+-]+@gmail\.com/g)) gmails.add(m[0].toLowerCase());
      expect(f.text, `${f.rel}: correo descartado de otra cuenta`).not.toMatch(/FOTOGRAFOOSCARMORALES/i);
      expect(f.text, `${f.rel}: username de la página descartada`).not.toMatch(discardedUsername);
    }
    // Contacto de la clínica + correo del dueño (setup superadmin/docs Meta).
    expect([...gmails].sort()).toEqual([CONTACT_EMAIL, 'panditomoralesia@gmail.com'].sort());
    // Donde los docs advierten de la otra página, el username va redactado.
    expect(readme).toContain('@[username de otra página, descartado]');
    expect(phasesDoc).toContain('@[username de otra página, descartado]');
  });
});

describe('QA contacto: teléfono autorizado, solo contacto visible', () => {
  it('único número del consultorio en docs/admin/público/seed/repo: 956 509 1964; automatización solo Messenger', () => {
    for (const [name, doc] of [
      ['README', readme], ['CONTRACT', contract], ['INTEGRATIONS-SETUP', integrationsDoc],
      ['PHASES', phasesDoc], ['KB-FAQ', kbDoc], ['DEPLOY-API', deployApiDoc],
      ['SiteEditor', siteEditor], ['System', system], ['data.ts', dataTs],
      ['PublicApp', publicApp],
    ] as const) {
      expectOnlyAuthorizedPhones(name, doc);
    }
    // DEPLOY-API ya trae el teléfono confirmado: estricto, sin Cloud API.
    expectConfirmedPhoneDoc('DEPLOY-API', deployApiDoc);
    expect(deployApiDoc).toMatch(/No habilita WhatsApp Cloud API, webhook ni automatización por WhatsApp/);
    expect(deployApiDoc).toMatch(/automatización de mensajería sigue siendo \*\*solo Messenger\*\*/);
    // Seed: el autorizado + ficticios demo de pacientes, nada más.
    expectOnlyAuthorizedPhones('seed', seed);
    const seedPhones = seed.match(PHONE_RE) ?? [];
    expect(seedPhones.filter((p) => DEMO_PHONE_RE.test(p)).length).toBeGreaterThanOrEqual(5);
    expect(seedPhones).toContain(CONFIRMED_PHONE);
    // Repo completo (fuera de REVIEW histórico): ningún otro número ni
    // credenciales/variables de WhatsApp Cloud API.
    for (const f of repo.filter((x) => !x.rel.startsWith('docs/REVIEW'))) {
      expectOnlyAuthorizedPhones(f.rel, f.text);
      expect(f.text, `${f.rel}: variable WhatsApp Cloud API`).not.toMatch(/WHATSAPP_[A-Z_]+/);
    }
    // Público: tel:/wa.me vía helpers desde settings.site, sin hardcode,
    // y aclarando que es contacto directo (avisos por correo/Messenger).
    expect(publicApp).toMatch(/href=\{phoneHref\(site\.phone\)\}/);
    expect(publicApp).toMatch(/href=\{whatsappHref\(site\.whatsapp\)\}/);
    expect(publicApp).toMatch(/\{site\.email && <a href=\{`mailto:\$\{site\.email\}`\}/);
    expect(publicApp).not.toMatch(/href=\{?["'`]tel:\d/);
    expect(publicApp).not.toMatch(/wa\.me\/\d/);
    // Contacto demo acotado también en UI: como otro tenant sin teléfono
    // recibe phone/whatsapp '' (test de arriba), ningún tel:/wa.me puede
    // renderizarse sin condición en la misma línea (enlace vacío tel:+ /
    // wa.me/ = botón muerto). La condición puede ser {site.phone && <a…}
    // o un ternario/guard equivalente en la línea.
    const bookingFlow = read('src/public/BookingFlow.tsx');
    const deadLinks: string[] = [];
    for (const [name, text] of [['PublicApp', publicApp], ['BookingFlow', bookingFlow]] as const) {
      const lines = text.split('\n');
      lines.forEach((line, i) => {
        for (const field of ['phone', 'whatsapp'] as const) {
          if (!new RegExp(`href=\\{${field === 'phone' ? 'phoneHref' : 'whatsappHref'}\\(site\\.${field}\\)\\}`).test(line)) continue;
          const before = line.slice(0, line.indexOf('href='));
          const prev = lines[i - 1] ?? '';
          // Guard en la misma línea o ternario abierto en la anterior
          // ({site.phone \n ? <li><a href=…): ambos condicionan el enlace.
          const guarded = new RegExp(`site\\.${field}\\s*(&&|\\?)`).test(before)
            || (new RegExp(`site\\.${field}\\s*(&&|\\?)?\\s*$`).test(prev.trim()) && /^\s*\?/.test(line))
            || new RegExp(`site\\.${field}\\s*(&&|\\?)\\s*$`).test(prev.trim());
          if (!guarded) deadLinks.push(`${name}:${i + 1} tel/wa.me sin condición site.${field}`);
        }
      });
    }
    expect(deadLinks, `Enlaces de contacto vacíos en otro tenant:\n${deadLinks.join('\n')}`).toEqual([]);
    // Frase condicional: sin teléfono/WhatsApp (otro tenant) no se afirma
    // contacto directo; con contacto, la automatización sigue correo/Messenger.
    expect(publicApp).toMatch(/\{site\.phone \|\| site\.whatsapp \? 'El teléfono y WhatsApp son contacto directo con el consultorio; la' : 'La'\} confirmación y los recordatorios de tu cita llegan por correo o Messenger/);
  });
});
