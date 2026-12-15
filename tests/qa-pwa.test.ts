// QA PWA (cierre): auditoría estática + comportamiento del service worker
// de la demo. Superficies: index.html, public/manifest.webmanifest,
// public/offline.html y public/sw.js. Sin datos reales de pacientes.
//
// Reglas que se fijan aquí:
//  - Demo honesta: lang es-MX, título/descripción de demo, robots
//    noindex,nofollow, sin canonical ni URL inventada, JSON-LD sin
//    priceValidUntil ni availability, chequeo $1,200 permanente,
//    lun-vie 16:40-20:40, teléfono autorizado 956 509 1964.
//  - Primer paint del admin sin destello: script inline mínimo en <head>
//    que solo actúa en /admin (normalización espejo de App.tsx), con la
//    preferencia guardada o la del sistema, fondo previo al CSS y metas
//    acordes; pública y /manage/<...> intactas. Sin CSP hoy que lo
//    bloquee (si se añade, hará falta su hash en script-src).
//  - Manifest completo con iconos que existen (dimensiones PNG reales)
//    y atajo principal de agenda honesto de demo a /?reservar=1 (sin
//    tenant, servicio ni token en la URL); el resto de atajos apunta a
//    anclas públicas que existen, nunca a /api, /manage ni /admin.
//  - SW: nunca intercepta ni cachea /api/* (tampoco en navegación ni
//    con métodos no-GET), /manage/<token> ni /admin; la navegación
//    sensible en línea pasa de largo sin escribir en caché, la raíz con
//    query sensible no refresca la cáscara y el atajo /?reservar=1 solo
//    la refresca bajo la clave "/" sin query. Ningún
//    subrecurso con query entra a caché; precache solo cáscara/assets
//    públicos validados (admin/FullCalendar fuera); foto de la doctora
//    no precacheada, runtime solo allowlist sin query con MIME exacto
//    y purga ante 401/403/404/410.
//  - Offline honesto con botón de llamada y nota de que la demo no
//    confirma citas reales: sin formulario ni guardado local/remoto,
//    sin recarga automática al volver la señal (solo avisa) y, si ni
//    offline.html estuviera en caché, 503 de texto plano honesto.
//    Sin automatización ni promesa de WhatsApp:
//    la única mención permitida es el contacto visible exacto del
//    <noscript> de index.html («Teléfono y WhatsApp: 956 509 1964»,
//    tel:+19565091964 o https://wa.me/19565091964); en sw/manifest/
//    offline no se nombra WhatsApp ni wa.me. Igual con el correo: solo
//    el exacto autorizado en index.html; sin prometer Messenger/
//    Google/DeepSeek/Resend activos (no se nombran siquiera).
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import { createHash } from 'node:crypto';

const ROOT = process.cwd();
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');
const indexHtml = read('index.html');
const offlineHtml = read('public/offline.html');
const swJs = read('public/sw.js');
const manifestRaw = read('public/manifest.webmanifest');
const manifest = JSON.parse(manifestRaw);
const PHONE_DISPLAY = '956 509 1964';
const PHONE_TEL = 'tel:+19565091964';
const WHATSAPP_WA_ME = 'https://wa.me/19565091964';
const EMAIL = 'ginecologiaintegralgto@gmail.com';
// Único bloque <noscript> de index.html: ahí, y solo ahí, puede ir el
// contacto visible autorizado (teléfono/WhatsApp y correo exactos).
const noscriptBlock = indexHtml.match(/<noscript>[\s\S]*?<\/noscript>/i)?.[0] ?? '';
const noscriptHtml = noscriptBlock.replace(/^<noscript>|<\/noscript>$/gi, '');

