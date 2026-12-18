import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DateTime } from 'luxon';

// Regresión 2026-12-17: Agenda declaraba timeZone="America/Mexico_City"
// pero sin plugin de zona horaria FullCalendar pinta en UTC: la cita de
// Cristina (2026-12-18T01:20Z = 17 dic 7:20 p.m. México) se veía
// 1:20 a.m. en Lista y Día/Semana salían libres.
describe('Agenda zona horaria America/Mexico_City', () => {
  const agenda = readFileSync(new URL('../src/admin/views/Agenda.tsx', import.meta.url), 'utf8');
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

  it('carga el plugin Luxon que hace efectiva la zona nombrada', () => {
    expect(agenda).toContain("from '@fullcalendar/luxon3'");
    expect(agenda).toMatch(/plugins=\{\[[^\]]*luxonPlugin[^\]]*\]\}/);
    expect(agenda).toContain('timeZone="America/Mexico_City"');
    expect(pkg.dependencies['@fullcalendar/luxon3']).toBeTruthy();
    expect(pkg.dependencies['luxon']).toBeTruthy();
  });

  it('convierte las citas reales de UTC a hora de México', () => {
    const cristina = DateTime.fromISO('2026-12-18T01:20:00.000Z', { zone: 'utc' })
      .setZone('America/Mexico_City');
    expect(cristina.toFormat('yyyy-MM-dd HH:mm')).toBe('2026-12-17 19:20');
    const cierre = DateTime.fromISO('2026-12-18T02:40:00.000Z', { zone: 'utc' })
      .setZone('America/Mexico_City');
    expect(cierre.toFormat('yyyy-MM-dd HH:mm')).toBe('2026-12-17 20:40');
  });
});
