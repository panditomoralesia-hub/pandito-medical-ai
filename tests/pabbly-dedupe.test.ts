/**
 * Dedupe/reconciliación Pabbly sombra (helpers puros, sin cablear al
 * endpoint todavía). Cubre los huecos de la auditoría 2026-12-15:
 * mid placeholder/constante, segundo «Hola» sin mid/timestamp,
 * adjuntos sin texto, fields_present con alias camelCase y hash de
 * message_id para reconciliar 1:1 contra Zapier. Sin PII real.
 */
import { describe, expect, it } from 'vitest';
import {
  classifyPabblyMessageId,
  pabblyAttachmentFingerprint,
  pabblyDedupeKey,
  pabblyFieldsPresent,
  pabblyKeyedHash,
  pabblyMessageIdHash,
  pabblyMidReuseSuspect,
} from '../worker/integrations/pabbly-dedupe';

const PAGE_ID = '1121622451045438';
const PSID = '1234567890123456';
const TENANT = 'tenant-1';
const NOW = 1_797_360_000_000;

const base = {
  tenantId: TENANT,
  pageId: PAGE_ID,
  psid: PSID,
  receivedAtMs: NOW,
};

describe('classifyPabblyMessageId', () => {
  it('acepta un mid con forma real', () => {
    expect(
      classifyPabblyMessageId('m_abc123def456ghi789', { pageId: PAGE_ID, psid: PSID }),
    ).toEqual({ usable: 'm_abc123def456ghi789' });
  });

  it.each([
    '{{message_id}}',
    '${message.id}',
    '<Message ID>',
    'message_id',
    'null',
    'undefined',
    'placeholder',
    'xxxxxxxx',
    'aaaaaaaa',
    'test',
  ])('rechaza placeholder %s', (raw) => {
    expect(classifyPabblyMessageId(raw, { pageId: PAGE_ID, psid: PSID }).usable)
      .toBeUndefined();
  });

  it('rechaza mid igual a la página o al remitente (id constante)', () => {
    expect(classifyPabblyMessageId(PAGE_ID, { pageId: PAGE_ID, psid: PSID }))
      .toEqual({ rejected: 'equals_page' });
    expect(classifyPabblyMessageId(PSID, { pageId: PAGE_ID, psid: PSID }))
      .toEqual({ rejected: 'equals_sender' });
  });

  it('rechaza vacío, corto y con espacios internos', () => {
    expect(classifyPabblyMessageId(undefined, {})).toEqual({ rejected: 'empty' });
    expect(classifyPabblyMessageId('  ', {})).toEqual({ rejected: 'empty' });
    expect(classifyPabblyMessageId('mid-1', {})).toEqual({ rejected: 'too_short' });
    expect(classifyPabblyMessageId('hola mundo otra vez', {}))
      .toEqual({ rejected: 'malformed' });
  });
});

