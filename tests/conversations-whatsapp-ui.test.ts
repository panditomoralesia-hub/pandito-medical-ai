import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
const ui = readFileSync('src/admin/views/Conversations.tsx','utf8');
const css = readFileSync('src/admin/admin.css','utf8');
describe('conversaciones estilo WhatsApp',()=>{
 it('lista, buscador, no leídos y estado',()=>{expect(ui).toContain('wa-shell');expect(ui).toContain('Buscar paciente o mensaje');expect(ui).toContain('wa-unread');expect(ui).toContain('shortStatus');});
 it('burbujas paciente Inés humano con hora',()=>{expect(ui).toContain('wa-bubble-patient');expect(ui).toContain('wa-bubble-ines');expect(ui).toContain('wa-bubble-human');expect(ui).toContain('clockOf(at)');});
 it('conserva pausa devolver responder y móvil',()=>{expect(ui).toContain("toggleAi('pause')");expect(ui).toContain("toggleAi('resume')");expect(ui).toContain('replyConversation');expect(css).toContain('@media(min-width:1024px)');});
});
