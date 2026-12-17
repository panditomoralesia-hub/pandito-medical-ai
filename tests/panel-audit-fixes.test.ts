import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
const read=(p:string)=>readFileSync(new URL(`../${p}`,import.meta.url),'utf8');
describe('auditoría panel: recortes, canales, textos, horas y botones',()=>{
 it('conversaciones usa hora México 12h y nombra Zernio sin decir token',()=>{
  const s=read('src/admin/views/Conversations.tsx');
  expect(s).toContain("timeZone:'America/Mexico_City'");
  expect(s).toContain('accepted_by_zernio');
  expect(s).not.toContain('token presente, sin verificar en vivo');
  expect(s).toContain('Escribe un mensaje para poder enviar');
 });
 it('estado Messenger manda el transporte activo, no credenciales ajenas',()=>{
  const s=read('worker/routes/admin.ts');
  expect(s).toContain('Transporte activo:');
  expect(s).toContain('loadMessengerProvider(c.env, tenant)');
  expect(s).not.toContain('modo sombra/piloto lo manda settings');
 });
 it('CSS evita recorte semana/conversaciones y envuelve textos',()=>{
  const s=read('src/admin/admin.css');
  expect(s).toContain('.fc-timeGridWeek-view .fc-scrollgrid');
  expect(s).toContain('overflow-wrap: anywhere');
  expect(s).toContain('.wa-thread-head { flex-wrap: wrap; }');
 });
 it('botones apagados explican requisito',()=>{
  expect(read('src/admin/views/Results.tsx')).toContain('Primero confirma a qué paciente pertenece');
  expect(read('src/admin/views/Hours.tsx')).toContain('Haz un cambio en el horario');
  expect(read('src/admin/views/SiteEditor.tsx')).toContain('Haz un cambio en esta sección');
  expect(read('src/admin/views/System.tsx')).toContain('Marca al menos un calendario');
 });
});