describe('pabblyDedupeKey', () => {
  it('mid válido: dedupe fuerte estable y hash reconciliable', async () => {
    const a = await pabblyDedupeKey({ ...base, messageId: 'm_abc123def456', text: 'Hola' });
    const b = await pabblyDedupeKey({
      ...base, messageId: 'm_abc123def456', text: 'Hola', receivedAtMs: NOW + 999_999,
    });
    expect(a.quality).toBe('strong_mid');
    expect(a.externalEventId).toMatch(/^pabbly-shadow:[0-9a-f]{64}$/);
    expect(b.externalEventId).toBe(a.externalEventId);
    expect(a.messageIdSha256).toBe(await pabblyMessageIdHash('m_abc123def456'));
    // La clave sombra jamás lleva el mid crudo: no bloquea a Zapier.
    expect(a.externalEventId).not.toContain('m_abc123def456');
  });

  it('mid placeholder no deduplica todo: cae a nivel medio/débil', async () => {
    const a = await pabblyDedupeKey({
      ...base, messageId: '{{message_id}}', text: 'Hola', timestampMs: NOW,
    });
    const b = await pabblyDedupeKey({
      ...base, messageId: '{{message_id}}', text: 'Quiero cita', timestampMs: NOW + 1000,
    });
    expect(a.quality).toBe('medium_ts');
    expect(a.messageIdRejected).toBe('placeholder');
    expect(a.messageIdSha256).toBeUndefined();
    expect(b.externalEventId).not.toBe(a.externalEventId);
  });

  it('sin mid ni timestamp: segundo «Hola» minutos después no colisiona', async () => {
    const a = await pabblyDedupeKey({ ...base, text: 'Hola' });
    const retrySameMinute = await pabblyDedupeKey({
      ...base, text: 'Hola', receivedAtMs: NOW + 5_000,
    });
    const later = await pabblyDedupeKey({
      ...base, text: 'Hola', receivedAtMs: NOW + 5 * 60_000,
    });
    expect(a.quality).toBe('weak_bucket');
    expect(retrySameMinute.externalEventId).toBe(a.externalEventId);
    expect(later.externalEventId).not.toBe(a.externalEventId);
  });

  it('con timestamp: reintento deduplica, otro instante no', async () => {
    const a = await pabblyDedupeKey({ ...base, text: 'Hola', timestampMs: NOW });
    const retry = await pabblyDedupeKey({
      ...base, text: 'Hola', timestampMs: NOW, receivedAtMs: NOW + 999_999,
    });
    const other = await pabblyDedupeKey({ ...base, text: 'Hola', timestampMs: NOW + 60_000 });
    expect(a.quality).toBe('medium_ts');
    expect(retry.externalEventId).toBe(a.externalEventId);
    expect(other.externalEventId).not.toBe(a.externalEventId);
  });

  it('adjuntos sin texto: dos fotos distintas no colisionan', async () => {
    const foto = (id: string) => [{ type: 'image', payload_id: id }];
    const a = await pabblyDedupeKey({ ...base, attachments: foto('foto-1'), timestampMs: NOW });
    const b = await pabblyDedupeKey({ ...base, attachments: foto('foto-2'), timestampMs: NOW });
    const dos = await pabblyDedupeKey({
      ...base,
      attachments: [...foto('foto-1'), ...foto('foto-1')],
      timestampMs: NOW,
    });
    expect(a.attachmentFingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(b.externalEventId).not.toBe(a.externalEventId);
    expect(dos.externalEventId).not.toBe(a.externalEventId);
  });

  it('otro tenant/página con el mismo mid no comparte clave sombra', async () => {
    const a = await pabblyDedupeKey({ ...base, messageId: 'm_abc123def456' });
    const b = await pabblyDedupeKey({
      ...base, tenantId: 'tenant-2', messageId: 'm_abc123def456',
    });
    expect(b.externalEventId).not.toBe(a.externalEventId);
    // Pero el hash de reconciliación sí es el mismo: join 1:1 por mid.
    expect(b.messageIdSha256).toBe(a.messageIdSha256);
  });
});

describe('pabblyAttachmentFingerprint', () => {
  it('ignora el query firmado de la URL y no expone la URL', async () => {
    const a = await pabblyAttachmentFingerprint([
      { type: 'image', url: 'https://cdn.example.invalid/x.jpg?sig=aaa' },
    ]);
    const b = await pabblyAttachmentFingerprint([
      { type: 'image', url: 'https://cdn.example.invalid/x.jpg?sig=bbb' },
    ]);
    expect(a).toBe(b);
    expect(a).not.toContain('example.invalid');
  });

  it('sin adjuntos no hay huella; sin identidad distingue conteo/tipo', async () => {
    expect(await pabblyAttachmentFingerprint([])).toBeUndefined();
    const una = await pabblyAttachmentFingerprint([{ type: 'image' }]);
    const sticker = await pabblyAttachmentFingerprint([{ type: 'sticker' }]);
    expect(una).not.toBe(sticker);
  });
});

describe('pabblyFieldsPresent', () => {
  it('camelCase cuenta como presente (antes mentía)', () => {
    const { fields_present, aliases_present } = pabblyFieldsPresent({
      recipientId: PAGE_ID,
      senderId: PSID,
      messageId: 'm_abc123def456',
      messageText: 'Hola',
      createdAt: '2026-12-15T12:00:00Z',
      isEcho: false,
    });
    expect(fields_present).toEqual([
      'page_id', 'sender_id', 'message_id', 'text', 'timestamp', 'is_echo',
    ]);
    expect(aliases_present).toContain('messageId');
    expect(aliases_present).toContain('isEcho');
  });

  it('anidados message/sender/recipient y message string', () => {
    const { fields_present, aliases_present } = pabblyFieldsPresent({
      recipient: { id: PAGE_ID },
      sender: { id: PSID },
      message: { mid: 'm_abc123def456', text: 'Hola', is_echo: false },
    });
    expect(fields_present).toContain('message_id');
    expect(aliases_present).toContain('message.mid');
    expect(pabblyFieldsPresent({ message: 'Hola' }).fields_present).toContain('text');
  });

  it('id pelón se delata en aliases pero no cuenta como message_id', () => {
    const { fields_present, aliases_present } = pabblyFieldsPresent({
      page_id: PAGE_ID, sender_id: PSID, id: PAGE_ID, text: 'Hola',
    });
    expect(fields_present).not.toContain('message_id');
    expect(aliases_present).toContain('id');
  });

  it('vacíos no cuentan: string de espacios ni attachments []', () => {
    const { fields_present } = pabblyFieldsPresent({
      page_id: PAGE_ID, sender_id: PSID, text: '   ', attachments: [],
    });
    expect(fields_present).toEqual(['page_id', 'sender_id']);
  });

  it('data vacío no tapa el payload; data con campos sí desenvuelve', () => {
    expect(
      pabblyFieldsPresent({ data: {}, page_id: PAGE_ID, text: 'Hola' }).fields_present,
    ).toContain('page_id');
    expect(
      pabblyFieldsPresent({ data: { pageId: PAGE_ID, messageText: 'Hola' } }).fields_present,
    ).toEqual(['page_id', 'text']);
  });
});

describe('reconciliación y hashes', () => {
  it('mid reutilizado con otro remitente/texto es sospechoso', () => {
    const fila = { messageIdSha256: 'a'.repeat(64), senderHash: 's1', textHash: 't1' };
    expect(pabblyMidReuseSuspect(fila, { ...fila })).toBe(false);
    expect(pabblyMidReuseSuspect(fila, { ...fila, senderHash: 's2' })).toBe(true);
    expect(pabblyMidReuseSuspect(fila, { ...fila, textHash: 't2' })).toBe(true);
    expect(pabblyMidReuseSuspect(fila, { ...fila, messageIdSha256: 'b'.repeat(64) }))
      .toBe(false);
  });

  it('hash con clave: estable con el secreto, distinto sin él', async () => {
    const a = await pabblyKeyedHash('secreto-de-prueba', PSID);
    const b = await pabblyKeyedHash('secreto-de-prueba', PSID);
    const c = await pabblyKeyedHash('otro-secreto', PSID);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(b).toBe(a);
    expect(c).not.toBe(a);
  });
});
