import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// Code splitting manual (ver docs/REVIEW-BUNDLE.md):
// el bundle era un solo chunk JS de ~720 kB (>500 kB, warning de Vite).
// Se separan solo dependencias de node_modules, sin tocar código de la app:
//   - `fullcalendar`: @fullcalendar/* (solo lo usa la Agenda del admin).
//   - `react-vendor`: react + react-dom + scheduler (dependencia interna
//     de react-dom; va junto para no crear un chunk diminuto aparte).
//
// Vite 8 usa Rolldown: el equivalente vigente de `manualChunks` es
// `output.codeSplitting.groups` (manualChunks sigue existiendo como alias
// deprecado). Se usan grupos explícitos con prioridad porque con
// manualChunks a secas Rolldown incluye las dependencias de forma
// recursiva y metía React dentro del chunk `fullcalendar` (porque
// @fullcalendar/react depende de react), dejando nombres engañosos y
// arruinando un futuro lazy-load de la Agenda. Con `react-vendor` en
// prioridad mayor, React se captura primero en su propio chunk y
// `fullcalendar` lo importa desde ahí: una sola instancia de React,
// grafo de chunks sin ciclos (verificado en REVIEW-BUNDLE.md).
// No se sube chunkSizeWarningLimit: el warning desaparece por el split,
// no silenciándolo. La ganancia es caché granular (un cambio en la app no
// invalida FullCalendar/React) y descarga en paralelo. El ahorro en la
// vista pública ya viene del lazy-load en src/ (AdminApp y cada vista del
// admin, incluida Agenda): este archivo solo garantiza que al diferirlos
// React no se arrastre al chunk diferido ni se duplique.
//
// Cierre build:
// - sourcemap: false explícito (no depender del default): sin .map en
//   dist, nada de código fuente ni valores incrustados publicados. Los
//   secretos nunca van en variables VITE_* (Vite las incrusta en el
//   bundle); van en Secrets del Worker.
// - Nombres con [hash] explícitos en entry/chunks/assets: caché
//   inmutable segura en Cloudflare y sin colisiones entre deploys.
// - emptyOutDir: limpia dist antes de construir, sin hashes ni .map
//   viejos arrastrados de builds anteriores. Ojo: por eso un build
//   fallido/interrumpido o dos builds en paralelo dejan dist incompleto;
//   la puerta de cierre (docs/REVIEW-BUNDLE.md) exige un solo builder con
//   el árbol congelado y verificar dist tras un build con salida 0.
// - Los archivos de public/ (sw.js, manifest, iconos, offline.html y la
//   foto images/dra-blanca-carranza-*.{webp,jpg}) NO llevan hash a
//   propósito: Vite los copia tal cual, sin optimizar. Sus cabeceras de
//   caché no son de Vite, y hoy tampoco las pone nadie más: el Worker
//   devuelve la respuesta de ASSETS tal cual y no hay _headers en
//   public/, así que rigen los defaults de Static Assets (ver nota en
//   wrangler.jsonc). Si la foto cambia, cambiar también el nombre
//   de archivo (o revalidar /images/*): con el mismo nombre y caché larga
//   el navegador seguiría sirviendo la foto vieja.
// - Proxy /api solo local (dev y preview) hacia wrangler dev en
//   127.0.0.1:8787; en producción el Worker sirve /api en el mismo origen.
const apiProxy = { '/api': 'http://127.0.0.1:8787' };

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
    emptyOutDir: true,
    sourcemap: false,
    // Explícito en el default de Vite (500 kB): el warning de chunk grande
    // es la alarma que motivó el split; que nadie lo "arregle" subiendo el
    // límite en vez de diferir código. Hoy el mayor chunk es fullcalendar
    // (~269 kB) y solo lo descarga la Agenda del admin.
    chunkSizeWarningLimit: 500,
    rolldownOptions: {
      output: {
        entryFileNames: 'assets/[name]-[hash].js',
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
        codeSplitting: {
          groups: [
            {
              name: 'react-vendor',
              test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/,
              priority: 20,
            },
            {
              name: 'fullcalendar',
              test: /node_modules[\\/]@fullcalendar[\\/]/,
              priority: 10,
            },
          ],
        },
      },
    },
  },
  server: { proxy: apiProxy },
  preview: { proxy: apiProxy },
});
