import { describe, expect, it } from 'vitest';
import { subtractOwnMirrors } from '../worker/routes/admin';

// Regresión 2026-12-17: citas 19:20-20:00 y 20:00-20:40 espejadas a
// Google volvían como UN ocupado freeBusy 19:20-20:40 y la agenda las
// pintaba empalmadas (cita + «Ocupado en Google»). No era doble reserva.
const ext = (id: string, s: string, e: string, doctor = 'doctor-demo') => ({
  id, doctor_id: doctor, starts_at: s, ends_at: e, start_at: s, end_at: e,
});
const mirror = (s: string, e: string, doctor = 'doctor-demo') => ({
  doctor_id: doctor, starts_at: s, ends_at: e,
});

describe('agenda: dedupe del espejo Google', () => {
  it('ocupado fusionado de dos citas contiguas desaparece completo', () => {
    const out = subtractOwnMirrors(
      [ext('x1', '2026-12-18T01:20:00.000Z', '2026-12-18T02:40:00.000Z')],
      [
        mirror('2026-12-18T01:20:00.000Z', '2026-12-18T02:00:00.000Z'),
        mirror('2026-12-18T02:00:00.000Z', '2026-12-18T02:40:00.000Z'),
      ],
    );
    expect(out).toEqual([]);
  });

  it('ocupados reales sin cita propia se conservan', () => {
    const real = [
      ext('a', '2026-12-17T22:40:00.000Z', '2026-12-17T23:10:00.000Z'),
      ext('b', '2026-12-17T23:20:00.000Z', '2026-12-17T23:50:00.000Z'),
    ];
    expect(subtractOwnMirrors(real, [
      mirror('2026-12-18T01:20:00.000Z', '2026-12-18T02:00:00.000Z'),
    ])).toEqual(real);
  });

  it('ocupado real que sobresale del espejo queda como resto visible', () => {
    const out = subtractOwnMirrors(
      [ext('x', '2026-12-18T01:20:00.000Z', '2026-12-18T03:00:00.000Z')],
      [mirror('2026-12-18T01:20:00.000Z', '2026-12-18T02:00:00.000Z')],
    );
    expect(out).toHaveLength(1);
    expect(out[0].starts_at).toBe('2026-12-18T02:00:00.000Z');
    expect(out[0].ends_at).toBe('2026-12-18T03:00:00.000Z');
  });

  it('no resta citas de otra doctora ni intervalos ilegibles', () => {
    const rows = [
      ext('x', '2026-12-18T01:20:00.000Z', '2026-12-18T02:00:00.000Z'),
      { id: 'bad', doctor_id: 'doctor-demo', starts_at: 'nope', ends_at: 'nope' },
    ];
    expect(subtractOwnMirrors(rows, [
      mirror('2026-12-18T01:20:00.000Z', '2026-12-18T02:00:00.000Z', 'otra'),
    ])).toEqual(rows);
  });
});
