# REVIEW-BUNDLE — Code splitting y puerta de cierre del build

> **Sincronización de cierre (2026-12-07, manda sobre fotos históricas de
> abajo):** sin repo, sin despliegue y sin URL. DeepSeek con saldo, sin
> clave cargada, IA apagada por defecto (`enabled=false`), modelo default
> `deepseek-flash`. Resend sin clave ni dominio verificado; `reply_to` no
> usado. Automatización solo por Messenger; WhatsApp **956 509 1964** solo
> contacto humano. Google Calendar `primary` no conectado. Chequeo
> **$1,200 MXN permanente**, 40 min, lun–vie 16:40–20:40 (último inicio
> 20:00). Foto sin publicar (sin despliegue), con tombstone al quitarla;
> demo con `noindex`. Smoke **15/15 pendiente** sobre el árbol congelado
> (14/14 histórico). Manifiesto a recontar en el árbol congelado: ninguna
> cifra previa (135/137/138 u otra) es la final.

**Sincronización de cierre 2026-12-07 (actualización final de este frente):** manda
sobre cualquier foto o cifra anterior de este documento. Los hallazgos
históricos de abajo no se reescriben; toda cifra vieja (manifiesto, suite,
smoke u otra) queda como **histórica, no vigente**.

- **Automations 4 vías:** las 4 vías de aviso respetan `automations`
  **pre-batch** (antes de encolar el lote) y con **despacho inmediato** de
  lo vencido, sin depender solo del cron.
- **Guardrails de emergencia en el webhook:** la emergencia se atiende en
  el webhook antes de la IA (sin diagnósticos; derivar a urgencias/911).
- **Messenger con redacción:** minimización/redacción de datos sensibles
  en el flujo de Messenger antes de salir a la IA; automatización solo por
  Messenger.
- **Manage cerrado:** el frente `/manage` quedó cerrado en código (token
  solo como hash, sin PII ni token en logs); cerrado en código no es URL
  pública.
- **SW v6 solo en código:** `public/sw.js` está en **v6**, pero el build
  a `/tmp` de abajo salió con **v5** y el `dist/` existente sigue con
  **v4** (viejo). Ninguno de los dos refleja el código actual: hace falta
  **rebuild** sobre el árbol congelado antes de afirmar build final,
  desplegar o dar por pasada la puerta.
- **Manifiesto sin cifra vigente:** ninguna cifra previa del manifiesto es
  la final; a recontar sobre el árbol congelado antes de cualquier push,
  resolviendo los **8 binarios** sin omitirlos en silencio.
- **Smoke:** **14/14 histórico**; **15/15 puerta pendiente** sobre el
  árbol congelado (el histórico no la sustituye).
- **Sin repo, sin despliegue y sin URL** verificados.
- **Resend sin clave ni dominio** verificado (modo prueba, sin envío
  real); **`reply_to` retirado** y no usado.
- **DeepSeek con saldo, sin clave** cargada e **IA apagada** por defecto;
  tener saldo no es estar conectado.
- **Foto sin publicar** (sin despliegue) y **consentimiento por
  registrar** antes de publicarla.
- **Chequeo $1,200 MXN permanente**, sin fecha de término ni escasez.

Alcance de este agente: solo `vite.config.ts` y este documento. Sin cambios
en `src/`, `public/` ni `dist/`; build únicamente a `/tmp`, sin desplegar
ni subir nada.
Auditoría de cierre: 2026-12-07 16:03 CST (22:03 UTC). Se corrió
`npx vite build --outDir /tmp/pandito-medical-bundle-cierre --emptyOutDir`
(sin `tsc -b`, que es la otra mitad de `npm run build`): **salida 0, sin
ningún warning** (ni de chunk >500 kB ni de chunks circulares), **2,248
módulos** transformados, Vite v8.4.1, 9.37 s. `dist/` no se tocó (su
`index.html` sigue con mtime 15:51 CST).

Estado del proyecto al auditar (contexto, no verificado por este build):
demo con `noindex,nofollow` (confirmado en el `index.html` generado),
DeepSeek con saldo pero sin clave cargada, Resend sin clave ni dominio
verificado, solo Messenger como canal automatizado, y todavía sin repo,
sin deploy y sin URL pública.

