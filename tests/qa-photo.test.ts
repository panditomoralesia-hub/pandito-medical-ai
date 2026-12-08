// QA foto real de la Dra. Blanca Carranza — contrato final de cierre.
//
// Activos ligeros same-origin en public/images/ (sin original pesado, sin
// EXIF/GPS), enlazados desde el seed en settings.site.doctorPhotoUrl y
// doctors.photo_url sin divergir, consumidos por la pública con alt y
// fallback a iniciales, y editables desde SiteEditor. WhatsApp sigue
// siendo solo contacto visible: ninguna automatización por ese canal.
//
// Semántica de precedencia esperada en la pública:
//   settings.site.doctorPhotoUrl (si trae foto válida)
//   > doctors[].photoUrl (solo si settings no trae la clave)
//   > '' (iniciales).
// Un doctorPhotoUrl explícitamente vacío es la forma de "Quitar foto"
// del editor: debe ganar como tombstone y no resucitar ni el fallback
// demo ni doctors.photo_url. El fallback sin API (FALLBACK_SITE) sí
// trae la foto demo same-origin.
import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative } from 'node:path';
import { FALLBACK_SITE, normalizeSite } from '../src/public/data';
import type { PublicSite } from '../src/lib/api';

const ROOT = process.cwd();
const PRIMARY_ROUTE = '/images/dra-blanca-carranza-900x1100.webp';

interface ExpectedAsset {
  route: string;
  file: string;
  width: number;
  height: number;
  maxBytes: number;
}

const EXPECTED_ASSETS: ExpectedAsset[] = [
  {
    route: PRIMARY_ROUTE,
    file: 'public/images/dra-blanca-carranza-900x1100.webp',
    width: 900,
    height: 1100,
    maxBytes: 80 * 1024,
  },
  {
    route: '/images/dra-blanca-carranza-900x1100.jpg',
    file: 'public/images/dra-blanca-carranza-900x1100.jpg',
    width: 900,
    height: 1100,
    maxBytes: 160 * 1024,
  },
  {
    route: '/images/dra-blanca-carranza-720x880.webp',
    file: 'public/images/dra-blanca-carranza-720x880.webp',
    width: 720,
    height: 880,
    maxBytes: 60 * 1024,
  },
  {
    route: '/images/dra-blanca-carranza-720x880.jpg',
    file: 'public/images/dra-blanca-carranza-720x880.jpg',
    width: 720,
    height: 880,
    maxBytes: 110 * 1024,
  },
];
const EXPECTED_ROUTES = EXPECTED_ASSETS.map((a) => a.route);

const read = (rel: string): string => {
  const path = join(ROOT, rel);
  expect(existsSync(path), `Falta ${rel}`).toBe(true);
  return readFileSync(path, 'utf8');
};

function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    if (['node_modules', 'dist', '.git', '.wrangler', 'coverage'].includes(name)) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else out.push(path);
  }
  return out;
}

interface ParsedImage {
  width: number;
  height: number;
  metadata: string[];
}

function parseWebP(buf: Buffer, label: string): ParsedImage {
  expect(buf.subarray(0, 4).toString('ascii'), `${label}: falta firma RIFF`).toBe('RIFF');
  expect(buf.subarray(8, 12).toString('ascii'), `${label}: falta firma WEBP`).toBe('WEBP');

  const metadata: string[] = [];
  let width = 0;
  let height = 0;
  let offset = 12;
  while (offset + 8 <= buf.length) {
    const chunk = buf.subarray(offset, offset + 4).toString('ascii');
    const size = buf.readUInt32LE(offset + 4);
    const data = offset + 8;
    expect(data + size, `${label}: chunk ${chunk} truncado`).toBeLessThanOrEqual(buf.length);

    if (['EXIF', 'XMP ', 'ICCP'].includes(chunk)) metadata.push(`chunk ${chunk.trim()}`);
    if (chunk === 'VP8X' && size >= 10) {
      // Flags VP8X: ICC 0x20, EXIF 0x08, XMP 0x04. Un flag encendido sin
      // chunk presente también es metadato declarado: no debe pasar.
      const flags = buf[data];
      if (flags & 0x20) metadata.push('flag VP8X ICC');
      if (flags & 0x08) metadata.push('flag VP8X EXIF');
      if (flags & 0x04) metadata.push('flag VP8X XMP');
      width = buf.readUIntLE(data + 4, 3) + 1;
      height = buf.readUIntLE(data + 7, 3) + 1;
    } else if (chunk === 'VP8L' && size >= 5) {
      expect(buf[data], `${label}: firma VP8L inválida`).toBe(0x2f);
      const bits = buf.readUInt32LE(data + 1);
      width = (bits & 0x3fff) + 1;
      height = ((bits >> 14) & 0x3fff) + 1;
    } else if (chunk === 'VP8 ' && size >= 10) {
      expect(
        [...buf.subarray(data + 3, data + 6)],
        `${label}: magic VP8 inválido`,
      ).toEqual([0x9d, 0x01, 0x2a]);
      width = buf.readUInt16LE(data + 6) & 0x3fff;
      height = buf.readUInt16LE(data + 8) & 0x3fff;
    }
    offset = data + size + (size % 2);
  }
  expect(width, `${label}: no se pudieron leer dimensiones WebP`).toBeGreaterThan(0);
  expect(height, `${label}: no se pudieron leer dimensiones WebP`).toBeGreaterThan(0);
  return { width, height, metadata };
}