function publicExists(urlPath: string): boolean {
  return existsSync(join(ROOT, 'public', urlPath.replace(/^\//, '')));
}

/** Dimensiones reales de un PNG desde su cabecera IHDR. */
function pngSize(urlPath: string): { w: number; h: number } {
  const buf = readFileSync(join(ROOT, 'public', urlPath.replace(/^\//, '')));
  expect(buf.subarray(1, 4).toString('latin1')).toBe('PNG');
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
}

describe('QA PWA: index.html honesto de demo', () => {
  it('lang es-MX, título y descripción de demo con $1,200 permanente', () => {
    expect(indexHtml).toMatch(/<html lang="es-MX">/);
    expect(indexHtml).toMatch(/<title>[^<]*Demo[^<]*<\/title>/);
    const desc = indexHtml.match(/<meta name="description" content="([^"]+)"/)?.[1] ?? '';
    expect(desc).toContain('$1,200');
    expect(desc).toMatch(/permanente/i);
    expect(desc).toMatch(/sin fecha de término/i);
    expect(desc).toMatch(/demo/i);
    expect(desc).toMatch(/ejemplo, no real/i);
  });

  it('robots noindex,nofollow y sin canonical ni URL inventada', () => {
    expect(indexHtml).toContain('<meta name="robots" content="noindex,nofollow" />');
    expect(indexHtml).not.toMatch(/rel="canonical"/i);
    expect(indexHtml).not.toMatch(/property="og:url"/i);
    // Las únicas URL absolutas permitidas son el contexto schema.org y,
    // si el <noscript> lo usa, el wa.me exacto del contacto autorizado.
    const absolutes = indexHtml.match(/https?:\/\/[^\s"'<>]+/g) ?? [];
    const allowed = noscriptHtml.includes(`href="${WHATSAPP_WA_ME}"`)
      ? ['https://schema.org', WHATSAPP_WA_ME]
      : ['https://schema.org'];
    expect(absolutes).toEqual(allowed);
  });

  it('JSON-LD: sin priceValidUntil/availability/url, precio, horario y teléfono exactos', () => {
    const raw = indexHtml.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)?.[1];
    expect(raw).toBeTruthy();
    const ld = JSON.parse(raw as string);
    const keys: string[] = [];
    const walk = (v: unknown) => {
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === 'object') {
        for (const [k, val] of Object.entries(v)) { keys.push(k); walk(val); }
      }
    };
    walk(ld);
    for (const banned of ['priceValidUntil', 'availability', 'url', 'sameAs', 'validFrom', 'validThrough']) {
      expect(keys).not.toContain(banned);
    }
    expect(ld.makesOffer.price).toBe('1200');
    expect(ld.makesOffer.priceCurrency).toBe('MXN');
    expect(ld.description).toMatch(/permanente/i);
    expect(ld.description).toMatch(/demo/i);
    expect(ld.openingHoursSpecification.dayOfWeek).toEqual(
      ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']);
    expect(ld.openingHoursSpecification.opens).toBe('16:40');
    expect(ld.openingHoursSpecification.closes).toBe('20:40');
    expect(ld.telephone).toContain(PHONE_DISPLAY);
    expect(ld.employee.telephone).toContain(PHONE_DISPLAY);
  });

  it('manifest, iconos, preload y og:image apuntan a archivos que existen', () => {
    expect(indexHtml).toContain('<link rel="manifest" href="/manifest.webmanifest" />');
    const refs = [
      ...indexHtml.matchAll(/(?:href|content)="(\/(?:icons|images)\/[^"]+|\/favicon\.svg)"/g),
      ...indexHtml.matchAll(/imagesrcset="([^"]+)"/g),
    ].flatMap((m) => m[1].split(',').map((s) => s.trim().split(/\s+/)[0]));
    expect(refs.length).toBeGreaterThanOrEqual(6);
    for (const ref of refs) expect(publicExists(ref), ref).toBe(true);
  });
});

describe('QA PWA: primer paint del admin sin destello claro', () => {
  const scriptMatch = indexHtml.match(/<script data-admin-theme-init>([\s\S]*?)<\/script>/);
  const themeScript = scriptMatch?.[1] ?? '';

  // Ejecuta el script inline tal cual va en index.html, con un DOM mínimo:
  // clase/estilo de <html>, metas theme-color/color-scheme y el montaje
  // posterior de .pandito-admin que dispara la limpieza del estilo inline.
  function runThemeInit(opts: {
    pathname: string;
    saved?: string | null;
    systemDark?: boolean;
    storageThrows?: boolean;
  }) {
    const classes = new Set<string>();
    const style: Record<string, string> = {};
    const themeColor = { content: '#b76e79' };
    const colorScheme = { content: 'light' };
    let adminMounted = false;
    let observerCallback: (() => void) | undefined;
    let observerDisconnected = false;
    class FakeMutationObserver {
      constructor(cb: () => void) { observerCallback = cb; }
      observe() {}
      disconnect() { observerDisconnected = true; }
    }
    const documentFake = {
      documentElement: {
        classList: {
          toggle: (name: string, force?: boolean) => {
            if (force) classes.add(name); else classes.delete(name);
          },
        },
        style,
      },
      querySelector: (selector: string) => {
        if (selector === 'meta[name="theme-color"]') return themeColor;
        if (selector === 'meta[name="color-scheme"]') return colorScheme;
        if (selector === '.pandito-admin[data-theme]') return adminMounted ? {} : null;
        return null;
      },
    };
    const ctx = vm.createContext({
      location: { pathname: opts.pathname },
      localStorage: {
        getItem: (key: string) => {
          if (opts.storageThrows) throw new Error('storage no disponible');
          expect(key).toBe('pandito-admin-theme');
          return opts.saved ?? null;
        },
      },
      window: {
        matchMedia: (query: string) => {
          expect(query).toBe('(prefers-color-scheme: dark)');
          return { matches: opts.systemDark ?? false };
        },
      },
      document: documentFake,
      MutationObserver: FakeMutationObserver,
    });
    vm.runInContext(themeScript, ctx);
    return {
      classes,
      style,
      themeColor,
      colorScheme,
      get observerDisconnected() { return observerDisconnected; },
      mountAdmin() {
        adminMounted = true;
        observerCallback?.();
      },
    };
  }

  it('script único, bloqueante en <head> antes del preload y del módulo, mínimo y seguro', () => {
    expect(scriptMatch).toBeTruthy();
    expect(indexHtml.match(/data-admin-theme-init/g)).toHaveLength(1);
    const scriptAt = indexHtml.indexOf('<script data-admin-theme-init>');
    // Tras las metas que actualiza y antes de preload/body/módulo: corre
    // antes del primer paint y del CSS que Vite inyecta al final de <head>.
    expect(scriptAt).toBeGreaterThan(indexHtml.indexOf('name="color-scheme"'));
    expect(scriptAt).toBeLessThan(indexHtml.indexOf('rel="preload"'));
    expect(scriptAt).toBeLessThan(indexHtml.indexOf('</head>'));
    expect(scriptAt).toBeLessThan(indexHtml.indexOf('<script type="module"'));
    // Sin src/async/defer/type=module: inline y bloqueante a propósito.
    expect(indexHtml).toContain('<script data-admin-theme-init>');
    expect(themeScript.length).toBeLessThan(2600);
    // Seguro: sin red, sin HTML inyectado, sin eval y sin leer query/hash.
    expect(themeScript).not.toMatch(/fetch|XMLHttpRequest|innerHTML|outerHTML|document\.write|eval|Function\s*\(|import\s*\(/);
    expect(themeScript).not.toMatch(/location\.(search|hash|href)/);
    expect(themeScript).toContain("localStorage.getItem('pandito-admin-theme')");
    expect(themeScript).toContain("'#171210'");
    expect(themeScript).toContain("'#fffaf7'");
    // Hoy no hay CSP en el HTML que bloquee el inline; si aparece una meta
    // CSP, debe traer hash o 'unsafe-inline' o este test cae a propósito.
    const cspMeta = indexHtml.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/i)?.[1];
    if (cspMeta) expect(cspMeta).toMatch(/'sha256-|'unsafe-inline'/);
  });

  it('admin oscuro: guardado dark manda sobre sistema claro (clase, fondo y metas)', () => {
    const r = runThemeInit({ pathname: '/admin', saved: 'dark', systemDark: false });
    expect(r.classes.has('dark')).toBe(true);
    expect(r.style.backgroundColor).toBe('#171210');
    expect(r.style.colorScheme).toBe('dark');
    expect(r.themeColor.content).toBe('#171210');
    expect(r.colorScheme.content).toBe('dark');
  });

  it('admin claro: guardado light manda sobre sistema oscuro', () => {
    const r = runThemeInit({ pathname: '/admin/agenda', saved: 'light', systemDark: true });
    expect(r.classes.has('dark')).toBe(false);
    expect(r.style.backgroundColor).toBe('#fffaf7');
    expect(r.style.colorScheme).toBe('light');
    expect(r.themeColor.content).toBe('#fffaf7');
    expect(r.colorScheme.content).toBe('light');
  });

  it('sin guardado válido o sin storage: manda el sistema', () => {
    for (const opts of [
      { saved: null, systemDark: true },
      { saved: 'azul', systemDark: true },
      { saved: null, systemDark: true, storageThrows: true },
    ]) {
      const r = runThemeInit({ pathname: '/admin', ...opts });
      expect(r.classes.has('dark'), JSON.stringify(opts)).toBe(true);
      expect(r.style.backgroundColor).toBe('#171210');
    }
    const claro = runThemeInit({ pathname: '/admin', saved: null, systemDark: false, storageThrows: true });
    expect(claro.classes.has('dark')).toBe(false);
    expect(claro.style.backgroundColor).toBe('#fffaf7');
  });

  it('rutas admin con mayúsculas o codificación también pintan oscuro', () => {
    for (const pathname of ['/Admin', '/ADMIN/agenda', '/%61dmin', '/%2561dmin', '/admin%2Fagenda']) {
      const r = runThemeInit({ pathname, saved: 'dark', systemDark: false });
      expect(r.classes.has('dark'), pathname).toBe(true);
      expect(r.style.backgroundColor, pathname).toBe('#171210');
    }
  });

  it('pública, /manage/<...> y casi-admin quedan intactas aunque el tema sea oscuro', () => {
    for (const pathname of ['/', '/manage/ejemplo', '/administrator', '/admin-foo', '/api/admin']) {
      const r = runThemeInit({ pathname, saved: 'dark', systemDark: true });
      expect(r.classes.has('dark'), pathname).toBe(false);
      expect(r.style, pathname).toEqual({});
      expect(r.themeColor.content, pathname).toBe('#b76e79');
      expect(r.colorScheme.content, pathname).toBe('light');
    }
  });

  it('al montar .pandito-admin se retira el fondo inline y el observador se desconecta', () => {
    const r = runThemeInit({ pathname: '/admin', saved: 'dark', systemDark: false });
    expect(r.style.backgroundColor).toBe('#171210');
    r.mountAdmin();
    // El CSS del panel (html:has(.pandito-admin[data-theme=...])) ya pinta
    // la raíz; sin estilo inline el toggle claro/oscuro vuelve a mandar.
    expect(r.style.backgroundColor).toBe('');
    expect(r.style.colorScheme).toBe('');
    expect(r.observerDisconnected).toBe(true);
    expect(r.classes.has('dark')).toBe(true);
    expect(r.themeColor.content).toBe('#171210');
  });
});

describe('QA PWA: manifest completo', () => {
  it('identidad de demo, lang, scope/start_url same-origin y colores del index', () => {
    expect(manifest.lang).toBe('es-MX');
    expect(manifest.name).toMatch(/demo/i);
    expect(manifest.short_name).toMatch(/demo/i);
    expect(manifest.description).toMatch(/demo/i);
    expect(manifest.description).toMatch(/no confirma citas reales/i);
    expect(manifest.id).toBe('/');
    expect(manifest.scope).toBe('/');
    expect(manifest.start_url).toBe('/');
    expect(manifest.display).toBe('standalone');
    expect(manifest.prefer_related_applications).toBe(false);
    const theme = indexHtml.match(/<meta name="theme-color" content="([^"]+)"/)?.[1];
    expect(manifest.theme_color).toBe(theme);
    expect(manifest.background_color).toMatch(/^#[0-9a-f]{6}$/i);
    expect(manifestRaw).not.toMatch(/https?:\/\//);
  });

  it('iconos existentes, con any 192/512, maskable 512 y dimensiones PNG reales', () => {
    expect(Array.isArray(manifest.icons)).toBe(true);
    for (const icon of manifest.icons) {
      expect(publicExists(icon.src), icon.src).toBe(true);
      if (icon.type === 'image/png' && /^\d+x\d+$/.test(icon.sizes)) {
        const [w, h] = icon.sizes.split('x').map(Number);
        expect(pngSize(icon.src), icon.src).toEqual({ w, h });
      }
    }
    const has = (purpose: string, sizes: string) =>
      manifest.icons.some((i: any) => i.purpose === purpose && i.sizes === sizes && i.type === 'image/png');
    expect(has('any', '192x192')).toBe(true);
    expect(has('any', '512x512')).toBe(true);
    expect(has('maskable', '512x512')).toBe(true);
  });

  it('shortcuts same-origin seguros, sin duplicados y con iconos reales', () => {
    const shortcuts = manifest.shortcuts ?? [];
    expect(Array.isArray(shortcuts)).toBe(true);
    expect(shortcuts.length).toBeGreaterThanOrEqual(1);
    expect(shortcuts.length).toBeLessThanOrEqual(4);
    expect(new Set(shortcuts.map((s: any) => s.url)).size).toBe(shortcuts.length);
    expect(new Set(shortcuts.map((s: any) => s.name)).size).toBe(shortcuts.length);
    // Las anclas de atajo deben existir en la pública: un shortcut a un
    // id inexistente es un botón muerto en la pantalla de inicio.
    const publicApp = read('src/public/PublicApp.tsx');
    const publicIds = new Set([...publicApp.matchAll(/\bid="([a-z0-9-]+)"/g)].map((m) => m[1]));
    for (const s of shortcuts) {
      expect(typeof s.name).toBe('string');
      expect(s.name.trim().length).toBeGreaterThan(0);
      expect(typeof s.short_name).toBe('string');
      expect(s.short_name.trim().length).toBeGreaterThan(0);
      expect(typeof s.description).toBe('string');
      expect(s.description.trim().length).toBeGreaterThan(0);
      // Solo rutas relativas dentro del scope "/": nada absoluto, nada
      // protocol-relative y ningún destino sensible o de API.
      expect(s.url).toMatch(/^\/(?![/\\])/);
      const url = new URL(s.url, 'https://demo.example.test');
      expect(url.origin).toBe('https://demo.example.test');
      expect(url.pathname).toBe('/');
      expect(decodeURIComponent(url.pathname)).not.toMatch(/\/(api|manage|admin)(\/|$)/i);
      // La única query permitida en un atajo estático es el deep link de
      // reserva; tenant/servicio/token jamás van quemados en el manifest.
      for (const key of url.searchParams.keys()) expect(key).toBe('reservar');
      if (url.hash) expect(publicIds.has(url.hash.slice(1)), s.url).toBe(true);
      expect(Array.isArray(s.icons)).toBe(true);
      expect(s.icons.length).toBeGreaterThanOrEqual(1);
      for (const icon of s.icons) {
        expect(publicExists(icon.src), icon.src).toBe(true);
        if (icon.type === 'image/png' && /^\d+x\d+$/.test(icon.sizes)) {
          const [w, h] = icon.sizes.split('x').map(Number);
          expect(pngSize(icon.src), icon.src).toEqual({ w, h });
        }
      }
    }
  });

  it('atajo principal de agenda: demo honesta a /?reservar=1, sin datos quemados', () => {
    const shortcuts = manifest.shortcuts ?? [];
    const agenda = shortcuts.filter((s: any) => /agenda/i.test(`${s.name} ${s.short_name}`));
    expect(agenda).toHaveLength(1);
    // Es la acción principal de la PWA instalada: va primero.
    expect(shortcuts[0]).toBe(agenda[0]);
    const [shortcut] = agenda;
    expect(shortcut.name).toMatch(/agenda/i);
    expect(shortcut.name).toMatch(/demo/i);
    expect(shortcut.short_name).toMatch(/agenda/i);
    expect(shortcut.short_name).toMatch(/demo/i);
    // Honesto en el propio atajo: disponibilidad de ejemplo y sin
    // prometer confirmación de citas reales.
    expect(shortcut.description).toMatch(/demo/i);
    expect(shortcut.description).toMatch(/ejemplo/i);
    expect(shortcut.description).toMatch(/no confirma citas reales/i);
    // Deep link que la pública ya sabe abrir (modal de reserva), exacto:
    // sin tenant, serviceId ni token que caduque o filtre en el manifest.
    expect(shortcut.url).toBe('/?reservar=1');
    const url = new URL(shortcut.url, 'https://demo.example.test');
    expect([...url.searchParams.entries()]).toEqual([['reservar', '1']]);
    expect(url.hash).toBe('');
    expect(shortcut.icons).toContainEqual(
      expect.objectContaining({ src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }));
  });
});

describe('QA PWA: offline honesto', () => {
  it('lang, robots, demo, llamada al número autorizado y nota sin confirmar citas', () => {
    expect(offlineHtml).toMatch(/<html lang="es-MX">/);
    expect(offlineHtml).toContain('<meta name="robots" content="noindex,nofollow" />');
    expect(offlineHtml).toMatch(/<title>[^<]*demo[^<]*<\/title>/i);
    expect(offlineHtml).toContain(`href="${PHONE_TEL}"`);
    expect(offlineHtml).toContain(`Llamar al ${PHONE_DISPLAY}`);
    expect(offlineHtml).toMatch(/no confirma citas reales/i);
    expect(offlineHtml).toMatch(/disponibilidad es de ejemplo/i);
    expect(offlineHtml).toMatch(/id="retry"/);
  });

  it('sin botones muertos: Reintentar es enlace a la URL actual (funciona sin JS)', () => {
    expect(offlineHtml).toMatch(/<a class="btn primary" id="retry" href="">Reintentar<\/a>/);
    expect(offlineHtml).not.toMatch(/<button[\s>]/);
  });

  it('sin recursos externos: todo href/src es same-origin, tel:, ancla o recarga', () => {
    const refs = [...offlineHtml.matchAll(/(?:href|src)="([^"]*)"/g)].map((m) => m[1]);
    for (const ref of refs) expect(ref).toMatch(/^(\/|tel:|#|$)/);
  });

  it('acciones exactas y sin formulario que capture datos sin conexión', () => {
    const actions = [...offlineHtml.matchAll(/<a class="btn[^"]*"[^>]*href="([^"]*)"[^>]*>([^<]+)<\/a>/g)]
      .map((m) => [m[1], m[2]]);
    expect(actions).toEqual([
      ['', 'Reintentar'],
      [PHONE_TEL, `Llamar al ${PHONE_DISPLAY}`],
      ['/', 'Ir al inicio'],
    ]);
    // Offline no se piden ni se guardan datos de paciente: sin form,
    // sin campos y sin ningún mecanismo de persistencia o envío.
    expect(offlineHtml).not.toMatch(/<form[\s>]|<input[\s>]|<textarea[\s>]|<select[\s>]/i);
    expect(offlineHtml).not.toMatch(
      /localStorage|sessionStorage|indexedDB|document\.cookie|fetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket/i);
  });

  it('no promete cita confirmada, guardada ni envío posterior', () => {
    expect(offlineHtml).toMatch(/no puede confirmar si una cita quedó registrada/i);
    expect(offlineHtml).toMatch(/ni guardar cambios sin conexión/i);
    expect(offlineHtml).not.toMatch(
      /tu cita (quedó|está|fue) (confirmada|registrada|guardada)|cita confirmada|se (guardó|enviará|confirmará)|guardaremos|confirmaremos/i);
  });

  it('al volver la señal solo avisa: no recarga ni navega sola', () => {
    const script = offlineHtml.match(/<script>([\s\S]*?)<\/script>/)?.[1] ?? '';
    expect(script).toBeTruthy();
    expect(script).not.toMatch(/location\s*\.\s*(reload|assign|replace)|location\s*=/);
    const status = { textContent: '' };
    let onlineHandler: (() => void) | undefined;
    let reloads = 0;
    const ctx = vm.createContext({
      addEventListener: (type: string, fn: () => void) => {
        expect(type).toBe('online');
        onlineHandler = fn;
      },
      document: {
        getElementById: (id: string) => {
          expect(id).toBe('status');
          return status;
        },
      },
      location: { reload: () => { reloads += 1; } },
    });
    vm.runInContext(script, ctx);
    expect(onlineHandler).toBeTypeOf('function');
    onlineHandler?.();
    expect(status.textContent).toMatch(/volvió la conexión/i);
    expect(status.textContent).toMatch(/Reintentar/);
    expect(reloads).toBe(0);
    expect(offlineHtml).toMatch(/id="status" role="status" aria-live="polite"/);
  });
});

describe('QA PWA: honestidad de canales en las 4 superficies', () => {
  // Superficies sin excepción: ahí WhatsApp no se nombra siquiera.
  const surfaces: Record<string, string> = {
    'public/manifest.webmanifest': manifestRaw,
    'public/offline.html': offlineHtml,
    'public/sw.js': swJs,
  };

  it('WhatsApp solo como contacto visible exacto en el <noscript> de index.html', () => {
    // Un solo <noscript>, una sola mención y con el snippet exacto:
    // etiqueta + enlace tel: o wa.me al número autorizado, display exacto.
    // Es contacto visible, no automatización ni promesa de respuesta.
    expect(indexHtml.match(/<noscript>/gi)).toHaveLength(1);
    expect(noscriptHtml.match(/whatsapp/gi)).toHaveLength(1);
    const exactContact =
      /Teléfono y WhatsApp: <a href="(?:tel:\+19565091964|https:\/\/wa\.me\/19565091964)">956 509 1964<\/a>/;
    expect(noscriptHtml).toMatch(exactContact);
    // Fuera de ese snippet no queda mención alguna en el noscript (ni
    // otro número, ni agenda/respuesta automática por WhatsApp)...
    expect(noscriptHtml.replace(exactContact, '')).not.toMatch(/wa\.me|api\.whatsapp|whatsapp/i);
    // ...ni en el resto de index.html.
    expect(indexHtml.replace(noscriptBlock, '')).not.toMatch(/wa\.me|api\.whatsapp|whatsapp/i);
  });

  it('sin WhatsApp (ni wa.me) en sw/manifest/offline', () => {
    for (const [name, text] of Object.entries(surfaces)) {
      expect(text, name).not.toMatch(/wa\.me|api\.whatsapp|whatsapp/i);
    }
  });

  it('sin Messenger, Google ni DeepSeek prometidos; en index solo el correo exacto autorizado', () => {
    for (const [name, text] of Object.entries(surfaces)) {
      expect(text, name).not.toMatch(/messenger|deepseek|resend|google|gmail/i);
    }
    // En index.html el único correo permitido es el exacto autorizado,
    // en el JSON-LD y como contacto visible del <noscript>; cualquier
    // otra mención a gmail/google/messenger/deepseek/resend cae.
    const indexSinCorreoExacto = indexHtml
      .replace(`"email": "${EMAIL}"`, '')
      .replace(`Correo: <a href="mailto:${EMAIL}">${EMAIL}</a>`, '')
      // Disclosure exacta de Inés + ARCO en el <noscript> (única mención
      // permitida a Messenger/correo fuera del contacto): es aviso de
      // asistente automatizada, no promesa de canal activo.
      .replace('Si escribes por Messenger puede atenderte «Inés», una asistente automatizada (no es una persona ni personal médico); puedes pedir hablar con una persona. Derechos ARCO: ' + EMAIL + '.', '');
    expect(indexSinCorreoExacto).not.toMatch(/messenger|deepseek|resend|google|gmail/i);
  });

  it('sin priceValidUntil/availability ni escasez inventada en las 4 superficies', () => {
    for (const [name, text] of Object.entries({ 'index.html': indexHtml, ...surfaces })) {
      expect(text, name).not.toMatch(/priceValidUntil|availability\s*[:"]/);
      expect(text, name).not.toMatch(/cuenta regresiva|lugares limitados|cupos limitados|hasta agotar/i);
    }
  });
});

// ---------- Arnés de comportamiento del SW ----------
const ORIGIN = 'https://demo.example.test';

function fakeRes(opts: { status?: number; ct?: string; body?: string; redirected?: boolean; setCookie?: boolean } = {}) {
  const res: any = {
    status: opts.status ?? 200,
    ok: (opts.status ?? 200) >= 200 && (opts.status ?? 200) < 300,
    type: 'basic',
    redirected: opts.redirected ?? false,
    headers: new Headers({
      ...(opts.ct ? { 'content-type': opts.ct } : {}),
      ...(opts.setCookie ? { 'set-cookie': 'x=1' } : {}),
    }),
    text: async () => opts.body ?? '',
    clone: () => fakeRes(opts),
  };
  return res;
}

function loadSw(fetchImpl: (path: string) => any) {
  const listeners: Record<string, (e: any) => void> = {};
  const stores = new Map<string, Map<string, any>>();
  const keyOf = (req: any) => new URL(typeof req === 'string' ? req : req.url, ORIGIN).href;
  const openCache = async (name: string) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const store = stores.get(name) as Map<string, any>;
    return {
      match: async (req: any, opts?: { ignoreSearch?: boolean }) => {
        let key = keyOf(req);
        if (opts?.ignoreSearch) { const u = new URL(key); u.search = ''; key = u.href; }
        return store.get(key);
      },
      put: async (req: any, res: any) => { store.set(keyOf(req), res); },
      delete: async (req: any) => store.delete(keyOf(req)),
      keys: async () => [...store.keys()].map((url) => ({ url })),
    };
  };
  const caches = {
    open: openCache,
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
    match: async (req: any) => {
      for (const name of stores.keys()) {
        const hit = await (await openCache(name)).match(req);
        if (hit) return hit;
      }
      return undefined;
    },
  };
  const self: any = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, fn: any) => { listeners[type] = fn; },
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
  };
  const fetchMock = async (input: any) => {
    const path = new URL(typeof input === 'string' ? input : input.url, ORIGIN).pathname;
    return fetchImpl(path);
  };
  const ctx = vm.createContext({ self, caches, fetch: fetchMock, URL, Response, console });
  vm.runInContext(swJs, ctx);
  const allKeys = () => [...stores.values()].flatMap((s) => [...s.keys()]);
  const dispatchFetch = (url: string, init: { mode?: string; method?: string; headers?: Record<string, string> } = {}) => {
    const waits: Promise<any>[] = [];
    const event: any = {
      request: {
        url: new URL(url, ORIGIN).href,
        method: init.method ?? 'GET',
        mode: init.mode ?? 'cors',
        headers: new Headers(init.headers ?? {}),
      },
      response: undefined as Promise<any> | undefined,
      respondWith(p: Promise<any>) { this.response = p; },
      waitUntil(p: Promise<any>) { waits.push(Promise.resolve(p).catch(() => {})); },
    };
    listeners.fetch(event);
    return { event, settle: async () => { await Promise.all(waits); } };
  };
  return { listeners, stores, openCache, allKeys, dispatchFetch };
}

const SHELL = `<!doctype html><html><head>
  <link rel="modulepreload" href="/assets/react-vendor-aaa.js">
  <link rel="modulepreload" href="/assets/AdminApp-bbb.js">
  <link rel="modulepreload" href="/assets/fullcalendar-ccc.js">
  <link rel="modulepreload" href="/assets/Agenda-fff.js">
  <link rel="modulepreload" href="/assets/Dashboard-ggg.js">
  <link rel="modulepreload" href="/assets/Patients-hhh.js">
  <link rel="stylesheet" href="/assets/index-ddd.css">
  </head><body><div id="root"></div>
  <script type="module" src="/assets/index-eee.js"></script></body></html>`;
const OFFLINE_BODY = '<h1>Estás sin conexión</h1>';

function shellFetch(path: string) {
  if (path === '/') return fakeRes({ ct: 'text/html; charset=utf-8', body: SHELL });
  if (path === '/offline.html') return fakeRes({ ct: 'text/html', body: OFFLINE_BODY });
  if (path.endsWith('.js')) return fakeRes({ ct: 'text/javascript', body: 'x' });
  if (path.endsWith('.css')) return fakeRes({ ct: 'text/css', body: 'x' });
  if (path.endsWith('.svg')) return fakeRes({ ct: 'image/svg+xml', body: 'x' });
  if (path.endsWith('.png')) return fakeRes({ ct: 'image/png', body: 'x' });
  if (path.endsWith('.webmanifest')) return fakeRes({ ct: 'application/manifest+json', body: '{}' });
  return fakeRes({ status: 404, ct: 'text/plain', body: 'nf' });
}

describe('QA PWA: service worker (comportamiento)', () => {
  it('precache estático: solo cáscara/públicos existentes, sin foto ni rutas sensibles', () => {
    expect(swJs).toContain("const VERSION = 'v6';");
    const block = swJs.match(/const PRECACHE_URLS = \[([\s\S]*?)\];/)?.[1] ?? '';
    const urls = [...block.matchAll(/'([^']+)'/g)].map((m) => m[1]);
    expect(urls).toContain('/');
    expect(urls).toContain('/offline.html');
    expect(urls).toContain('/manifest.webmanifest');
    for (const u of urls) {
      expect(u).not.toMatch(/^\/(api|manage|admin|images)(\/|$)/);
      if (u !== '/') expect(publicExists(u), u).toBe(true);
    }
    const photoBlock = swJs.match(/const DOCTOR_PHOTO_URLS = new Set\(\[([\s\S]*?)\]\);/)?.[1] ?? '';
    const photos = [...photoBlock.matchAll(/'([^']+)'/g)].map((m) => m[1]);
    expect(photos).toHaveLength(4);
    for (const p of photos) {
      expect(publicExists(p), p).toBe(true);
      expect(urls).not.toContain(p);
    }
    expect(swJs).toMatch(/LAZY_ADMIN_CHUNK[\s\S]*?adminapp[\s\S]*?fullcalendar[\s\S]*?agenda[\s\S]*?dashboard[\s\S]*?siteeditor/i);
    expect(swJs).toContain('[401, 403, 404, 410]');
    // MIME exacto: nada de comparar content-type por substring.
    expect(swJs).not.toMatch(/\.includes\('(?:image|text|application)\//);
    expect(swJs).toContain("mime === 'image/jpeg'");
    expect(swJs).toContain("mime === 'image/webp'");
  });

  it('install precachea cáscara+offline+iconos y deja fuera admin/FullCalendar/foto', async () => {
    const sw = loadSw(shellFetch);
    let installed: Promise<any> | undefined;
    sw.listeners.install({ waitUntil: (p: Promise<any>) => { installed = p; } });
    await installed;
    const keys = sw.allKeys().map((k) => new URL(k).pathname);
    for (const expected of ['/', '/offline.html', '/manifest.webmanifest', '/favicon.svg',
      '/icons/icon-192.png', '/assets/index-eee.js', '/assets/index-ddd.css', '/assets/react-vendor-aaa.js']) {
      expect(keys, expected).toContain(expected);
    }
    expect(keys.some((k) => /adminapp|fullcalendar|agenda|dashboard|patients/i.test(k))).toBe(false);
    expect(keys.some((k) => k.startsWith('/images/'))).toBe(false);
  });

  it('install falla cerrado si "/" no es la cáscara de la app', async () => {
    const sw = loadSw((p) => p === '/'
      ? fakeRes({ ct: 'text/html', body: '<h1>Mantenimiento</h1>' })
      : shellFetch(p));
    let installed: Promise<any> | undefined;
    sw.listeners.install({ waitUntil: (p: Promise<any>) => { installed = p; } });
    await expect(installed).rejects.toThrow();
  });

  it('/api nunca se intercepta (también codificado o en mayúsculas)', () => {
    const sw = loadSw(shellFetch);
    for (const url of ['/api/public/site', '/API/public/site', '/%61pi/public/site', '/api']) {
      expect(sw.dispatchFetch(url).event.response, url).toBeUndefined();
    }
  });

  it('/api no se intercepta en navegación, subrecurso ni métodos de escritura', async () => {
    let fetchCalls = 0;
    const sw = loadSw((path) => {
      fetchCalls += 1;
      return shellFetch(path);
    });
    const urls = [
      '/api/public/site?tenant=demo',
      '/api/admin/appointments',
      '/API/admin/appointments',
      '/%61pi/admin/appointments',
      '/api%2fadmin%2fappointments',
      '/api',
    ];
    for (const url of urls) {
      for (const mode of ['navigate', 'cors']) {
        const { event, settle } = sw.dispatchFetch(url, { mode });
        expect(event.response, `${mode} ${url}`).toBeUndefined();
        await settle();
      }
    }
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const { event, settle } = sw.dispatchFetch('/api/public/bookings', { method });
      expect(event.response, method).toBeUndefined();
      await settle();
    }
    // Ni siquiera llama a fetch por su cuenta: la petición sigue a red
    // directa del navegador y ninguna clave de API toca Cache Storage.
    expect(fetchCalls).toBe(0);
    expect(sw.allKeys()).toEqual([]);
  });

  it('navegación sensible en línea pasa de largo y nunca se cachea', async () => {
    const sw = loadSw(() => fakeRes({
      ct: 'text/html; charset=utf-8',
      body: '<h1>Datos de la cita</h1>',
      setCookie: true,
    }));
    for (const url of [
      '/manage/token-secreto-123',
      '/manage/token-secreto-123?next=/admin',
      '/admin',
      '/admin/agenda',
      '/ADMIN/agenda',
      '/%61dmin/agenda',
      '/x/..%2fmanage%2ftoken-secreto-456',
    ]) {
      const { event, settle } = sw.dispatchFetch(url, { mode: 'navigate' });
      const res = await event.response;
      expect(res.status, url).toBe(200);
      expect(await res.text(), url).toContain('Datos de la cita');
      await settle();
      expect(sw.allKeys(), url).toEqual([]);
    }
  });

  it('ningún subrecurso con query se intercepta ni entra a caché', async () => {
    const sw = loadSw(shellFetch);
    for (const url of ['/assets/index-eee.js?token=abc', '/assets/index-eee.js?utm=x',
      '/icons/icon-192.png?v=2', '/images/dra-blanca-carranza-900x1100.webp?x=1',
      '/manage/abc123', '/admin/panel']) {
      const { event, settle } = sw.dispatchFetch(url);
      expect(event.response, url).toBeUndefined();
      await settle();
    }
    expect(sw.allKeys()).toEqual([]);
  });

  it('navegación a /manage/<token> y /admin sin red: offline.html y nada cacheado', async () => {
    const sw = loadSw(() => { throw new Error('sin red'); });
    const statik = await sw.openCache('pandito-medical-static-v6');
    await statik.put('/offline.html', fakeRes({ ct: 'text/html', body: OFFLINE_BODY }));
    await statik.put('/', fakeRes({ ct: 'text/html', body: SHELL }));
    for (const url of ['/manage/token-secreto-123', '/admin', '/admin/agenda']) {
      const { event } = sw.dispatchFetch(url, { mode: 'navigate' });
      const res = await event.response;
      expect(await res.text(), url).toContain('Estás sin conexión');
    }
    const keys = sw.allKeys().join(' ');
    expect(keys).not.toContain('manage');
    expect(keys).not.toContain('token-secreto-123');
    expect(keys).not.toContain('admin');
  });

  it('navegación pública "/" con red refresca cáscara sin precachear admin/FullCalendar', async () => {
    const sw = loadSw(shellFetch);
    const { event, settle } = sw.dispatchFetch('/?utm_source=x', { mode: 'navigate' });
    const res = await event.response;
    expect(res.status).toBe(200);
    await settle();
    const keys = sw.allKeys().map((k) => new URL(k).pathname + new URL(k).search);
    expect(keys).toContain('/');
    expect(keys).toContain('/assets/index-eee.js');
    expect(keys.some((k) => /adminapp|fullcalendar|agenda|dashboard|patients/i.test(k))).toBe(false);
    expect(keys.some((k) => k.includes('utm'))).toBe(false);
  });

  it('raíz con query sensible no refresca la cáscara ni guarda la query', async () => {
    const oldShell = '<!doctype html><html><body><div id="root">vieja</div></body></html>';
    for (const query of [
      'token=secreto',
      'manageToken=secreto',
      'access_token=secreto',
      'code=secreto',
      'sessionId=secreto',
      'api_key=secreto',
    ]) {
      const sw = loadSw(shellFetch);
      const statik = await sw.openCache('pandito-medical-static-v6');
      await statik.put('/', fakeRes({ ct: 'text/html', body: oldShell }));
      const { event, settle } = sw.dispatchFetch(`/?${query}`, { mode: 'navigate' });
      expect((await event.response).status, query).toBe(200);
      await settle();
      // La respuesta de red se entrega, pero la pareja cacheada queda
      // intacta y ninguna clave contiene la query ni su valor.
      expect(sw.allKeys(), query).toEqual([`${ORIGIN}/`]);
      expect(await (await statik.match('/')).text(), query).toContain('vieja');
    }
  });

  it('atajo de agenda /?reservar=1 refresca solo la cáscara "/" sin query', async () => {
    const agenda = (manifest.shortcuts ?? []).find((s: any) => /agenda/i.test(s.name));
    expect(agenda?.url).toBe('/?reservar=1');
    const sw = loadSw(shellFetch);
    const { event, settle } = sw.dispatchFetch(agenda.url, { mode: 'navigate' });
    expect((await event.response).status).toBe(200);
    await settle();
    const keys = sw.allKeys().map((k) => new URL(k).pathname + new URL(k).search);
    expect(keys).toContain('/');
    expect(keys).toContain('/assets/index-eee.js');
    expect(keys.some((k) => k.includes('reservar') || k.includes('?'))).toBe(false);
    expect(keys.some((k) => /adminapp|fullcalendar|agenda|dashboard|patients/i.test(k))).toBe(false);
  });

  it('atajo de agenda sin red: cáscara si existe, offline honesto si no, sin guardar query', async () => {
    const agenda = (manifest.shortcuts ?? []).find((s: any) => /agenda/i.test(s.name));
    expect(agenda?.url).toBe('/?reservar=1');

    const conCascara = loadSw(() => { throw new Error('sin red'); });
    const statik = await conCascara.openCache('pandito-medical-static-v6');
    await statik.put('/', fakeRes({ ct: 'text/html', body: SHELL }));
    await statik.put('/offline.html', fakeRes({ ct: 'text/html', body: OFFLINE_BODY }));
    const r1 = conCascara.dispatchFetch(agenda.url, { mode: 'navigate' });
    expect(await (await r1.event.response).text()).toContain('id="root"');
    await r1.settle();
    expect(conCascara.allKeys().join(' ')).not.toContain('reservar');

    const sinCascara = loadSw(() => { throw new Error('sin red'); });
    const statik2 = await sinCascara.openCache('pandito-medical-static-v6');
    await statik2.put('/offline.html', fakeRes({ ct: 'text/html', body: OFFLINE_BODY }));
    const r2 = sinCascara.dispatchFetch(agenda.url, { mode: 'navigate' });
    expect(await (await r2.event.response).text()).toContain('Estás sin conexión');
    await r2.settle();
    expect(sinCascara.allKeys().join(' ')).not.toContain('reservar');
  });

  it('sin red y sin offline.html en caché: 503 de texto honesto, nunca la app fingida', async () => {
    for (const url of ['/', '/?reservar=1', '/manage/token-secreto-123', '/admin/agenda']) {
      const sw = loadSw(() => { throw new Error('sin red'); });
      const { event, settle } = sw.dispatchFetch(url, { mode: 'navigate' });
      const res = await event.response;
      expect(res.status, url).toBe(503);
      expect(res.headers.get('content-type'), url).toMatch(/^text\/plain/);
      const body = await res.text();
      expect(body, url).toMatch(/sin conexión/i);
      expect(body, url).not.toContain('id="root"');
      await settle();
      expect(sw.allKeys(), url).toEqual([]);
    }
  });

  it('público con Set-Cookie o redirección no entra a caché runtime ni de assets', async () => {
    for (const opts of [{ setCookie: true }, { redirected: true }]) {
      const icon = loadSw(() => fakeRes({ ct: 'image/png', body: 'img', ...opts }));
      const r1 = icon.dispatchFetch('/icons/icon-192.png');
      expect((await r1.event.response).status).toBe(200);
      await r1.settle();
      expect(icon.allKeys(), JSON.stringify(opts)).toEqual([]);

      const asset = loadSw(() => fakeRes({ ct: 'text/javascript', body: 'x', ...opts }));
      const r2 = asset.dispatchFetch('/assets/index-eee.js');
      expect((await r2.event.response).status).toBe(200);
      await r2.settle();
      expect(asset.allKeys(), JSON.stringify(opts)).toEqual([]);
    }
  });

  it('foto doctora: runtime solo allowlist sin query y con MIME exacto', async () => {
    const photo = '/images/dra-blanca-carranza-900x1100.webp';
    const ok = loadSw(() => fakeRes({ ct: 'image/webp', body: 'img' }));
    const r1 = ok.dispatchFetch(photo);
    expect((await r1.event.response).status).toBe(200);
    await r1.settle();
    expect(ok.allKeys().map((k) => new URL(k).pathname)).toContain(photo);

    // HTML disfrazado con el tipo en un parámetro: no se cachea.
    const evil = loadSw(() => fakeRes({ ct: 'text/html; x=image/webp', body: '<html>' }));
    const r2 = evil.dispatchFetch(photo);
    await r2.event.response;
    await r2.settle();
    expect(evil.allKeys()).toEqual([]);

    // Imagen same-origin fuera de la allowlist: red directa.
    const other = loadSw(shellFetch);
    expect(other.dispatchFetch('/images/otra-foto.jpg').event.response).toBeUndefined();
  });

  it('foto doctora: 401/403/404/410 purga la copia cacheada', async () => {
    for (const status of [401, 403, 404, 410]) {
      const photo = '/images/dra-blanca-carranza-720x880.jpg';
      const sw = loadSw(() => fakeRes({ status, ct: 'text/plain', body: 'gone' }));
      const runtime = await sw.openCache('pandito-medical-runtime-v6');
      const statik = await sw.openCache('pandito-medical-static-v6');
      await runtime.put(photo, fakeRes({ ct: 'image/jpeg', body: 'img' }));
      await statik.put(photo, fakeRes({ ct: 'image/jpeg', body: 'img' }));
      const { event, settle } = sw.dispatchFetch(photo);
      await event.response;
      await settle();
      expect(sw.allKeys(), `status ${status}`).toEqual([]);
    }
  });

  it('chunk borrado (fallback SPA 200 text/html): 504 honesto, sin envenenar caché', async () => {
    const sw = loadSw(() => fakeRes({ ct: 'text/html', body: SHELL }));
    const { event, settle } = sw.dispatchFetch('/assets/index-viejo.js');
    const res = await event.response;
    expect(res.status).toBe(504);
    await settle();
    expect(sw.allKeys()).toEqual([]);
  });

  it('no-GET, Authorization, Range y cross-origin no se tocan', () => {
    const sw = loadSw(shellFetch);
    expect(sw.dispatchFetch('/assets/index-eee.js', { method: 'POST' }).event.response).toBeUndefined();
    expect(sw.dispatchFetch('/assets/index-eee.js', { headers: { authorization: 'Bearer x' } }).event.response).toBeUndefined();
    expect(sw.dispatchFetch('/assets/index-eee.js', { headers: { range: 'bytes=0-1' } }).event.response).toBeUndefined();
    expect(sw.dispatchFetch('https://otro.example.test/assets/index-eee.js').event.response).toBeUndefined();
  });

  it('activate rescata /assets/* de cachés viejas y borra el resto', async () => {
    const sw = loadSw(shellFetch);
    const old = await sw.openCache('pandito-medical-static-v4');
    await old.put('/assets/index-viejo.js', fakeRes({ ct: 'text/javascript', body: 'x' }));
    await old.put('/', fakeRes({ ct: 'text/html', body: SHELL }));
    await old.put('/manage/token-secreto-123', fakeRes({ ct: 'text/html', body: 'x' }));
    await old.put('/assets/..%2fmanage%2ftoken-secreto-456.js', fakeRes({ ct: 'text/javascript', body: 'x' }));
    let activated: Promise<any> | undefined;
    sw.listeners.activate({ waitUntil: (p: Promise<any>) => { activated = p; } });
    await activated;
    const keys = sw.allKeys().map((k) => new URL(k).pathname);
    expect(keys).toContain('/assets/index-viejo.js');
    expect(keys).not.toContain('/');
    expect(keys.some((k) => k.includes('manage'))).toBe(false);
    expect(keys.join(' ')).not.toContain('token-secreto-456');
    expect([...sw.stores.keys()]).not.toContain('pandito-medical-static-v4');
  });

  it('ruta sensible disfrazada como segmento tras /assets/ no se intercepta ni se cachea', async () => {
    const sw = loadSw(shellFetch);
    for (const url of ['/assets/..%2fmanage%2ftoken-secreto-789.js',
      '/assets/%2e%2e%2fapi%2fpublic%2fsite.js', '/foo/admin/panel.js']) {
      const { event, settle } = sw.dispatchFetch(url);
      expect(event.response, url).toBeUndefined();
      await settle();
    }
    expect(sw.allKeys()).toEqual([]);
    // Navegación disfrazada sin red: offline.html, nunca la cáscara.
    const offline = loadSw(() => { throw new Error('sin red'); });
    const statik = await offline.openCache('pandito-medical-static-v6');
    await statik.put('/offline.html', fakeRes({ ct: 'text/html', body: OFFLINE_BODY }));
    await statik.put('/', fakeRes({ ct: 'text/html', body: SHELL }));
    const { event } = offline.dispatchFetch('/x/..%2fadmin', { mode: 'navigate' });
    expect(await (await event.response).text()).toContain('Estás sin conexión');
  });

  it('revalidación runtime de /offline.html exige su marcador, no solo text/html', async () => {
    // Fallback SPA (HTML de la app) en /offline.html: no se cachea y la
    // copia envenenada previa se descarta.
    const evil = loadSw(() => fakeRes({ ct: 'text/html', body: SHELL }));
    const runtime = await evil.openCache('pandito-medical-runtime-v6');
    await runtime.put('/offline.html', fakeRes({ ct: 'text/html', body: SHELL }));
    const r1 = evil.dispatchFetch('/offline.html');
    await r1.event.response;
    await r1.settle();
    expect(evil.allKeys()).toEqual([]);
    // La pantalla offline real sí entra a runtime.
    const ok = loadSw(() => fakeRes({ ct: 'text/html', body: OFFLINE_BODY }));
    const r2 = ok.dispatchFetch('/offline.html');
    await r2.event.response;
    await r2.settle();
    expect(ok.allKeys().map((k) => new URL(k).pathname)).toContain('/offline.html');
  });
});

describe('QA PWA: cabeceras de seguridad en public/_headers', () => {
  const headers = read('public/_headers');
  const csp = headers.match(/Content-Security-Policy: (.+)/)?.[1] ?? '';
  const sha256 = (body: string) =>
    `'sha256-${createHash('sha256').update(body).digest('base64')}'`;

  it('CSP: Turnstile y fonts permitidos, scripts inline por hash, sin unsafe-inline en script-src', () => {
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain('script-src');
    expect(csp).toContain('https://challenges.cloudflare.com');
    expect(csp).toContain('frame-src https://challenges.cloudflare.com');
    expect(csp).toContain('connect-src');
    expect(csp).toContain('https://fonts.googleapis.com');
    expect(csp).toContain('https://fonts.gstatic.com');
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    const scriptSrc = csp.split(';').find((d) => d.trim().startsWith('script-src')) ?? '';
    expect(scriptSrc).not.toContain("'unsafe-inline'");
    expect(scriptSrc).not.toContain("'unsafe-eval'");
    // Hash de cada script inline ejecutable de index.html y offline.html:
    // si alguien edita un inline sin recalcular, este test cae.
    const inlineBodies = [
      ...indexHtml.matchAll(/<script data-(?:admin-theme-init|install-guide)>([\s\S]*?)<\/script>/g),
      ...offlineHtml.matchAll(/<script>([\s\S]*?)<\/script>/g),
    ].map((m) => m[1]);
    expect(inlineBodies).toHaveLength(3);
    for (const body of inlineBodies) expect(csp).toContain(sha256(body));
  });

  it('frame/referrer/HSTS/nosniff/permissions y caché previa intacta', () => {
    expect(headers).toContain('X-Frame-Options: DENY');
    expect(headers).toContain('Referrer-Policy: no-referrer');
    expect(headers).toContain('Strict-Transport-Security: max-age=31536000; includeSubDomains');
    expect(headers.match(/Strict-Transport-Security: .+/)?.[0]).not.toContain('preload');
    expect(headers).toContain('X-Content-Type-Options: nosniff');
    expect(headers).toContain('Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()');
    // La regla de seguridad no pisa la caché: /manage sigue no-store y
    // los assets con hash siguen inmutables.
    expect(headers).toMatch(/\/manage\/\*\n\s+Cache-Control: no-store/);
    expect(headers).toMatch(/\/assets\/\*\n\s+Cache-Control: public, max-age=31536000, immutable/);
  });

  it('index.html: meta referrer y enlaces legales/ARCO/Inés en noscript', () => {
    expect(indexHtml).toContain('<meta name="referrer" content="no-referrer" />');
    expect(noscriptHtml).toContain('href="/privacidad"');
    expect(noscriptHtml).toContain('href="/terminos"');
    expect(noscriptHtml).toContain('href="/eliminar-datos"');
    expect(noscriptHtml).toContain('«Inés», una asistente automatizada');
    expect(noscriptHtml).toContain(EMAIL);
  });
});

describe('QA PWA: cáscara dinámica por tenant real (fail-closed demo)', () => {
  it('tenant real indexable: sin Demo visible ni noindex; demo/desconocido intacto', async () => {
    const { transformPublicShell } = await import('../worker/lib/public-shell');
    const real = transformPublicShell(indexHtml, 'index', { realTenant: true, indexable: true });
    expect(real).toMatch(/<title>Ginecología Integral Gto · Dra\. Blanca Carranza<\/title>/);
    expect(real).not.toContain('content="noindex,nofollow"');
    expect(real).not.toContain('Gineco Gto demo');
    expect(real).not.toContain('disponibilidad de ejemplo, no real');
    expect(real).not.toContain('Instala la demo');
    expect(real).not.toContain('Ginecología Integral Gto (demo)');
    // Tenant real pero superficie no indexable (manage/workers.dev):
    // texto Demo fuera, noindex se queda.
    const privada = transformPublicShell(indexHtml, 'index', { realTenant: true, indexable: false });
    expect(privada).toContain('content="noindex,nofollow"');
    expect(privada).not.toContain('Gineco Gto demo');
    // Demo/desconocido: cáscara estática intacta, Demo + noindex.
    expect(transformPublicShell(indexHtml, 'index', { realTenant: false, indexable: true }))
      .toBe(indexHtml);
  });

  it('manifest y offline de tenant real sin Demo; offline conserva noindex', async () => {
    const { transformPublicShell } = await import('../worker/lib/public-shell');
    const m = JSON.parse(transformPublicShell(manifestRaw, 'manifest', {
      realTenant: true, indexable: false,
    }));
    expect(m.name).toBe('Ginecología Integral Gto');
    expect(m.short_name).toBe('Gineco Gto');
    expect(m.description).not.toMatch(/demo/i);
    expect(m.shortcuts[0].name).not.toMatch(/demo/i);
    expect(m.shortcuts[0].description).not.toMatch(/demo|ejemplo/i);
    expect(transformPublicShell(manifestRaw, 'manifest', { realTenant: false, indexable: false }))
      .toBe(manifestRaw);

    const off = transformPublicShell(offlineHtml, 'offline', {
      realTenant: true, indexable: false,
    });
    expect(off).toMatch(/<title>Sin conexión — Ginecología Integral Gto<\/title>/);
    expect(off).not.toContain('Demo de Ginecología Integral Gto');
    expect(off).toContain('content="noindex,nofollow"');
  });

  it('app. instala Recepcion Medica en /admin; consultorio instala su página en /', async () => {
    const { transformPublicShell } = await import('../worker/lib/public-shell');
    const appManifest = JSON.parse(transformPublicShell(manifestRaw, 'manifest', {
      realTenant: true, indexable: false, appPanel: true,
    }));
    expect(appManifest).toMatchObject({
      id: '/admin',
      name: 'Recepcion Medica',
      short_name: 'Recepcion',
      start_url: '/admin',
      scope: '/',
    });
    expect(JSON.stringify(appManifest)).not.toMatch(/demo|ejemplo|no confirma citas/i);
    expect(appManifest.shortcuts.map((s: any) => s.url)).toEqual([
      '/admin', '/admin#agenda', '/admin#conversaciones',
    ]);

    const clinicManifest = JSON.parse(transformPublicShell(manifestRaw, 'manifest', {
      realTenant: true, indexable: false, appPanel: false,
    }));
    expect(clinicManifest).toMatchObject({
      id: '/',
      name: 'Ginecología Integral Gto',
      short_name: 'Gineco Gto',
      start_url: '/',
      scope: '/',
    });
    expect(JSON.stringify(clinicManifest)).not.toMatch(/demo|ejemplo|no confirma citas/i);

    const appIndex = transformPublicShell(indexHtml, 'index', {
      realTenant: true, indexable: false, appPanel: true,
    });
    expect(appIndex).toMatch(/<title>Recepcion Medica · Panel<\/title>/);
    expect(appIndex).toContain(
      '<meta name="apple-mobile-web-app-title" content="Recepcion" />',
    );
    expect(appIndex).toContain(
      '<meta name="application-name" content="Recepcion Medica" />',
    );
    expect(appIndex).not.toContain('Gineco Gto demo');
    expect(appIndex).toContain('content="noindex,nofollow"');
  });

  it('CSP del Worker espejo de _headers y hash de guía recalculable', async () => {
    const { buildShellCsp, installGuideScript, transformPublicShell, INSTALL_GUIDE_HASH } =
      await import('../worker/lib/public-shell');
    const headers = read('public/_headers');
    const csp = headers.match(/Content-Security-Policy: (.+)/)?.[1] ?? '';
    expect(buildShellCsp(INSTALL_GUIDE_HASH)).toBe(csp);
    const real = transformPublicShell(indexHtml, 'index', { realTenant: true, indexable: true });
    const script = installGuideScript(real);
    expect(script).toBeTruthy();
    const hash = `sha256-${createHash('sha256').update(script!).digest('base64')}`;
    expect(hash).not.toBe(INSTALL_GUIDE_HASH);
    expect(buildShellCsp(hash)).toContain(`'${hash}'`);
  });

  it('wrangler manda la cáscara por el Worker (run_worker_first)', () => {
    const wrangler = read('wrangler.jsonc');
    for (const path of ['"/api/*"', '"/"', '"/index.html"', '"/manifest.webmanifest"',
      '"/offline.html"', '"/manage/*"', '"/admin/*"', '"/privacidad"', '"/terminos"',
      '"/eliminar-datos"']) {
      expect(wrangler, `run_worker_first sin ${path}`).toContain(path);
    }
  });
});