> **Los tamaños de abajo son una foto provisional, NO el build final ni la
> puerta de cierre pasada.**
> Hubo edición concurrente de otro frente durante el propio build:
> `src/components/ui.tsx` quedó modificado a las 16:03:07 CST, 2 s después
> de arrancar el build (16:03:05 CST), así que no se puede garantizar si
> el chunk `ui-*.js` refleja la versión anterior o la nueva. Además el
> `dist/` existente (15:51 CST) ya está viejo frente a fuentes editadas
> entre 15:56 y 16:03 CST (`src/lib/api.ts`, `src/public/data.ts`, vistas
> del admin, `public/sw.js`, `src/App.tsx`, `src/main.tsx`,
> `src/index.css`, `src/components/ui.tsx`) y no debe desplegarse tal
> cual. Ningún tamaño, hash ni total de este documento debe citarse como
> final hasta pasar la puerta de rebuild de la última sección con el árbol
> congelado, un solo builder y `npm run build` completo (con `tsc -b`).

## Configuración auditada (`vite.config.ts`)

Sin bug funcional; en esta pasada no hizo falta tocarla (el
`chunkSizeWarningLimit: 500` explícito y los comentarios de la foto ya
quedaron de la auditoría anterior, 15:52 CST). Lo que la config garantiza:

- **Code splitting** (Vite 8 / Rolldown, `output.codeSplitting.groups`,
  sin subir `chunkSizeWarningLimit`):
  - `react-vendor` (prioridad 20): `react` + `react-dom` + `scheduler`.
  - `fullcalendar` (prioridad 10): `@fullcalendar/*`.
  - La prioridad importa: con `manualChunks` a secas Rolldown incluía las
    dependencias de forma recursiva y, como `@fullcalendar/react` depende
    de React, React quedaba dentro del chunk `fullcalendar`. Con los
    grupos actuales React se captura primero y `fullcalendar` lo importa
    desde `react-vendor`: una sola instancia (en la salida a `/tmp`, el
    símbolo `react.transitional.element` aparece solo en
    `react-vendor-D0RUMPTR.js`).
- **`sourcemap: false` explícito**: 0 archivos `.map` y 0
  `sourceMappingURL` en la salida a `/tmp`. Los secretos nunca van en
  variables `VITE_*` (Vite las incrusta en el bundle; el único
  `import.meta.env` en `src/` es `.PROD` en `main.tsx`); van en Secrets
  del Worker.
- **Hash en todo asset generado**: `entryFileNames`, `chunkFileNames` y
  `assetFileNames` llevan `[hash]`, así `/assets/*` puede servirse con
  caché inmutable. Los archivos de `public/` (`sw.js`,
  `manifest.webmanifest`, iconos, `offline.html`, `favicon.svg` y la foto
  `images/*`) no llevan hash a propósito; sus cabeceras (revalidar
  `sw.js`/`index.html`, inmutable solo `/assets/*`) son responsabilidad del
  Worker, fuera de este alcance: verificarlas en el deploy, Vite no las
  pone.
- **`emptyOutDir: true`**: cada build limpia el outDir, sin hashes ni
  `.map` viejos. Contracara: un build fallido/interrumpido —o dos builds
  en paralelo sobre el mismo `dist/`— deja un `dist/` incompleto o
  mezclado. Nunca desplegar un `dist/` que no venga de un build con salida
  0 de un solo builder (ver puerta).
- **Proxy `/api` en dev y preview**: `server.proxy` y `preview.proxy`
  apuntan a `http://127.0.0.1:8787` (wrangler dev); esa URL **no** aparece
  en el bundle generado (grep sin resultados). En producción el Worker
  sirve `/api` en el mismo origen y el proxy no existe.

## Lazy admin y precache público (verificado en la foto, solo lectura)

`App.tsx` carga `AdminApp` con `lazy()` + `import()` y `AdminApp.tsx`
carga cada vista (`Dashboard`, `Agenda`, `Patients`, `Services`, `Hours`,
`Finance`, `SiteEditor`, `Conversations`, `System`) también con `lazy()`;
`@fullcalendar/*` solo lo importa `src/admin/views/Agenda.tsx`. En el
build a `/tmp` de esta auditoría:

- `index.html` referencia solo la entrada pública:
  `/assets/index-CPdQCFMm.js`, `modulepreload` de
  `rolldown-runtime-BLXQ4ufn.js` y `react-vendor-D0RUMPTR.js`, y
  `/assets/index-CT3PJWWX.css`. **Sin `AdminApp`, sin `fullcalendar`, sin
  ninguna vista del admin** en preload ni en la entrada. (El nombre del
  chunk `AdminApp-*.js` sí aparece como cadena dentro de `index-*.js`:
  es el mapa del `import()` diferido, no una descarga.)