function parseJpeg(buf: Buffer, label: string): ParsedImage {
  expect([...buf.subarray(0, 2)], `${label}: falta SOI JPEG`).toEqual([0xff, 0xd8]);
  const metadata: string[] = [];
  let width = 0;
  let height = 0;
  let offset = 2;

  while (offset + 4 <= buf.length) {
    expect(buf[offset], `${label}: marcador JPEG inválido en ${offset}`).toBe(0xff);
    let marker = buf[offset + 1];
    while (marker === 0xff && offset + 2 < buf.length) {
      offset += 1;
      marker = buf[offset + 1];
    }
    if (marker === 0xd9 || marker === 0xda) break; // EOI / SOS: fin de cabecera
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }

    const length = buf.readUInt16BE(offset + 2);
    expect(length, `${label}: segmento JPEG inválido`).toBeGreaterThanOrEqual(2);
    const data = offset + 4;
    const payload = buf.subarray(data, offset + 2 + length);
    const payloadText = payload.toString('latin1');

    if (marker === 0xe1 && payloadText.startsWith('Exif\0\0')) metadata.push('APP1 Exif');
    if (marker === 0xe1 && payloadText.includes('ns.adobe.com/xap')) metadata.push('APP1 XMP');
    if (marker === 0xe2 && payloadText.startsWith('ICC_PROFILE')) metadata.push('APP2 ICC_PROFILE');
    if (marker === 0xed && payloadText.startsWith('Photoshop 3.0')) metadata.push('APP13 Photoshop');
    if (marker === 0xfe) metadata.push('COM (comentario)');

    const isSof = [
      0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7,
      0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
    ].includes(marker);
    if (isSof) {
      height = buf.readUInt16BE(data + 1);
      width = buf.readUInt16BE(data + 3);
    }
    offset += 2 + length;
  }
  expect(width, `${label}: no se pudieron leer dimensiones JPEG`).toBeGreaterThan(0);
  expect(height, `${label}: no se pudieron leer dimensiones JPEG`).toBeGreaterThan(0);
  return { width, height, metadata };
}

function parseImage(asset: ExpectedAsset, buf: Buffer): ParsedImage {
  return asset.file.endsWith('.webp')
    ? parseWebP(buf, asset.file)
    : parseJpeg(buf, asset.file);
}

const seed = read('migrations/seed-demo.sql');
const publicData = read('src/public/data.ts');
const publicApp = read('src/public/PublicApp.tsx');
const siteEditor = read('src/admin/views/SiteEditor.tsx');
const publicRoute = read('worker/routes/public.ts');