- `fullcalendar-D-rR4cs2.js` solo lo referencian `Agenda-BU1Iz2md.js`
  (import estático) y el mapa de dependencias diferidas de
  `AdminApp-BYv43Zqz.js`; se descarga al abrir la Agenda, junto con
  `AdminApp-*.css` al abrir el admin.
- El service worker (`public/sw.js`, leído en su versión actual) precachea
  únicamente su lista fija (cáscara `/`, offline, manifest, favicon e
  iconos) más los assets que referencia el HTML público, y excluye
  explícitamente por regex (`/^\/assets\/(?:adminapp|fullcalendar)[-.]/i`)
  los chunks `adminapp`/`fullcalendar` aunque un build futuro los metiera
  como `modulepreload`. Los chunks lazy se cachean solo cuando el admin
  los pide de verdad.
  - **Caveat para el dueño del SW (fuera de este alcance):** esa regex de
    exclusión solo nombra `adminapp|fullcalendar`. Las demás vistas lazy
    quedan fuera del precache porque el precache se deriva del HTML
    público, no de un glob de `/assets/*`. Si algún día el precache pasara
    a glob, esas vistas entrarían en la descarga pública: mantener la
    derivación desde el HTML o ampliar la exclusión.

## Foto de la doctora (`public/images/`, sin hash)

Cuatro variantes same-origin copiadas tal cual por Vite (sin optimizar ni
hashear, por vivir en `public/`): WebP 720×880 (35.49 kB) y 900×1100
(49.12 kB), JPG 720×880 (76.21 kB) y 900×1100 (111.23 kB); 272.04 kB en
total en disco, pero el navegador descarga **una sola** variante: el
`<picture>` de la pública sirve WebP responsive (JPG solo como fallback
sin WebP) y el preload de `index.html` es solo escritorio (≥1024 px, WebP,
`sizes=260px`); el JPG 900 es para OG/Twitter/JSON-LD. El SW **no
precachea ninguna variante** (`PRECACHE_URLS` no trae `/images/*`): solo
entra a la caché runtime la que el navegador pide de verdad (allowlist
`DOCTOR_PHOTO_URLS`). Hueco a vigilar fuera de este alcance: al no llevar
hash, si la foto se reemplaza con el mismo nombre y el Worker sirve
`/images/*` con caché larga, se seguiría viendo la foto vieja; cambiar el
nombre de archivo al cambiar la foto o revalidar `/images/*` (anotado en
`vite.config.ts`). La foto suma ~35–49 kB (WebP) a la primera carga
pública además del JS+CSS de abajo.

## Secretos y datos descartados en el bundle (escaneo de la salida `/tmp`)