describe('QA foto doctora: activos ligeros, dimensiones y sin EXIF/GPS', () => {
  it('existen exactamente los 4 derivados esperados en public/images/', () => {
    const dir = join(ROOT, 'public', 'images');
    expect(existsSync(dir), 'Falta public/images/').toBe(true);
    const actual = readdirSync(dir).filter((name) => statSync(join(dir, name)).isFile()).sort();
    const expected = EXPECTED_ASSETS.map((a) => a.file.split('/').at(-1)!).sort();
    expect(
      actual,
      'public/images/ debe contener solo los derivados ligeros esperados, sin original ni copias extra',
    ).toEqual(expected);
  });

  it.each(EXPECTED_ASSETS)('$file existe, es ligero y mide $width×$height', (asset) => {
    const path = join(ROOT, asset.file);
    expect(existsSync(path), `Falta ${asset.file}`).toBe(true);
    const buf = readFileSync(path);
    expect(buf.length, `${asset.file}: archivo sospechosamente vacío`).toBeGreaterThan(10 * 1024);
    expect(
      buf.length,
      `${asset.file}: ${buf.length} bytes supera el tope ligero de ${asset.maxBytes}`,
    ).toBeLessThanOrEqual(asset.maxBytes);

    const parsed = parseImage(asset, buf);
    expect(
      { width: parsed.width, height: parsed.height },
      `${asset.file}: dimensiones reales de cabecera`,
    ).toEqual({ width: asset.width, height: asset.height });
  });

  it('el conjunto completo de derivados sigue ligero para GitHub/build', () => {
    const total = EXPECTED_ASSETS.reduce(
      (sum, asset) => sum + statSync(join(ROOT, asset.file)).size,
      0,
    );
    expect(total, `Derivados de la foto: ${total} bytes en total`).toBeLessThanOrEqual(320 * 1024);
  });

  it.each(EXPECTED_ASSETS)('$file no trae EXIF/GPS/XMP/ICC en cabecera ni marcadores textuales', (asset) => {
    const buf = readFileSync(join(ROOT, asset.file));
    const parsed = parseImage(asset, buf);
    expect(
      parsed.metadata,
      `${asset.file}: metadatos incrustados prohibidos: ${parsed.metadata.join(', ')}`,
    ).toEqual([]);

    const text = buf.toString('latin1').toLowerCase();
    for (const marker of [
      'exif\0\0',
      'gpslatitude',
      'gpslongitude',
      'gpsposition',
      'ns.adobe.com/xap',
      '<x:xmpmeta',
      'photoshop 3.0',
      'icc_profile',
    ]) {
      expect(text.includes(marker), `${asset.file}: marcador textual prohibido ${JSON.stringify(marker)}`).toBe(false);
    }
  });
});

describe('QA foto doctora: copias de build y PNG sin EXIF', () => {
  it('si dist/images existe, sus 4 variantes son byte a byte las de public/images', () => {
    // dist/ es lo que se sirve: una copia vieja ahí (con EXIF o foto
    // anterior) no debe divergir de los derivados auditados en public/.
    const distDir = join(ROOT, 'dist', 'images');
    if (!existsSync(distDir)) return; // sin build local no hay copia que auditar
    for (const asset of EXPECTED_ASSETS) {
      const name = asset.file.split('/').at(-1)!;
      const distFile = join(distDir, name);
      expect(existsSync(distFile), `dist/images/${name} falta o sobra respecto a public/`).toBe(true);
      expect(
        readFileSync(distFile).equals(readFileSync(join(ROOT, asset.file))),
        `dist/images/${name} diverge de ${asset.file} (build viejo: reconstruir)`,
      ).toBe(true);
    }
  });

  it('ningún PNG del repo trae chunk eXIf', () => {
    const pngs = walk(ROOT).filter((p) => extname(p).toLowerCase() === '.png');
    const offenders = pngs
      .filter((p) => readFileSync(p).includes(Buffer.from('eXIf')))
      .map((p) => relative(ROOT, p));
    expect(offenders, `PNG con EXIF: ${offenders.join(', ')}`).toEqual([]);
  });
});