Sin hallazgos. Grep sobre toda la salida generada, sin resultados para:
patrones de clave `sk-…` / `re_…`, `Bearer <token>`, llaves privadas PEM,
endpoints `api.deepseek.com` / `api.resend.com` / `graph.facebook.com`,
`127.0.0.1` / `localhost`, dominios `workers.dev`, `sourceMappingURL`, ni
el `<correo-descartado>`. Lo único que aparece son los
**nombres** `DEEPSEEK_API_KEY` y `RESEND_API_KEY` (4 veces cada uno) como
texto de estado en el chunk lazy `System-*.js` ("sin DEEPSEEK_API_KEY
cargada…", "sin RESEND_API_KEY cargada ni dominio…"), coherente con el
estado declarado: nombres de variable en una pantalla del admin, ningún
valor. Ninguna variable `VITE_*` con secretos se incrusta porque no hay
ninguna en `src/`.

## Tamaños: foto provisional del build a `/tmp` (16:03 CST)

Salida de `vite build --outDir /tmp/pandito-medical-bundle-cierre` (gzip
según el propio Vite; el tráfico real en Cloudflare puede ser brotli y
algo menor). **No son el build final** (ver aviso inicial: sin `tsc -b` y
con `src/components/ui.tsx` editado durante el build).

| Chunk | Crudo | gzip | ¿Descarga pública inicial? |
|---|---|---|---|
| `index-CPdQCFMm.js` (app pública + lucide) | 135.42 kB | 37.76 kB | Sí |
| `react-vendor-D0RUMPTR.js` | 218.23 kB | 68.15 kB | Sí (modulepreload) |
| `rolldown-runtime-BLXQ4ufn.js` | 0.77 kB | 0.44 kB | Sí (modulepreload) |
| `index-CT3PJWWX.css` | 82.08 kB | 13.10 kB | Sí |
| **Total inicial público JS+CSS** | **436.50 kB** (436,527 B) | **119.45 kB** | — |
| Foto hero WebP (una variante) | 35.49–49.12 kB | — | Sí (preload solo ≥1024 px) |
| `AdminApp-BYv43Zqz.js` + `AdminApp-B8jf-_2r.css` | 19.37 + 10.00 kB | 6.56 + 1.87 kB | No, al abrir el admin |
| `Agenda-BU1Iz2md.js` | 37.68 kB | 11.96 kB | No, al abrir Agenda |
| `fullcalendar-D-rR4cs2.js` | 268.85 kB | 77.71 kB | No, solo con Agenda |
| 9 vistas admin (incl. Agenda) | 190.73 kB | 62.70 kB (gzip nivel 9, suma) | No |
| Resto de chunks lazy (ui + iconos) | resto | resto | No |
| **Total JS en `assets/`** (21 archivos) | **838.79 kB** | **253.86 kB** (gzip nivel 9, suma por archivo) | — |
| **`assets/` completo** (23 archivos) | **930.89 kB** | — | — |
| **Salida completa** (39 archivos, con `images/` 272.04 kB e `icons/` 88.36 kB) | **1,330.94 kB** | — | — |

Warnings exactos del build: **ninguno**. Ningún chunk supera los 500 kB
del warning de Vite; el mayor es `fullcalendar` (268.85 kB) y ya no lo
paga la visita pública. Para la demo móvil premium, la primera carga
pública de ~119 kB gzip de JS+CSS (+ foto WebP) es razonable; el siguiente
candidato si `index-*.js` crece sería separar `lucide-react` (solo
ganancia de caché, se usa en todas las vistas) o revisar qué parte del
CSS público (82.08 kB) es solo del admin, pero eso toca `src/` y no hace
falta para cerrar.

### Historial (pasadas anteriores, ya superado)

Antes del split había un solo chunk de 720.57 kB (gzip 209.69 kB) con
warning >500 kB; tras el primer split (todavía sin lazy admin) el total
JS era 740.75 kB descargado entero por la visita pública. La foto de las
15:53 CST ya reflejaba el lazy admin (inicial público 434.34 kB crudo /
118.61 kB gzip, 2,248 módulos, sin warnings); la de arriba la reemplazó
en su momento, pero hoy ambas son **históricas y provisionales**, no la
foto vigente ni el build final.

## Puerta de rebuild (antes de afirmar build final o desplegar)

**Estado: puerta NO pasada.** Esta auditoría no la corrió (edición
concurrente durante el build, build solo a `/tmp` y sin `tsc -b`) y el
`dist/` actual (15:51 CST) ya quedó viejo frente a fuentes editadas
después. Sin repo, sin deploy y sin URL: nada de esto está publicado.

Con el árbol **congelado** (ningún agente editando) y **un solo builder**:

1. `npm run build` (`tsc -b && vite build`) debe terminar con salida 0,
   sin warning de chunk >500 kB ni de chunks circulares. Si falla, el
   `dist/` resultante no vale (por `emptyOutDir` puede quedar a medias):
   corregir y reconstruir, nunca desplegar ese `dist/`.
2. Confirmar que ningún fuente es más nuevo que el build:
   `find src public vite.config.ts index.html package.json -newer dist/index.html`
   debe salir vacío. Si sale algo, el árbol se movió: repetir desde 1.
3. `find dist -name '*.map'` debe salir vacío (sourcemap apagado).
4. `grep -oE '/assets/[^"]+' dist/index.html` debe listar solo entrada
   pública (`index-*.js`, `rolldown-runtime-*.js`, `react-vendor-*.js`,
   `index-*.css`): ningún `AdminApp`/`fullcalendar`/vista en
   `modulepreload`. Eso, junto con el SW derivando el precache del HTML,
   es lo que mantiene el admin fuera del precache público. Confirmar de
   paso que `dist/images/` trae las 4 variantes de la foto y que el SW no
   las precachea (solo caché runtime de la variante pedida).
5. Repetir el escaneo de secretos sobre ese `dist/` (patrones `sk-`,
   `re_`, `Bearer`, PEM, endpoints de DeepSeek/Resend/Graph, correo
   descartado) y registrar los tamaños de **ese** build con hora y hashes,
   reemplazando la foto provisional de este documento. Solo entonces se
   puede afirmar el tamaño final.
6. `npm run preview` con wrangler dev en `127.0.0.1:8787`: la pública
   carga, `/api` responde vía proxy y entrar al admin descarga
   `AdminApp`/`Agenda`/`fullcalendar` bajo demanda (pestaña Network sin
   esos chunks en la carga pública inicial).