describe('QA foto doctora: seed same-origin sin divergencia', () => {
  it('settings.site.doctorPhotoUrl y doctors.photo_url apuntan a la misma ruta same-origin', () => {
    expect(seed).toContain(`"doctorPhotoUrl": "${PRIMARY_ROUTE}"`);

    const doctorInsert = seed.slice(
      seed.indexOf('INSERT OR IGNORE INTO doctors'),
      seed.indexOf('INSERT OR IGNORE INTO doctors') >= 0
        ? seed.indexOf(';\n', seed.indexOf('INSERT OR IGNORE INTO doctors'))
        : -1,
    );
    expect(doctorInsert, 'No se encontró el INSERT de doctors en el seed').toContain('photo_url');
    expect(
      doctorInsert,
      'El INSERT de la doctora debe sembrar photo_url con la ruta primaria same-origin',
    ).toContain(`'${PRIMARY_ROUTE}'`);

    const seededRoutes = [...new Set(
      [...seed.matchAll(/\/images\/dra-blanca-carranza-[A-Za-z0-9._-]+/g)].map((m) => m[0]),
    )];
    expect(
      seededRoutes,
      'El seed solo debe enlazar la ruta primaria; settings y doctors no deben divergir',
    ).toEqual([PRIMARY_ROUTE]);
    expect(PRIMARY_ROUTE.startsWith('/images/') && !PRIMARY_ROUTE.startsWith('//')).toBe(true);
  });

  it('el parche para DB ya sembrada completa la foto solo si falta, sin pisar al admin', () => {
    expect(seed).toMatch(
      new RegExp(
        String.raw`UPDATE doctors\s+SET photo_url = '${PRIMARY_ROUTE}'[\s\S]*?\(photo_url IS NULL OR trim\(photo_url\) = ''\)`,
      ),
    );
    expect(seed).toMatch(
      new RegExp(
        String.raw`json_set\(value, '\$\.doctorPhotoUrl',\s*'${PRIMARY_ROUTE}'\)`,
      ),
    );
    // Solo clave AUSENTE: ''/null explícito es "quitar foto" del admin y
    // el parche no debe resucitarla (tombstone), ni pisar foto propia.
    expect(seed).toContain("json_type(value, '$.doctorPhotoUrl') IS NULL");
    expect(seed).toContain("json_type(value, '$.doctor_photo_url') IS NULL");
    expect(seed).not.toMatch(/trim\(json_extract\(value, '\$\.doctorPhotoUrl'\)\) = ''/);
    expect(seed).toMatch(/NOT EXISTS \(\s*SELECT 1 FROM settings/);
  });

  it('el seed no incrusta la foto en base64 ni apunta a un host externo', () => {
    expect(seed).not.toMatch(/data:image\/(?:jpeg|jpg|png|webp);base64/i);
    expect(seed).not.toMatch(/https?:\/\/[^\s'"]*dra-blanca-carranza/i);
  });
});

function payload(site: Record<string, unknown>, doctor: Record<string, unknown>): PublicSite {
  return {
    tenant: { id: 'tenant-demo', slug: 'demo', name: 'Ginecología Integral Gto' },
    settings: { site, faq: null, privacy: null },
    services: [],
    clinics: [],
    doctors: [{
      id: 'doctor-demo',
      fullName: 'Dra. Blanca Carranza',
      specialty: 'Ginecología',
      clinicId: 'clinic-demo',
      ...doctor,
    }],
    businessHours: [],
  } as unknown as PublicSite;
}

describe('QA foto doctora: pública consume doctorPhotoUrl/photoUrl con fallback', () => {
  it('settings.site.doctorPhotoUrl válido gana sobre doctors[].photoUrl', () => {
    const norm = normalizeSite(payload(
      { doctorName: 'Dra. Blanca Carranza', doctorPhotoUrl: PRIMARY_ROUTE },
      { photoUrl: '/images/otra-foto.webp' },
    ));
    expect(norm.doctorPhotoUrl).toBe(PRIMARY_ROUTE);
    expect(norm.doctors[0]?.photoUrl).toBe('/images/otra-foto.webp');
  });

  it('si settings no trae la clave, usa doctors[].photoUrl (y photo_url heredado)', () => {
    expect(normalizeSite(payload(
      { doctorName: 'Dra. Blanca Carranza' },
      { photoUrl: PRIMARY_ROUTE },
    )).doctorPhotoUrl).toBe(PRIMARY_ROUTE);

    expect(normalizeSite(payload(
      { doctorName: 'Dra. Blanca Carranza' },
      { photo_url: PRIMARY_ROUTE },
    )).doctorPhotoUrl).toBe(PRIMARY_ROUTE);
  });

  it('sin foto configurada queda vacío para iniciales, sin resucitar el fallback demo', () => {
    expect(
      normalizeSite(payload({ doctorName: 'Dra. Blanca Carranza' }, { photoUrl: null })).doctorPhotoUrl,
      'settings sin clave + doctors.photo_url NULL debe dar iniciales, no la foto demo',
    ).toBe('');
    expect(
      normalizeSite(payload({ doctorName: 'Dra. Blanca Carranza' }, {})).doctorPhotoUrl,
      'settings sin clave + sin photoUrl debe dar iniciales, no la foto demo',
    ).toBe('');
  });

  it('doctorPhotoUrl vacío explícito (Quitar foto) no resucita doctors.photo_url ni demo', () => {
    expect(
      normalizeSite(payload(
        { doctorName: 'Dra. Blanca Carranza', doctorPhotoUrl: '' },
        { photoUrl: PRIMARY_ROUTE },
      )).doctorPhotoUrl,
      'El vacío guardado por el editor debe mostrar iniciales aunque doctors.photo_url siga sembrado',
    ).toBe('');
    // Tombstone también con null explícito y con el alias legacy presente:
    // la clave camelCase presente manda y el alias no resucita la foto.
    expect(
      normalizeSite(payload(
        { doctorName: 'Dra. Blanca Carranza', doctorPhotoUrl: null, doctor_photo_url: PRIMARY_ROUTE },
        { photoUrl: PRIMARY_ROUTE },
      )).doctorPhotoUrl,
      'doctorPhotoUrl null explícito debe mostrar iniciales, sin resucitar alias ni doctors.photo_url',
    ).toBe('');
    // Foto demo acotada: en otro tenant el activo de la Dra. Blanca no
    // sale venga de settings (con query incluida) o de doctors[].
    const otherTenant = (site: Record<string, unknown>, doctor: Record<string, unknown>): PublicSite => ({
      ...payload(site, doctor),
      tenant: { id: 'tenant-otro', slug: 'otro', name: 'Otro consultorio' },
    } as unknown as PublicSite);
    expect(
      normalizeSite(otherTenant({ doctorPhotoUrl: `${PRIMARY_ROUTE}?v=1` }, { photoUrl: PRIMARY_ROUTE })).doctorPhotoUrl,
      'Otro tenant no debe mostrar la foto demo desde settings',
    ).toBe('');
    expect(
      normalizeSite(otherTenant({}, { photoUrl: PRIMARY_ROUTE })).doctorPhotoUrl,
      'Otro tenant no debe mostrar la foto demo desde doctors[]',
    ).toBe('');
  });

  it('rechaza esquemas inseguros y solo acepta same-origin o https', () => {
    for (const unsafe of [
      'javascript:alert(1)',
      'data:image/webp;base64,AAAA',
      '//evil.example/foto.webp',
      'http://evil.example/foto.webp',
    ]) {
      expect(
        normalizeSite(payload({ doctorPhotoUrl: unsafe }, { photoUrl: unsafe })).doctorPhotoUrl,
        `Foto insegura no debe publicarse: ${unsafe}`,
      ).toBe('');
    }
    expect(normalizeSite(payload(
      { doctorPhotoUrl: 'https://media.example.com/dra-blanca-carranza.webp' },
      { photoUrl: PRIMARY_ROUTE },
    )).doctorPhotoUrl).toBe('https://media.example.com/dra-blanca-carranza.webp');
  });

  it('el fallback sin API sí muestra el derivado same-origin esperado', () => {
    expect(normalizeSite(FALLBACK_SITE).doctorPhotoUrl).toBe(PRIMARY_ROUTE);
  });

  it('la API pública selecciona doctors.photo_url y lo expone como photoUrl', () => {
    expect(publicRoute).toMatch(/SELECT id, clinic_id, full_name, specialty, professional_license, bio, photo_url, color/);
    expect(publicRoute).toMatch(/photoUrl:\s*d\.photo_url/);
  });

  it('PublicApp pasa site.doctorPhotoUrl y DoctorPhoto tiene alt, picture e iniciales si falla', () => {
    expect(publicApp).toMatch(/<DoctorPhoto\s+photoUrl=\{site\.doctorPhotoUrl\}\s+doctorName=\{doctorName\}\s*\/>/);

    const start = publicApp.indexOf('function DoctorPhoto');
    expect(start, 'Falta el componente DoctorPhoto en PublicApp').toBeGreaterThanOrEqual(0);
    const doctorPhoto = publicApp.slice(start, publicApp.indexOf('\nfunction ', start + 1));

    expect(doctorPhoto).toMatch(/if \(!photoUrl \|\| failed\)/);
    expect(doctorPhoto).toMatch(/initials/);
    expect(doctorPhoto).toMatch(/onError=\{\(\) => setFailed\(true\)\}/);
    expect(doctorPhoto).toMatch(/<picture>/);
    expect(doctorPhoto).toMatch(/type="image\/webp"/);
    expect(doctorPhoto).toMatch(/alt=\{[^}]*doctorName[^}]*\}/);
    expect(doctorPhoto).toMatch(/width=\{900\}/);
    expect(doctorPhoto).toMatch(/height=\{1100\}/);
  });

  it('toda ruta dra-blanca referenciada por la pública existe y es uno de los 4 derivados', () => {
    const referenced = [...new Set(
      [...`${publicData}\n${publicApp}`.matchAll(/\/images\/dra-blanca-carranza-[A-Za-z0-9._-]+/g)]
        .map((m) => m[0]),
    )].sort();
    expect(
      referenced,
      'La pública debe referenciar WebP/JPG 900 y WebP/JPG 720; ninguna ruta rota o extra',
    ).toEqual([...EXPECTED_ROUTES].sort());
    for (const route of referenced) {
      expect(existsSync(join(ROOT, 'public', route)), `Ruta pública rota: ${route}`).toBe(true);
    }
  });
});

describe('QA foto doctora: editor con campo de foto', () => {
  it('SiteEditor precarga la ruta primaria y expone campo editable con vista previa', () => {
    expect(siteEditor).toContain(`const DOCTOR_PHOTO_DEFAULT = '${PRIMARY_ROUTE}';`);
    expect(siteEditor).toContain('doctorPhotoUrl: DOCTOR_PHOTO_DEFAULT');
    expect(siteEditor).toContain('Foto de la doctora (URL o ruta)');
    // Etiqueta asociada por htmlFor/id (equivalente a aria-label, no más
    // laxo: el par exacto debe existir y apuntar al mismo control).
    expect(siteEditor).toMatch(/<Label htmlFor="site-doctor-photo">Foto de la doctora \(URL o ruta\)<\/Label>/);
    expect(siteEditor).toMatch(/<Input id="site-doctor-photo" value=\{String\(site\.doctorPhotoUrl \?\? ''\)\}/);
    expect(siteEditor).toMatch(/onChange=\{\(e\) => setDoctorPhotoUrl\(e\.target\.value\)\}/);
    expect(siteEditor).toMatch(/<img src=\{doctorPhotoUrl\} alt=\{`Foto de \$\{site\.doctorName \|\| 'la doctora'\}`\}/);
    expect(siteEditor).toMatch(/onError=\{\(\) => setPhotoFailed\(true\)\}/);
    expect(siteEditor).toMatch(/initialsOf\(site\.doctorName\)/);
    expect(siteEditor).toContain('Quitar foto');
    expect(siteEditor).toMatch(/setDoctorPhotoUrl\(''\)/);
    expect(siteEditor).toMatch(/setDoctorPhotoUrl\(DOCTOR_PHOTO_DEFAULT\)/);
  });

  it('el editor valida same-origin /images o https, permite vacío y persiste doctorPhotoUrl', () => {
    expect(siteEditor).toMatch(/const isValidDoctorPhotoUrl = \(raw: unknown\): boolean =>/);
    expect(siteEditor).toContain(String.raw`/^\/images\/[^/?#]+(?:\/[^/?#]+)*(?:\?[^#]*)?(?:#.*)?$/`);
    expect(siteEditor).toMatch(/seg !== '\.\.' && !\/%2e\|%2f\|%5c\/i\.test\(seg\)/);
    expect(siteEditor).toMatch(/url\.protocol === 'https:' && !!url\.hostname && !url\.username && !url\.password/);
    expect(siteEditor).toMatch(/if \(!isValidDoctorPhotoUrl\(site\.doctorPhotoUrl\)\)/);
    expect(siteEditor).toMatch(/doctorPhotoUrl:\s*String\(site\.doctorPhotoUrl \?\? ''\)\.trim\(\)/);
    expect(siteEditor).toMatch(/adminApi\.putSettings\('site', \{ value: payload \}\)/);
  });
});

describe('QA foto doctora: sin original pesado en el repo', () => {
  it('ninguna imagen del repo supera 200 KiB ni es formato de original', () => {
    const imageExts = new Set([
      '.jpg', '.jpeg', '.png', '.webp', '.avif', '.gif', '.bmp',
      '.heic', '.heif', '.tif', '.tiff',
    ]);
    const images = walk(ROOT).filter((path) => imageExts.has(extname(path).toLowerCase()));
    expect(images.length, 'No se encontraron imágenes para revisar').toBeGreaterThan(0);

    const offenders = images
      .map((path) => ({ rel: relative(ROOT, path), size: statSync(path).size }))
      .filter(({ rel, size }) => size > 200 * 1024 || /\.(?:heic|heif|tiff?)$/i.test(rel))
      .map(({ rel, size }) => `${rel} (${size} bytes)`);
    expect(
      offenders,
      `Original pesado o formato sin optimizar en el repo:\n${offenders.join('\n')}`,
    ).toEqual([]);
  });

  it('la foto no va incrustada en base64 en código, worker ni seed', () => {
    const files = [
      ...walk(join(ROOT, 'src')),
      ...walk(join(ROOT, 'worker')),
      join(ROOT, 'migrations', 'seed-demo.sql'),
    ].filter((path) => ['.ts', '.tsx', '.sql'].includes(extname(path)));
    const offenders = files
      .filter((path) => /data:image\/(?:jpeg|jpg|png|webp);base64/i.test(readFileSync(path, 'utf8')))
      .map((path) => relative(ROOT, path));
    expect(offenders, `Foto incrustada en base64: ${offenders.join(', ')}`).toEqual([]);
  });
});

describe('QA foto doctora: sin automatización por WhatsApp', () => {
  it('src/worker no contienen cliente, webhook, canal ni variables de WhatsApp', () => {
    const banned: Array<[RegExp, string]> = [
      [/\bWHATSAPP_[A-Z_]+\b/, 'variable WHATSAPP_*'],
      [/graph\.facebook\.com[^\n]*whatsapp|whatsapp[^\n]*graph\.facebook\.com/i, 'WhatsApp Cloud API'],
      [/sendWhatsApp|whatsappCloud|cloudApiWhatsapp/i, 'cliente de envío WhatsApp'],
      [/\/webhooks?\/whatsapp|whatsapp[^\n]*webhook/i, 'webhook WhatsApp'],
      [/(?:notifyChannel|notify_channel|preferredChannel|preferred_channel|channel)\s*[:=]\s*['"]whatsapp['"]/i, "canal 'whatsapp'"],
      [/['"](?:email|messenger|both)['"]\s*\|\s*['"]whatsapp['"]|['"]whatsapp['"]\s*\|\s*['"](?:email|messenger|both)['"]/i, "canal 'whatsapp' en tipo unión"],
      [/enqueueNotification\([^)]*whatsapp/i, 'notificación por WhatsApp'],
    ];
    const hits: string[] = [];
    const files = [...walk(join(ROOT, 'src')), ...walk(join(ROOT, 'worker'))]
      .filter((path) => ['.ts', '.tsx'].includes(extname(path)));

    for (const file of files) {
      readFileSync(file, 'utf8').split('\n').forEach((line, index) => {
        if (/^\s*(?:\/\/|\/\*|\*)/.test(line)) return;
        for (const [pattern, label] of banned) {
          if (pattern.test(line)) {
            hits.push(`${relative(ROOT, file)}:${index + 1} [${label}] ${line.trim().slice(0, 140)}`);
          }
        }
      });
    }
    expect(hits, `WhatsApp solo puede ser contacto visible:\n${hits.join('\n')}`).toEqual([]);
  });

  it('el seed deja WhatsApp desactivado y los canales de aviso sin WhatsApp', () => {
    expect(seed).toMatch(/"whatsapp":\s*\{"enabled": false, "automation": false/);
    for (const match of seed.matchAll(/"channels":\s*\[([^\]]*)\]/g)) {
      expect(match[1], 'Ningún canal de automatización puede ser WhatsApp').not.toMatch(/whatsapp/i);
    }
    expect(publicRoute).toMatch(/notifyChannelSchema = z\.enum\(\['email', 'messenger', 'both'\]/);
  });
});
