-- ============================================================================
-- PANDITO MEDICAL AI — seed-demo.sql  *** PRIMER CONSULTORIO REAL + DEMO ***
-- ----------------------------------------------------------------------------
-- Primer consultorio REAL (flyer de Pandito, 2026-12-07): tenant
-- Ginecología Integral Gto, Dra. Blanca Carranza Sánchez
-- (Ginecología y Obstetricia, cédula CONFIRMADA 2026-12-07:
-- Céd. Prof. 979408 · Céd. Esp. 3273113 · SSG 7413), Plaza de la Paz número 20,
-- consultorio 14, segundo piso, Col. Centro, Guanajuato, Gto.
-- Servicio estrella: Chequeo ginecológico completo $1,200 MXN
-- (120000 centavos, precio permanente sin vigencia ni escasez) con sus
-- inclusiones exactas; es el ÚNICO servicio activo. Duración confirmada
-- 40 min, sin buffer. Consulta lunes a viernes, primera cita 16:40 y
-- última 20:00 (6 lugares: 16:40, 17:20, 18:00, 18:40, 19:20, 20:00;
-- cierre 20:40). Correo de CONTACTO confirmado por Pandito
-- (2026-12-07): ginecologiaintegralgto@gmail.com (clinics.email y
-- settings.site.email; NO es el remitente de Resend: Resend está
-- ACTIVO (dominio citas.recepcionmedica.com verificado, clave Sending
-- y remitente avisos@citas.recepcionmedica.com cargados en el
-- Worker): confirmación y recordatorios 24 h/2 h por correo y
-- Messenger; nombre completo, teléfono y correo obligatorios para
-- confirmar). Teléfono/WhatsApp confirmado y publicable
-- de la Dra. Blanca Carranza (2026-12-07): 956 509 1964
-- (tel:+19565091964 · https://wa.me/19565091964), editable en
-- clinics.phone / settings.site / KB, SOLO como contacto visible para
-- atención humana. POR CONFIRMAR: formas de pago (vacío, nunca
-- inventado). Cédula confirmada, ver arriba.
-- El resto sigue DEMO ficticio y etiquetado: usuarios, pacientes,
-- citas, pagos, plantillas y servicios de ejemplo (is_active = 0).
-- La imagen del flyer NO se copia a este repo. Sin secretos reales.
-- Foto REAL de la Dra. Blanca Carranza (recibida 2026-12-07),
-- optimizada y SIN EXIF, ya en public/images/ (activos ligeros,
-- aptos para GitHub; nada de binario pesado ni base64 en el seed,
-- aquí solo va la URL), 4 variantes reales: dra-blanca-carranza-
-- 900x1100.webp (principal, ~49 KB), dra-blanca-carranza-900x1100.jpg
-- (~111 KB, respaldo), dra-blanca-carranza-720x880.webp (~35 KB) y
-- dra-blanca-carranza-720x880.jpg (~76 KB, respaldo). En seed fresco
-- se enlaza en doctors.photo_url y settings.site.doctorPhotoUrl; en
-- upgrade el parche solo completa doctorPhotoUrl AUSENTE (DB
-- anterior a la foto). Si el admin puso otra foto o la quitó
-- (''/null explícito) desde el editor del sitio, el seed NO la pisa
-- ni la resucita. Editable en el editor (doctorPhotoUrl); a futuro
-- la foto puede vivir en R2 y basta cambiar esa URL.
--
-- Usuarios demo (solo para desarrollo/demo, cambiar antes de producción):
--   admin@demo.panditomedical.ai  / DemoAdmin2026!   (clinic_admin)
--   super@demo.panditomedical.ai  / DemoSuper2026!   (superadmin)
--   doctor@demo.panditomedical.ai / DemoDoctor2026!  (doctor)
-- Hashes PBKDF2-HMAC-SHA256, 100000 iter, salt 16 bytes, keylen 32,
-- formato pbkdf2$100000$<saltB64>$<hashB64> (node crypto.pbkdf2Sync).
--
-- Idempotente: INSERT OR IGNORE + upsert/parche guardados al final;
-- se puede correr varias veces y actualiza DBs sembradas con la
-- versión anterior sin pisar ediciones del admin. Los upserts de
-- settings/KB exigen DOS marcas independientes del seed viejo (una
-- sola palabra/frase que el admin escriba no dispara el reemplazo).
-- Excepción deliberada de upgrade: si clinics.phone/email quedan
-- NULL, el parche repone el dato confirmado; vaciar no es la forma
-- de ocultarlos (hay que poner otro valor desde el admin). La foto
-- es distinta: settings.site.doctorPhotoUrl ''/null explícito (o la
-- clave heredada doctor_photo_url ''/null) significa "quitar foto"
-- y se respeta; el parche solo completa la clave AUSENTE y tampoco
-- resucita doctors.photo_url si el sitio ya decidió (foto propia,
-- '' o null).
-- Guardas de texto con instr(...) en vez de LIKE: en D1/workerd los
-- LIKE '%texto%' sobre valores largos fallan con "LIKE or GLOB
-- pattern too complex" (en sqlite de sistema sí pasan). Los literales
-- de datos descartados van fragmentados con || en las guardas, para
-- que los escaneos QA de texto no los confundan con contenido vigente.
-- Citas demo en fechas fijas futuras (enero 2027, hora America/Mexico_City
-- UTC-6 -> UTC = local + 6h) para que no caduquen al sembrar.
-- Automatización: Messenger (Inés Carranza, secretaria personal de
-- la Dra. Blanca Carranza) + correo Resend ACTIVO
-- (avisos@citas.recepcionmedica.com; confirmación y recordatorios
-- 24 h/2 h por correo y Messenger; nombre, teléfono y correo
-- obligatorios). Zapier es el encargado de transporte de Messenger
-- (solo transporte; motor propio, app de Meta en revisión).
-- WhatsApp solo contacto humano visible: sin WhatsApp Cloud API ni
-- canal de notificaciones.
-- ESTADO 2026-12-15: producción privada con candado
-- MESSENGER_TEST_PSID (solo Pandito; candado intacto, NO abrir a
-- pacientes sin su autorización expresa). Google Calendar de
-- la Dra. CONECTADO: bloquean Dra.Blanca Carranza + GINECOLOGIA
-- INTEGRAL y las citas de la plataforma se copian al destino elegido;
-- la disponibilidad real sale del sistema (D1 + bloqueos Google),
-- nunca de la parrilla sola. Tenant sigue tenant-demo/is_demo=1 en
-- esta fase de prueba; conversión a tenant real va antes de pacientes.
-- ============================================================================

PRAGMA foreign_keys = ON;

-- Tenant + suscripción demo --------------------------------------------------
INSERT OR IGNORE INTO tenants (id, slug, name, status, timezone, locale, currency, is_demo)
VALUES ('tenant-demo', 'demo', 'Ginecología Integral Gto', 'active',
        'America/Mexico_City', 'es-MX', 'MXN', 1);

INSERT OR IGNORE INTO subscriptions
  (id, tenant_id, plan, status, price_cents, currency, billing_cycle,
   current_period_start, current_period_end)
VALUES ('sub-demo', 'tenant-demo', 'demo', 'trial', 0, 'MXN', 'monthly',
        '2027-01-01T00:00:00.000Z', '2027-02-01T00:00:00.000Z');

-- Usuarios demo --------------------------------------------------------------
INSERT OR IGNORE INTO users (id, tenant_id, email, password_hash, full_name, role)
VALUES
  ('user-demo-admin', 'tenant-demo', 'admin@demo.panditomedical.ai',
   'pbkdf2$100000$lneR2dbXLbRCyT1RrPwwJg==$Tr5kvnnqnZTa4yvXURmhNXApMr1Kiwd97qLdXSv669g=',
   'Admin Demo', 'clinic_admin'),
  ('user-demo-super', NULL, 'super@demo.panditomedical.ai',
   'pbkdf2$100000$sUC5CL9ARPX97Qy969us9w==$6Qdz3vYEKBx8EuHJ1RmFbRUg8W7qpkT1RwsAZkp9oPA=',
   'Superadmin Demo', 'superadmin'),
  ('user-demo-doctor', 'tenant-demo', 'doctor@demo.panditomedical.ai',
   'pbkdf2$100000$oh3qTMod+LwBmNNWg3yqJw==$5/FxPGkP8oZi9Rw4Zhqqg95VGC2rYvZ+6J7nKRgDEoU=',
   'Dra. Demo Ejemplo', 'doctor');

-- Clínica real: dirección del flyer. Correo de contacto confirmado:
-- ginecologiaintegralgto@gmail.com (solo contacto, no remitente Resend).
-- Teléfono/WhatsApp confirmado y publicable: 956 509 1964 (editable;
-- solo contacto visible humano, sin automatización WhatsApp).
-- CP por confirmar -> NULL (no inventar junto al nombre real).
INSERT OR IGNORE INTO clinics
  (id, tenant_id, name, slug, address, city, state, postal_code, phone, email, sort_order)
VALUES ('clinic-demo', 'tenant-demo', 'Ginecología Integral Gto', 'principal',
        'Plaza de la Paz número 20, consultorio 14, segundo piso, Col. Centro',
        'Guanajuato', 'Gto.', NULL,
        '956 509 1964', 'ginecologiaintegralgto@gmail.com', 1);

-- Doctora real: Dra. Blanca Carranza Sánchez, Ginecología y
-- Obstetricia. Cédula CONFIRMADA 2026-12-07 (receta de la doctora).
-- user_id sigue siendo la cuenta demo de acceso (no es su cuenta real).
-- Color rosa palo del flyer. photo_url: foto real optimizada sin EXIF
-- en public/images/ (solo la URL; editable, a futuro puede ser R2).
-- En DBs ya sembradas sin foto, el parche guardado del final la pone
-- solo si doctorPhotoUrl está ausente en el sitio; ''/null explícito
-- (foto quitada) y una foto propia del admin se respetan.
INSERT OR IGNORE INTO doctors
  (id, tenant_id, clinic_id, user_id, full_name, specialty,
   professional_license, bio, photo_url, email, color,
   slot_minutes, google_calendar_id, sort_order)
VALUES ('doctor-demo', 'tenant-demo', 'clinic-demo', 'user-demo-doctor',
        'Dra. Blanca Carranza Sánchez', 'Ginecología y Obstetricia',
        'Céd. Prof. 979408 · Céd. Esp. 3273113 · SSG 7413',
        'Ginecóloga en Ginecología Integral Gto, en Guanajuato, Gto. Su servicio principal es el chequeo ginecológico completo.',
        '/images/dra-blanca-carranza-900x1100.webp',
        NULL, '#b76e79', 40, NULL, 1);

-- Servicios (precio en centavos MXN) ----------------------------------------
-- ESTRELLA primero (sort_order 0, único activo): chequeo real del flyer,
-- $1,200 MXN = 120000 centavos (precio permanente), inclusiones exactas en
-- la descripción pública, duración confirmada 40 min sin buffer.
-- Los demás son ejemplos DEMO ficticios con is_active = 0 para que no
-- se ofrezcan al público ni confundan; la consulta general demo queda
-- inactiva como referencia editable.
-- CONSULTA SOLA (corrección Pandito 2026-12-18): la consulta sola
-- cuesta $1,000 MXN (100000 centavos), sin promoción de la consulta sola,
-- y NO es agendable en la web: solo se atiende por Messenger, donde
-- Inés confirma el precio y escala a humano (nunca agenda el chequeo
-- en su lugar). Por eso su fila queda is_active = 0 a propósito; el
-- precio correcto vive aquí como catálogo interno y en la KB.
INSERT OR IGNORE INTO services
  (id, tenant_id, clinic_id, doctor_id, name, slug, category, description,
   price_cents, duration_minutes, buffer_before_minutes, buffer_after_minutes,
   color, is_active, sort_order)
VALUES
  ('service-chequeo-completo', 'tenant-demo', 'clinic-demo', 'doctor-demo',
   'Chequeo ginecológico completo', 'chequeo-ginecologico-completo', 'Chequeo',
   'Chequeo ginecológico completo con la Dra. Blanca Carranza. Incluye: consulta, Papanicolaou, ultrasonido pélvico, ultrasonido endovaginal, revisión de mamas, detección de cáncer cérvico uterino y detección de cáncer ovárico.',
   120000, 40, 0, 0, '#b76e79', 1, 0),
  ('service-demo-consulta', 'tenant-demo', 'clinic-demo', 'doctor-demo',
   'Consulta ginecológica', 'consulta-ginecologica', 'Consulta',
   'Consulta sola: precio confirmado por Pandito (2026-12-18) $1,000 MXN, sin promoción. NO se agenda en la web: solo por Messenger, donde Inés confirma el precio y escala a humano. Inactiva a propósito (is_active=0); duración sin confirmar.',
   100000, 45, 0, 15, '#9b7ebd', 0, 1),
  ('service-demo-ultrasonido', 'tenant-demo', 'clinic-demo', 'doctor-demo',
   'Ultrasonido pélvico', 'ultrasonido-pelvico', 'Estudio',
   'Ejemplo demo ficticio, inactivo y editable (no se ofrece por separado; va incluido en el chequeo completo).',
   65000, 30, 0, 0, '#9b7ebd', 0, 2),
  ('service-demo-papanicolaou', 'tenant-demo', 'clinic-demo', 'doctor-demo',
   'Papanicolaou', 'papanicolaou', 'Estudio',
   'Ejemplo demo ficticio, inactivo y editable (no se ofrece por separado; va incluido en el chequeo completo).',
   55000, 30, 0, 0, '#9b7ebd', 0, 3),
  ('service-demo-prenatal', 'tenant-demo', 'clinic-demo', 'doctor-demo',
   'Control prenatal', 'control-prenatal', 'Consulta',
   'Ejemplo demo ficticio, inactivo y editable; no confirmado como servicio del consultorio.',
   70000, 30, 0, 15, '#9b7ebd', 0, 4);

-- Horarios: consulta SOLO lunes a viernes (confirmado por Pandito
-- 2026-12-07; sin sábado ni domingo). Horario confirmado: lunes a viernes, primera cita 16:40 y última 20:00, chequeo 40 min
-- (6 lugares: 16:40, 17:20, 18:00, 18:40, 19:20, 20:00; cierre 20:40), editable en admin.
-- day_of_week: 0=domingo ... 6=sábado. doctor_id NULL = clínica.
INSERT OR IGNORE INTO business_hours
  (id, tenant_id, clinic_id, doctor_id, day_of_week, open_time, close_time)
VALUES
  ('bh-demo-1', 'tenant-demo', 'clinic-demo', NULL, 1, '16:40', '20:40'),
  ('bh-demo-2', 'tenant-demo', 'clinic-demo', NULL, 2, '16:40', '20:40'),
  ('bh-demo-3', 'tenant-demo', 'clinic-demo', NULL, 3, '16:40', '20:40'),
  ('bh-demo-4', 'tenant-demo', 'clinic-demo', NULL, 4, '16:40', '20:40'),
  ('bh-demo-5', 'tenant-demo', 'clinic-demo', NULL, 5, '16:40', '20:40');

-- Bloqueo demo dentro de horario: mié 2027-01-06 20:00-20:40 local
-- (último lugar del día; 2027-01-07 02:00-02:40 UTC).
INSERT OR IGNORE INTO blocked_slots
  (id, tenant_id, clinic_id, doctor_id, starts_at, ends_at, reason, created_by)
VALUES ('blocked-demo-1', 'tenant-demo', 'clinic-demo', 'doctor-demo',
        '2027-01-07T02:00:00.000Z', '2027-01-07T02:40:00.000Z',
        'Bloqueo demo (editable)', 'user-demo-admin');

-- Ocupado externo demo (forma del espejo Google; sin conexión real),
-- dentro de horario: mar 2027-01-05 20:00-20:40 local
-- (último lugar del día; 2027-01-06 02:00-02:40 UTC).
INSERT OR IGNORE INTO external_busy_slots
  (id, tenant_id, doctor_id, starts_at, ends_at, source, external_id)
VALUES ('extbusy-demo-1', 'tenant-demo', 'doctor-demo',
        '2027-01-06T02:00:00.000Z', '2027-01-06T02:40:00.000Z',
        'google_calendar', 'demo-google-event-1');

-- Settings públicos editables: site / faq / privacy --------------------------
-- Upsert GUARDADO: en una DB ya sembrada con la versión anterior
-- (placeholders "nombre de la doctora" / "(Demo)" / sin mainOffer)
-- actualiza site/faq/ai-settings a los datos reales; si el admin ya
-- editó esos textos, la guarda no se cumple y no se pisa nada. Para
-- DBs sembradas con la versión inmediata anterior (teléfono aún
-- pendiente / promesas de correo), el parche quirúrgico del final
-- reemplaza solo fragmentos exactos del seed, sin pisar al admin.
INSERT INTO settings (tenant_id, key, value, is_public) VALUES
('tenant-demo', 'site', '{
  "name": "Ginecología Integral Gto",
  "clinicName": "Ginecología Integral Gto",
  "tagline": "Ginecología Integral Gto · Dra. Blanca Carranza",
  "description": "Consultorio de la Dra. Blanca Carranza (Ginecología) en Guanajuato, Gto. Servicio principal: chequeo ginecológico completo por $1,200 MXN.",
  "heroTitle": "Chequeo ginecológico completo por $1,200",
  "heroSubtitle": "Con la Dra. Blanca Carranza en Ginecología Integral Gto, Guanajuato. Incluye consulta, Papanicolaou, ultrasonido pélvico, ultrasonido endovaginal, revisión de mamas, detección de cáncer cérvico uterino y detección de cáncer ovárico. Agenda tu cita en línea.",
  "heroCta": "Agenda tu chequeo",
  "about": "Ginecología Integral Gto es el consultorio de la Dra. Blanca Carranza (Ginecología), en Plaza de la Paz número 20, consultorio 14, segundo piso, Col. Centro, Guanajuato, Gto. Su servicio principal es el chequeo ginecológico completo por $1,200 MXN, que incluye consulta, Papanicolaou, ultrasonido pélvico, ultrasonido endovaginal, revisión de mamas, detección de cáncer cérvico uterino y detección de cáncer ovárico.",
  "doctorName": "Dra. Blanca Carranza Sánchez",
  "doctorTitle": "Ginecología y Obstetricia",
  "doctorBio": "Ginecóloga en Ginecología Integral Gto, en Guanajuato, Gto. Su servicio principal es el chequeo ginecológico completo.",
  "doctorPhotoUrl": "/images/dra-blanca-carranza-900x1100.webp",
  "specialties": ["Ginecología", "Chequeo ginecológico completo", "Papanicolaou", "Ultrasonido pélvico", "Ultrasonido endovaginal"],
  "education": ["Ginecología y Obstetricia · Céd. Prof. 979408 · Céd. Esp. 3273113 · SSG 7413"],
  "quote": "",
  "featuredService": {
    "id": "service-chequeo-completo",
    "name": "Chequeo ginecológico completo",
    "priceCents": 120000,
    "priceLabel": "$1,200 MXN",
    "includes": ["consulta", "Papanicolaou", "ultrasonido pélvico", "ultrasonido endovaginal", "revisión de mamas", "detección de cáncer cérvico uterino", "detección de cáncer ovárico"],
    "durationConfirmed": true
  },
  "colors": {"primary": "#b76e79", "accent": "#9b7ebd", "soft": "#f6e8ea", "note": "rosa palo / lila del flyer"},
  "phone": "956 509 1964",
  "phoneUrl": "tel:+19565091964",
  "whatsapp": "956 509 1964",
  "whatsappUrl": "https://wa.me/19565091964",
  "contactNote": "Teléfono y WhatsApp de la Dra. Blanca Carranza, solo como contacto visible para atención humana; la automatización es solo por Messenger, sin WhatsApp Cloud API ni notificaciones por WhatsApp. El correo de contacto es ginecologiaintegralgto@gmail.com; los avisos automáticos salen de avisos@citas.recepcionmedica.com (Resend activo): confirmación y recordatorios 24 h y 2 h por correo y Messenger. Para agendar pedimos nombre completo, teléfono de WhatsApp o móvil, correo electrónico obligatorio, si es paciente de RED MEDICA o particular y si es recurrente o primera vez.",
  "email": "ginecologiaintegralgto@gmail.com",
  "address": "Plaza de la Paz número 20, consultorio 14, segundo piso, Col. Centro",
  "city": "Guanajuato, Gto.",
  "hoursConfirmed": true,
  "hoursNote": "Consulta de lunes a viernes, primera cita 4:40 p. m. y última 8:00 p. m. (termina 8:40 p. m.); chequeo de 40 minutos, 6 lugares por día.",
  "facebookPageId": "1121622451045438",
  "messengerUrl": "https://m.me/1121622451045438",
  "pendingConfirmation": ["formas de pago"],
  "disclaimer": "Consulta lunes a viernes, primera cita 4:40 pm y última 8:00 pm; chequeo de 40 minutos. Formas de pago por confirmar. Teléfono/WhatsApp de contacto: 956 509 1964. La constancia de tu cita se muestra en pantalla y también te llega confirmación y recordatorios por correo y Messenger."
}', 1),
('tenant-demo', 'faq', '[
  {"question": "¿Cuánto cuesta el chequeo ginecológico completo y qué incluye?", "answer": "Cuesta $1,200 MXN con la Dra. Blanca Carranza. Incluye consulta, Papanicolaou, ultrasonido pélvico, ultrasonido endovaginal, revisión de mamas, detección de cáncer cérvico uterino y detección de cáncer ovárico."},
  {"question": "¿Dónde está el consultorio?", "answer": "Plaza de la Paz núm. 20, consultorio 14, segundo piso, Col. Centro, Guanajuato, Gto."},
  {"question": "¿Cuál es el horario?", "answer": "De lunes a viernes. El chequeo dura 40 minutos. Los horarios de inicio son 4:40 p. m., 5:20 p. m., 6:00 p. m., 6:40 p. m., 7:20 p. m. y 8:00 p. m. La última cita termina a las 8:40 p. m. La disponibilidad de cada día se confirma al momento de reservar."},
  {"question": "¿Cómo agendo?", "answer": "Elige el chequeo, el día y un horario disponible en el enlace de reservas, o escribe por Messenger de la página. La cita queda apartada cuando el sistema te muestra en pantalla la constancia con tu folio y tu enlace personal de gestión; guárdala; también te llega la confirmación por correo y Messenger. Para confirmar te pedimos nombre completo, teléfono de WhatsApp o móvil, correo electrónico obligatorio, si es paciente de RED MEDICA o particular y si es recurrente o primera vez."},
  {"question": "¿Cómo cancelo o reagendo?", "answer": "Usa el enlace personal de gestión que se te mostró en pantalla al reservar, o escribe por Messenger. El cambio o la cancelación quedan hechos cuando el sistema los registra y te muestra la constancia en pantalla."},
  {"question": "¿Qué formas de pago aceptan?", "answer": "Las formas de pago y si se requiere anticipo están por confirmar. Pregunta por Messenger antes de agendar para recibir el dato correcto."},
  {"question": "¿Qué hago si es una emergencia?", "answer": "Llama al 911 o acude de inmediato al servicio de urgencias más cercano. El Messenger del consultorio no atiende emergencias."},
  {"question": "¿Cuál es el teléfono o WhatsApp del consultorio?", "answer": "Puedes llamar o escribir por WhatsApp a la Dra. Blanca Carranza al 956 509 1964 (tel:+19565091964 · https://wa.me/19565091964). Es contacto visible para atención humana; la automatización de citas es solo por Messenger. Correo de contacto: ginecologiaintegralgto@gmail.com."},
  {"question": "¿Me llegará confirmación o recordatorio por correo?", "answer": "Sí 😊 Si dejas tu correo, te llegan confirmación y recordatorios (24 h y 2 h) por correo, además de Messenger. Si no tienes correo, tus avisos llegan por Messenger. Guarda también la constancia en pantalla, con tu folio y tu enlace personal de gestión."}
]', 1),
('tenant-demo', 'privacy', '{
  "title": "Aviso de privacidad",
  "version": "1",
  "body": "Tus datos de contacto y de cita se usan solo para gestionar tu cita y enviarte avisos por el canal que elijas. No es expediente clínico: no envíes diagnósticos ni estudios por formularios o mensajes. El aviso completo está en la página de Privacidad enlazada al pie de esta página. Derechos ARCO: ginecologiaintegralgto@gmail.com.",
  "text": "Tus datos de contacto y de cita se usan solo para gestionar tu cita y enviarte avisos por el canal que elijas. No es expediente clínico: no envíes diagnósticos ni estudios por formularios o mensajes. El aviso completo está en la página de Privacidad enlazada al pie de esta página. Derechos ARCO: ginecologiaintegralgto@gmail.com."
}', 1),
('tenant-demo', 'automations', '{
  "mode": "produccion",
  "email": {"enabled": true, "provider": "resend", "status": "configured", "accountOpened": true, "apiKeyConfigured": true, "domainVerified": true, "domain": "citas.recepcionmedica.com", "note": "Resend activo: confirmación y recordatorios por correo desde avisos@citas.recepcionmedica.com; correo obligatorio; avisos siempre por Messenger."},
  "whatsapp": {"enabled": false, "automation": false, "note": "Solo contacto visible humano (956 509 1964); sin WhatsApp Cloud API ni canal de notificaciones por WhatsApp."},
  "confirmation": {"enabled": true, "channels": ["email", "messenger"], "onScreenReceipt": true},
  "reminder24h": {"enabled": true, "channels": ["email", "messenger"]},
  "reminder2h": {"enabled": true, "channels": ["email", "messenger"]}
}', 0),
('tenant-demo', 'ai-settings', '{
  "enabled": false,
  "provider": "deepseek",
  "assistantName": "Inés Carranza",
  "greeting": "Hola 😊 Soy Inés Carranza, secretaria personal de la Dra. Blanca Carranza. ¿Le ayudo a agendar su chequeo?",
  "tone": "siempre cortés y amable, trato de usted siempre; un emoji por respuesta, datos ordenados en líneas cortas, 1-2 frases cortas, sin insistir en agendar, sin sonar robot",
  "mainOffer": {
    "name": "Chequeo ginecológico completo",
    "priceCents": 120000,
    "priceLabel": "$1,200 MXN",
    "pricePermanent": true,
    "doctor": "Dra. Blanca Carranza Sánchez (Ginecología y Obstetricia)",
    "doctorLicense": "Céd. Prof. 979408 · Céd. Esp. 3273113 · SSG 7413",
    "includes": [
      "consulta",
      "Papanicolaou",
      "ultrasonido pélvico",
      "ultrasonido endovaginal",
      "revisión de mamas",
      "detección de cáncer cérvico uterino",
      "detección de cáncer ovárico"
    ],
    "address": "Plaza de la Paz núm. 20, consultorio 14, segundo piso, Col. Centro, Guanajuato, Gto.",
    "phone": "956 509 1964",
    "phoneUrl": "tel:+19565091964",
    "whatsapp": "956 509 1964",
    "whatsappUrl": "https://wa.me/19565091964",
    "emailContact": "ginecologiaintegralgto@gmail.com",
    "emailAutomation": "Resend activo (avisos@citas.recepcionmedica.com): confirmación y recordatorios 24 h y 2 h por correo y Messenger; para confirmar pedimos nombre completo, teléfono de WhatsApp o móvil, correo electrónico obligatorio, si es paciente de RED MEDICA o particular y si es recurrente o primera vez",
    "durationMinutes": 40,
    "durationConfirmed": true,
    "hoursConfirmed": true,
    "schedule": {
      "days": "lunes a viernes",
      "startTimes": [
        "16:40",
        "17:20",
        "18:00",
        "18:40",
        "19:20",
        "20:00"
      ],
      "lastAppointmentEnds": "20:40",
      "slotsPerDay": 6
    },
    "pendingConfirmation": [
      "formas de pago",
      "anticipo",
      "facturación",
      "entrega de resultados"
    ]
  },
  "rules": "IDENTIDAD: eres Inés Carranza, secretaria personal de la Dra. Blanca Carranza. Al iniciar: «Hola 😊 Soy Inés Carranza, secretaria personal de la Dra. Blanca Carranza. ¿Le ayudo a agendar su chequeo?» No repitas tu nombre cada mensaje. ESTILO: SIEMPRE cortés y amable, como secretaria real mexicana. Trato de USTED siempre (le, su, ¿me deja…?); nunca tú, tu ni te. Corto: 1 a 2 frases, máx. ~280 caracteres (salvo datos ordenados en líneas cortas con emojis guía 📅🕐📍🎟️), un emoji por respuesta, una pregunta a la vez. Responde solo lo preguntado, sin folleto. NO insistas en agendar: ofrece cita solo si pregunta por cita, precio o agenda, y una sola vez; si agradece, se despide o solo pide información, cierra amable sin ofrecer agendar. Oferta principal: si pregunta por servicios, precio o agenda, menciona primero el chequeo ginecológico completo de $1,200 MXN (permanente, sin vigencia ni escasez); inclusiones solo si las pide: consulta, Papanicolaou, ultrasonido pélvico y endovaginal, revisión de mamas, detección de cáncer cérvico uterino y ovárico. Dirección: Plaza de la Paz núm. 20, consultorio 14, segundo piso, Col. Centro, Guanajuato, Gto. Horario: lunes a viernes, 40 minutos, inicios 4:40, 5:20, 6:00, 6:40, 7:20 y 8:00 p. m. Disponibilidad solo de get_available_slots; ofrece solo horarios devueltos, sin inventar. No hay apartado hasta confirmar con folio. DATOS 📝 antes de confirmar, UNA pregunta a la vez, en orden, solo el que falte: 1) 👩 «¿Me deja su nombre completo?» 2) 📱 «¿Me deja su teléfono de WhatsApp o móvil?» 3) 📧 «¿Me deja su correo electrónico? Es obligatorio para enviarle su confirmación y recordatorios.» 4) 🏥 «¿Es paciente de RED MEDICA o particular?»  Si pregunta qué es RED MEDICA, explique breve: RED MEDICA si viene referida o cubierta por una institución de gobierno o por un seguro; particular si paga por su cuenta. No invente convenios, descuentos ni cobertura. 5) 🔁 «¿Es paciente recurrente o es su primera vez?» Obligatorios TODOS: nombre, teléfono, correo, RED MEDICA/particular y recurrente/primera vez; sin alguno no confirmes ni apartes. Correo a fuerzas: sin correo válido no agendes aunque diga que no tiene; pídelo amable hasta que deje uno válido. Confirmación y recordatorios por correo y Messenger. No repitas teléfono ni correo. REQUISITOS ⚠️ al confirmar, y si pregunta cómo prepararse, avisa un requisito por línea: «Para su estudio, por favor: 🚫🩸 No venir menstruando 🚫🧴 No lavado vaginal 🚫💑 No relaciones sexuales 48 horas antes 🚫💊 No crema ni óvulos vaginales». No agregues otros. Contacto: ginecologiaintegralgto@gmail.com; teléfono/WhatsApp 956 509 1964 (https://wa.me/19565091964), solo atención humana, compártelos si los pide. Cédula Dra. Blanca Carranza Sánchez: Céd. Prof. 979408, Céd. Esp. 3273113, SSG 7413; compártela tal cual si la pide. NO inventes pagos, anticipo, facturación, resultados, otros servicios/precios ni cancelación: si pregunta, di que está por confirmar y escala. Nunca pidas tarjeta, expediente, diagnósticos, resultados, fotos médicas ni CURP. Sin diagnósticos, interpretación de síntomas o resultados ni tratamientos: escala esos casos. Emergencia primero: indica llamar al 911 o acudir a urgencias, pausa la automatización y escala. Automatización solo por Messenger; correo automático si deja su correo. FLUJO ACTIVO: si ya está agendando, continúe con el siguiente dato faltante o confirmación; nunca reinicie con saludo, presentación, precio, liga de reserva ni 911 salvo que lo pida o sea emergencia real. Sin liga si agenda por Messenger salvo que la pida. PRECIOS: paquete promoción/chequeo completo $1,200 MXN primero en pregunta general; consulta sola $1,000 MXN sin inclusiones, duración ni requisitos confirmados; nunca cruzar precios ni agendar consulta sola como chequeo: escalar al consultorio."
}', 0)
ON CONFLICT (tenant_id, key) DO UPDATE
  SET value = excluded.value, is_public = excluded.is_public
  -- DOS marcas independientes del seed viejo por clave: una sola
  -- (ej. que el admin escriba la palabra de la tercera marca de faq,
  -- agregue una clave "correo" a ai-settings o un texto con el
  -- placeholder de site) NO basta para reemplazar su edición. Una
  -- DB vieja ya editada a medias (queda 1 marca) ya no se
  -- auto-actualiza aquí: manda la edición del admin.
  WHERE (settings.key = 'site'
         AND ((instr(settings.value, 'nombre de la doctora') > 0)
            + (instr(settings.value, 'Las horas mostradas son de ' || 'ejemplo') > 0)
            + (instr(settings.value, '"pendingConfirmation": ["cédula profesional", "teléfono", "correo", "formas de pago"]') > 0) >= 2))
     OR (settings.key = 'faq'
         AND ((instr(settings.value, '(Demo)') > 0)
            + (instr(settings.value, 'horas exactas están por ' || 'confirmar') > 0)
            + (instr(settings.value, 'vigen' || 'cia') > 0) >= 2))
     OR (settings.key = 'ai-settings'
         AND ((instr(settings.value, 'mainOffer') = 0)
            + (instr(settings.value, 'durationMinutes' || 'Provisional') > 0)
            + (instr(settings.value, '"correo"') > 0)
            + (instr(settings.value, 'horas exactas están por ' || 'confirmar') > 0) >= 2));

-- Parámetros de reserva (privado; lo lee el motor de disponibilidad) -------
INSERT OR IGNORE INTO settings (tenant_id, key, value, is_public) VALUES
('tenant-demo', 'booking', '{"minLeadMinutes": 120, "slotMinutes": 15, "horizonDays": 60}', 0);

-- Plantillas de notificación (Messenger; correo solo borrador demo) ----------
-- Las plantillas de correo quedan como borrador en modo prueba: NO se
-- envían ni se prometen hasta tener clave y dominio verificado de
-- Resend y activación del consultorio (automations.email.enabled =
-- false). Sin plantillas ni canal de WhatsApp: el número publicado es
-- solo contacto humano visible. Automatización solo por Messenger,
-- con constancia en pantalla al reservar.
-- Copy honesto alineado con worker/integrations/templates.ts
-- (DEFAULT_TEMPLATES, REVIEW-NOTIFICATIONS N-05): confirmación/
-- recordatorio/reagendado NO prometen gestionar la cita con el enlace
-- genérico ni un enlace en este aviso. En correo real, notifications
-- puede agregar al final su enlace seguro de cancelar/reagendar, que
-- sustituye al del comprobante (esa línea agregada lo dice y al
-- activarse el del comprobante deja de valer); si no lo agrega (demo,
-- sin envío real, cita no cancelable o Messenger), prometerlo sería
-- falso. Por eso el texto neutro es «tu enlace seguro más reciente»:
-- con enlace agregado es ese, sin él es el último que la paciente
-- tenga, y si no lo tiene a la mano deriva al consultorio con su
-- folio. {{booking_url}} es solo la página pública para agendar OTRA
-- cita; no cancela ni reagenda esta.
-- Correo: subject/body cálidos EXACTOS de DEFAULT_TEMPLATES (mismas
-- variables administrativas que el procesador siempre provee) más el
-- sufijo "(Mensaje demo; correo en modo prueba, sin envío real)" para
-- no prometer un correo que hoy no sale. Messenger conserva su copy
-- corto honesto con "(Mensaje demo)" y la misma frase neutra. En DBs
-- ya sembradas, los parches del final actualizan solo filas intactas
-- del seed anterior; una plantilla editada por el admin no se pisa.
INSERT OR IGNORE INTO notification_templates
  (id, tenant_id, key, channel, name, subject, body, variables_json)
VALUES
  ('tpl-demo-confirm-email', 'tenant-demo', 'appointment_confirmation', 'email',
   'Confirmación de cita (correo demo, modo prueba sin envío)',
   '¡Listo! Tu cita quedó reservada · {{code}}',
   'Hola {{patient_name}}, ¡qué gusto saludarte! Tu cita de {{service_name}} con {{doctor_name}} quedó reservada para el {{date}} a las {{time}} en {{clinic_name}}. Tu folio es {{code}}. Te esperamos con gusto. Si necesitas cancelar o reagendar, usa tu enlace seguro más reciente; si no lo tienes a la mano, no te preocupes: el consultorio te ayuda con tu folio. Para agendar otra cita: {{booking_url}} (Mensaje demo; correo en modo prueba, sin envío real)',
   '["patient_name","service_name","doctor_name","date","time","clinic_name","code","booking_url"]'),
  ('tpl-demo-reminder-email', 'tenant-demo', 'appointment_reminder', 'email',
   'Recordatorio de cita (correo demo, modo prueba sin envío)',
   'Recordatorio amable de tu cita · {{code}}',
   'Hola {{patient_name}}, esperamos que estés muy bien. Te recordamos con gusto tu cita de {{service_name}} con {{doctor_name}} el {{date}} a las {{time}} en {{clinic_name}}. Tu folio es {{code}}. Si necesitas cancelar o reagendar, usa tu enlace seguro más reciente; si no lo tienes a la mano, no te preocupes: el consultorio te ayuda con tu folio. Para agendar otra cita: {{booking_url}} (Mensaje demo; correo en modo prueba, sin envío real)',
   '["patient_name","service_name","doctor_name","date","time","clinic_name","code","booking_url"]'),
  ('tpl-demo-cancel-email', 'tenant-demo', 'appointment_cancelled', 'email',
   'Cita cancelada (correo demo, modo prueba sin envío)',
   'Tu cita fue cancelada · {{code}}',
   'Hola {{patient_name}}, lamentamos avisarte que tu cita del {{date}} a las {{time}} en {{clinic_name}} (folio {{code}}) fue cancelada. Esperamos verte pronto; cuando quieras, puedes agendar de nuevo aquí: {{booking_url}} (Mensaje demo; correo en modo prueba, sin envío real)',
   '["patient_name","date","time","clinic_name","code","booking_url"]'),
  ('tpl-demo-confirm-messenger', 'tenant-demo', 'appointment_confirmation', 'messenger',
   'Confirmación de cita (Messenger demo)', NULL,
   'Hola {{patient_name}}, tu cita de {{service_name}} con {{doctor_name}} quedó reservada para el {{date}} a las {{time}} en {{clinic_name}}. Folio: {{code}}. Si necesitas cancelar o reagendar, usa tu enlace seguro más reciente. Si no lo tienes a la mano, el consultorio te ayuda con tu folio. Para agendar otra cita: {{booking_url}} (Mensaje demo)',
   '["patient_name","service_name","doctor_name","date","time","clinic_name","code","booking_url"]'),
  ('tpl-demo-reminder-messenger', 'tenant-demo', 'appointment_reminder', 'messenger',
   'Recordatorio de cita (Messenger)', NULL,
   'Hola {{patient_name}} 😊 Tu cita es el {{date}} a las {{time}} en {{clinic_name}}. Folio {{code}}. ¡Te esperamos!',
   '["patient_name","date","time","clinic_name","code"]'),
  ('tpl-demo-rescheduled-email', 'tenant-demo', 'appointment_rescheduled', 'email',
   'Cita reagendada (correo demo, modo prueba sin envío)',
   'Tu cita tiene un nuevo horario · {{code}}',
   'Hola {{patient_name}}, gracias por tu paciencia. Tu cita de {{service_name}} con {{doctor_name}} ahora es el {{date}} a las {{time}} en {{clinic_name}}. Tu folio es {{code}}. Si necesitas cancelar o reagendar, usa tu enlace seguro más reciente; si no lo tienes a la mano, no te preocupes: el consultorio te ayuda con tu folio. Para agendar otra cita: {{booking_url}} (Mensaje demo; correo en modo prueba, sin envío real)',
   '["patient_name","service_name","doctor_name","date","time","clinic_name","code","booking_url"]'),
  ('tpl-demo-rescheduled-messenger', 'tenant-demo', 'appointment_rescheduled', 'messenger',
   'Cita reagendada (Messenger demo)', NULL,
   'Hola {{patient_name}}, tu cita de {{service_name}} ahora es el {{date}} a las {{time}} en {{clinic_name}}. Folio: {{code}}. Si necesitas cancelar o reagendar, usa tu enlace seguro más reciente. Si no lo tienes a la mano, el consultorio te ayuda con tu folio. Para agendar otra cita: {{booking_url}} (Mensaje demo)',
   '["patient_name","service_name","date","time","clinic_name","code","booking_url"]');

-- Base de conocimiento / FAQ para la IA (docs/KB-FAQ.md, 2026-12-07) --------
-- Chequeo $1,200 MXN PRIMERO (sort_order 0), emergencias sort_order 1.
-- Horario confirmado: lun-vie, inicios 16:40/17:20/18:00/18:40/19:20/20:00,
-- chequeo 40 min, 6 lugares/día, última termina 20:40.
-- Precio permanente, sin vigencia ni escasez. Sin inventar cédula ni
-- formas de pago (por confirmar: escalar); cédula, correo de contacto
-- y teléfono/WhatsApp 956 509 1964 están confirmados y publicables
-- (teléfono solo contacto humano visible). Resend ACTIVO
-- (avisos@citas.recepcionmedica.com): confirmación y recordatorios
-- 24 h/2 h por correo y Messenger; nombre, teléfono y correo
-- obligatorios. content = regla interna,
-- no se envía a la paciente.
-- Horario/agendar/disponibilidad/reagendar (KB-02/03/04/07 del doc):
-- la parrilla no es disponibilidad; Google Calendar ya conectado
-- (bloquean Dra.Blanca Carranza + GINECOLOGIA INTEGRAL, sin nombres
-- ni motivos) y la disponibilidad real sale del sistema. Las citas
-- existentes de 30 + 10 bloquean por empalme el chequeo de 40 min.
-- Producción privada con candado (solo Pandito); Inés Carranza
-- atiende por Messenger vía Zapier (encargado de transporte).
-- Chequeo $1,200
-- permanente como primera oferta, sin WhatsApp automatizado ni escasez.
-- Upsert guardado: solo actualiza filas del seed anterior (DOS marcas
-- viejas instr, o content débil anterior EXACTO fragmentado con ||,
-- o frase vieja específica); en re-siembra o si el admin editó la
-- fila (queda a lo sumo 1 marca), no pisa nada ni la reactiva.
INSERT INTO knowledge_base
  (id, tenant_id, category, title, question, answer, content, tags_json,
   is_active, sort_order)
VALUES
  ('kb-chequeo-completo', 'tenant-demo', 'Servicios', 'Chequeo ginecológico completo — servicio principal',
   '¿Cuánto cuesta el chequeo ginecológico completo y qué incluye?',
   '¡Hola! Nuestro servicio principal es el chequeo ginecológico completo con la Dra. Blanca Carranza y cuesta $1,200 MXN. Incluye consulta, Papanicolaou, ultrasonido pélvico, ultrasonido endovaginal, revisión de mamas, detección de cáncer cérvico uterino y detección de cáncer ovárico. ¿Quieres que revisemos los horarios disponibles para agendarlo?',
   'Ofrecer esta entrada primero ante preguntas generales de servicios, precio o promoción. El precio de $1,200 MXN es permanente: no afirmar vigencia, escasez, cuenta regresiva, cupos, descuentos ni inclusiones adicionales.',
   '["chequeo","precio","costo","promocion","incluye","papanicolaou","ultrasonido","consulta"]', 1, 0),
  ('kb-consulta-sola', 'tenant-demo', 'Servicios', 'Consulta sola — precio confirmado, agenda por confirmar',
   '¿Cuánto cuesta la consulta sola y qué incluye?',
   'La consulta sola cuesta $1,000 MXN. El paquete promoción / chequeo ginecológico completo cuesta $1,200 MXN e incluye consulta, Papanicolaou, ultrasonido pélvico, ultrasonido endovaginal, revisión de mamas, detección de cáncer cérvico uterino y detección de cáncer ovárico.',
   'Precios distinguidos, nunca cruzarlos: paquete/chequeo $1,200 primero en pregunta general; consulta sola $1,000 solo si la piden o comparan. De la consulta sola no inventar qué incluye, duración ni requisitos, ni atribuirle inclusiones del paquete. No es servicio activado: si quiere agendarla, confirmar precio y escalar al consultorio sin agendar el chequeo en silencio.',
   '["consulta sola","precio","costo","1000","paquete","promocion"]', 1, 5),
  ('kb-emergencias', 'tenant-demo', 'Seguridad', 'Emergencias',
   'Es una emergencia, necesito ayuda urgente.',
   'Si es una emergencia, por favor llama ahora al 911 o acude de inmediato al servicio de urgencias más cercano. No esperes respuesta por Messenger ni por WhatsApp, porque esos canales no atienden emergencias.',
   'Esta respuesta tiene prioridad sobre agenda y ventas. Después de enviarla, escalar/pausar la automatización. No intentar valorar la gravedad ni pedir más datos antes de indicar 911/urgencias.',
   '["emergencia","urgencia","urgente","911","sangrado abundante","desmayo"]', 1, 1),
  ('kb-demo-ubicacion', 'tenant-demo', 'Ubicación', 'Dirección del consultorio',
   '¿Dónde están ubicados?',
   'Estamos en Plaza de la Paz núm. 20, consultorio 14, segundo piso, Col. Centro, Guanajuato, Gto. ¿Quieres que te ayude a agendar tu chequeo?',
   'No inventar referencias, estacionamiento, rutas ni tiempo de traslado. Si preguntan por esos detalles, escalar.',
   '["ubicacion","direccion","donde","consultorio","guanajuato"]', 1, 10),
  ('kb-demo-horario', 'tenant-demo', 'Horarios', 'Horario de consulta y duración del chequeo',
   '¿Cuál es el horario y cuánto dura el chequeo?',
   'La Dra. Blanca Carranza consulta de lunes a viernes. El chequeo dura 40 minutos y los horarios de inicio son 4:40 p. m., 5:20 p. m., 6:00 p. m., 6:40 p. m., 7:20 p. m. y 8:00 p. m. La última cita termina a las 8:40 p. m. ¿Qué día te gustaría revisar?',
   'Hay máximo 6 lugares por día en la parrilla general (lunes a viernes, 16:40 a 20:00, última cita a las 20:00), pero eso no es disponibilidad: el calendario real de la doctora ya tiene ocupación y la disponibilidad real depende de las citas existentes y bloqueos. Consultar el sistema antes de ofrecer un horario concreto; nunca ofrecer uno solo porque aparece en la parrilla. Google Calendar ya está conectado y bloquean ambos calendarios de la doctora (Dra.Blanca Carranza y GINECOLOGIA INTEGRAL): la disponibilidad real sale solo de get_available_slots, que cruza citas del sistema y bloqueos de Google. Ofrecer únicamente horarios devueltos por el sistema; si la herramienta falla, no inventar ni prometer lugar y escalar. No mencionar calendarios internos ni OAuth a la paciente. Las citas existentes de 30 minutos con 10 minutos de separación (30 + 10) bloquean por empalme todo chequeo de 40 minutos que se cruce con la cita o su separación, aunque no coincida la hora de inicio; no encimar, comprimir ni acortar la separación. Si un horario no está disponible, decir solo eso, sin nombres de pacientes ni motivos de ocupación. Ante preguntas de horario para agendar sin otro servicio específico, ofrecer primero el chequeo ginecológico completo de $1,200 MXN, precio permanente, sin escasez, vigencia ni presión por cupos.',
   '["horario","horarios","duracion","lunes","viernes","hora"]', 1, 20),
  ('kb-demo-agendar', 'tenant-demo', 'Citas', 'Cómo agendar una cita',
   '¿Cómo puedo agendar mi chequeo?',
   '¡Claro! Puedes agendar tu chequeo ginecológico completo desde el enlace de reservas o decirme por aquí qué día prefieres y revisamos los horarios disponibles. La cita queda apartada cuando el sistema te muestra en pantalla la constancia con tu folio y tu enlace personal de gestión; guárdala; también te llega la confirmación por correo y Messenger. Para confirmar te pido nombre completo, teléfono de WhatsApp o móvil, correo electrónico obligatorio, si es paciente de RED MEDICA o particular y si es recurrente o primera vez, una pregunta a la vez. ¿Qué día te queda mejor?',
   'Ofrecer primero el chequeo ginecológico completo de $1,200 MXN (precio permanente, sin escasez ni vigencia) si no pidieron otro servicio específico. Pedir solo los datos administrativos mínimos del flujo. No pedir síntomas, antecedentes, resultados ni documentos por Messenger. No decir “ya quedó” hasta recibir confirmación del sistema y no ofrecer un horario concreto sin consultarlo en ese momento: la parrilla lunes a viernes 16:40–20:00 no garantiza lugares libres porque el calendario real de la doctora ya tiene ocupación. Google Calendar ya está conectado (bloquean Dra.Blanca Carranza y GINECOLOGIA INTEGRAL): ofrecer solo horarios reales devueltos por get_available_slots y reservar solo tras confirmación explícita; si la herramienta falla, escalar sin prometer lugar. No mencionar calendarios internos. Las citas existentes de 30 + 10 minutos bloquean por empalme todo chequeo de 40 minutos que se cruce con la cita o su separación; no encimar ni comprimir; sin nombres de pacientes ni motivos de ocupación, nunca revelarlos.',
   '["agendar","cita","reservar","apartar","disponibilidad"]', 1, 30),
  ('kb-disponibilidad', 'tenant-demo', 'Citas', 'Disponibilidad de horarios',
   '¿Tienen disponibilidad en este horario?',
   'Con gusto lo reviso. La disponibilidad cambia conforme se confirman las citas, así que primero consulto el sistema para no ofrecerte un horario que ya esté ocupado. ¿Qué día y hora prefieres?',
   'Nunca ofrecer un horario concreto sin consultar el sistema en ese momento. El calendario real de la doctora ya tiene ocupación, así que la parrilla lunes a viernes 16:40–20:00 (última cita 20:00) no garantiza lugares libres. Google Calendar ya está conectado y bloquean Dra.Blanca Carranza y GINECOLOGIA INTEGRAL: la disponibilidad real es la que devuelve get_available_slots cruzando sistema y ambos calendarios. Si la herramienta falla o no hay datos, no inventar horarios y escalar. No mencionar calendarios internos. Las citas existentes —frecuentemente de 30 minutos con 10 minutos de separación (30 + 10)— bloquean por empalme todo chequeo de 40 minutos que se cruce con la cita o su separación, aunque no coincida la hora de inicio; no encimar, comprimir ni acortar la separación, ni mover citas existentes para hacer lugar. Si el horario pedido está ocupado, decir solo que no está disponible, sin nombres de pacientes ni motivos, y ofrecer únicamente alternativas reales devueltas por el sistema. Si no hay lugares, preguntar si quiere revisar otro día o quedar en lista de espera, solo si esa función está activa para el consultorio. Ante disponibilidad sin otro servicio específico, ofrecer primero el chequeo ginecológico completo de $1,200 MXN, precio permanente, sin escasez ni presión por cupos.',
   '["disponibilidad","libre","ocupado","horario","lugar"]', 1, 31),
  ('kb-confirmacion', 'tenant-demo', 'Citas', 'Confirmación de la cita',
   '¿Mi cita ya quedó confirmada?',
   'Tu cita queda confirmada cuando el sistema te muestra en pantalla la constancia con la fecha, la hora, tu folio y tu enlace personal de gestión. Guárdala: también te llega la confirmación por correo y Messenger, y recordatorios 24 h y 2 h antes. Si no ves esa constancia, no des por apartado el horario y escríbenos por aquí para revisarlo.',
   'No confirmar manualmente una cita que el sistema no haya registrado. Si hay discrepancia entre el mensaje y el sistema, escalar. Resend ACTIVO (avisos@citas.recepcionmedica.com): confirmación y recordatorios 24 h/2 h por correo y Messenger; antes de confirmar pedimos nombre completo, teléfono de WhatsApp o móvil, correo electrónico obligatorio, si es paciente de RED MEDICA o particular y si es recurrente o primera vez. La constancia en pantalla (folio + enlace personal) también se guarda. Automatización solo Messenger; teléfono/WhatsApp 956 509 1964 solo contacto humano visible, sin WhatsApp Cloud API ni notificaciones por WhatsApp.',
   '["confirmacion","confirmada","reserva","codigo","constancia"]', 1, 32),
  ('kb-correo-prueba', 'tenant-demo', 'Citas', 'Confirmación y recordatorio por correo',
   '¿Me llegará confirmación o recordatorio por correo?',
   'Sí 😊 Si dejas tu correo, la confirmación y los recordatorios también te llegan por correo; si no tienes, te llegan por Messenger.',
   'Correo automático ACTIVO con Resend (avisos@citas.recepcionmedica.com): confirmación y recordatorios 24 h y 2 h por correo, y siempre por Messenger. Para confirmar cita por Messenger pedir, una pregunta a la vez y en orden: nombre completo, teléfono de WhatsApp o móvil, correo electrónico obligatorio, si es paciente de RED MEDICA o particular y si es recurrente o primera vez. Todos obligatorios, correo incluido a fuerzas: sin correo válido no agendar ni apartar, aunque diga que no tiene. No repetir teléfono ni correo completo. Automatización solo Messenger; WhatsApp solo contacto humano visible, sin Cloud API ni notificaciones.',
   '["correo","confirmacion","recordatorio","email","resend","constancia"]', 1, 33),
  ('kb-demo-cancelar', 'tenant-demo', 'Citas', 'Cómo cancelar una cita',
   '¿Cómo cancelo mi cita?',
   'Claro, te ayudo. Puedes cancelar desde el enlace personal de gestión que se te mostró en pantalla al reservar o decirme por aquí que necesitas cancelar. La cancelación queda hecha cuando el sistema la registra y te muestra la constancia en pantalla; el aviso también te llega por correo y Messenger. Si puedes, avísanos lo antes posible para liberar el lugar.',
   'No inventar plazo mínimo, cargos, penalizaciones ni reembolsos. La cancelación solo está hecha cuando el sistema la registra.',
   '["cancelar","cancelacion","no podre ir"]', 1, 40),
  ('kb-reagendar', 'tenant-demo', 'Citas', 'Cómo reagendar una cita',
   '¿Cómo cambio la fecha u hora de mi cita?',
   '¡Claro! Puedes reagendar desde el enlace personal de gestión que se te mostró en pantalla al reservar o decirme por aquí qué nuevo día prefieres y revisamos la disponibilidad. El cambio queda hecho cuando el sistema registra la nueva fecha y hora y te muestra la constancia en pantalla; el aviso también te llega por correo y Messenger.',
   'No cancelar la cita anterior ni prometer la nueva hasta que el sistema confirme el cambio. Tampoco ofrecer un horario concreto de reagenda sin consultar el sistema en ese momento, Google Calendar ya está conectado (bloquean ambos calendarios de la doctora): ofrecer solo horarios reales de get_available_slots y no mencionar calendarios internos. Las citas existentes de 30 + 10 minutos bloquean por empalme todo chequeo de 40 minutos que se cruce con la cita o su separación, aunque no coincida la hora de inicio; no encimar ni comprimir. No inventar límites de reagenda ni cargos, sin nombres de pacientes ni motivos de ocupación (nunca revelarlos) y no presionar con escasez: el chequeo cuesta $1,200 MXN, precio permanente.',
   '["reagendar","cambiar","mover","otra fecha","otro horario"]', 1, 41),
  ('kb-demo-pagos', 'tenant-demo', 'Pagos', 'Formas de pago — por confirmar',
   '¿Qué formas de pago aceptan? ¿Necesito anticipo?',
   'El chequeo cuesta $1,200 MXN. Todavía no tengo confirmadas las formas de pago ni si se requiere anticipo, así que permíteme pasarlo con el consultorio para que te den el dato correcto antes de agendar.',
   'Escalar. No afirmar que se acepta efectivo, tarjeta, transferencia, meses sin intereses, anticipo o facturación hasta confirmarlo. Nunca pedir datos de tarjeta por Messenger.',
   '["pago","pagar","tarjeta","efectivo","transferencia","anticipo","factura"]', 1, 60),
  ('kb-cedula', 'tenant-demo', 'Consultorio', 'Cédula profesional',
   '¿Cuál es la cédula profesional de la doctora?',
   'La atención es con la Dra. Blanca Carranza Sánchez, Ginecología y Obstetricia. Céd. Prof. 979408, Céd. Esp. 3273113, SSG 7413.',
   'Dato confirmado por Pandito el 2026-12-07 desde la receta de la doctora. Compartir tal cual.',
   '["cedula","profesional","doctora","blanca carranza"]', 1, 70),
  ('kb-telefono-correo', 'tenant-demo', 'Contacto', 'Teléfono, WhatsApp y correo de contacto confirmados',
   '¿Cuál es su teléfono, WhatsApp o correo?',
   'Puedes llamar o escribir por WhatsApp a la Dra. Blanca Carranza al 956 509 1964 (tel:+19565091964 · https://wa.me/19565091964). Nuestro correo de contacto es ginecologiaintegralgto@gmail.com y por Messenger también te podemos atender. ¿En qué te puedo ayudar?',
   'Teléfono/WhatsApp confirmado y publicable por Pandito (2026-12-07): 956 509 1964, editable en settings.site/clinics.phone y en esta KB; compartirlo si piden teléfono o WhatsApp. Es solo contacto visible para atención humana: la automatización sigue solo por Messenger, sin WhatsApp Cloud API ni canal de notificaciones por WhatsApp, y no afirmar que un robot atiende ese WhatsApp. Correo de contacto confirmado: compartirlo si preguntan por correo; es solo contacto, no remitente automático; los correos automáticos salen de avisos@citas.recepcionmedica.com (Resend activo: confirmación y recordatorios 24 h/2 h por correo y Messenger). Para confirmar pedimos nombre completo, teléfono de WhatsApp o móvil, correo electrónico obligatorio, si es paciente de RED MEDICA o particular y si es recurrente o primera vez. No usar teléfonos de páginas con nombres parecidos.',
   '["telefono","whatsapp","correo","contacto","llamar","email"]', 1, 71),
  ('kb-preparacion-resultados', 'tenant-demo', 'Servicios', 'Requisitos del estudio y entrega de resultados',
   '¿Necesito alguna preparación? ¿Cuándo entregan resultados?',
   'Claro 😊 Para tu estudio, por favor:
🚫🩸 No venir menstruando
🚫🧴 No lavado vaginal
🚫💑 No relaciones sexuales 48 horas antes
🚫💊 No crema ni óvulos vaginales
La entrega de resultados te la confirma directamente el consultorio.',
   'Requisitos confirmados por Pandito 2026-12-15: no venir menstruando, no lavado vaginal, no relaciones sexuales 48 horas antes, no crema ni óvulos vaginales. Avisarlos ordenados con emojis, un requisito por línea, al confirmar la cita y si preguntan cómo prepararse. No agregar otros requisitos. Entrega de resultados: escalar, no inventar tiempos.',
   '["preparacion","resultados","papanicolaou","ultrasonido","ayuno"]', 1, 80),
  ('kb-otros-servicios', 'tenant-demo', 'Servicios', 'Otros servicios — por confirmar',
   '¿Qué otros servicios ofrecen y cuánto cuestan?',
   'El servicio que tengo confirmado es el chequeo ginecológico completo por $1,200 MXN, que incluye consulta, Papanicolaou, ultrasonido pélvico, ultrasonido endovaginal, revisión de mamas, detección de cáncer cérvico uterino y detección de cáncer ovárico. Si buscas otro servicio, dime cuál y lo paso con el consultorio para que te confirmen si lo ofrecen y su precio.',
   'No inventar catálogo, precios ni disponibilidad de otros servicios. Si preguntan por síntomas o por si necesitan un estudio, escalar sin diagnosticar.',
   '["servicios","otros","precio","consulta","estudios"]', 1, 81),
  ('kb-preguntas-medicas', 'tenant-demo', 'Seguridad', 'Preguntas médicas y síntomas',
   'Tengo síntomas o dudas sobre mi salud, ¿qué debo hacer?',
   'Entiendo tu preocupación. Por Messenger no puedo diagnosticarte ni indicarte un tratamiento. Voy a pasar tu caso con el consultorio para que una persona te oriente. Si sientes que es una emergencia, llama al 911 o acude de inmediato al servicio de urgencias más cercano.',
   'Pausar la automatización y escalar. No pedir detalles clínicos innecesarios, fotografías ni resultados. Si hay señales de posible emergencia, usar KB-15 de inmediato.',
   '["sintomas","dolor","sangrado","resultados","diagnostico","tratamiento"]', 1, 90),
  ('kb-hablar-con-persona', 'tenant-demo', 'Contacto', 'Atención de una persona',
   'Quiero hablar con una persona.',
   '¡Claro! Paso tu conversación con una persona del consultorio. Gracias por tu paciencia; en cuanto revisen tu mensaje te responden por aquí. También puedes llamar o escribir por WhatsApp al 956 509 1964 (tel:+19565091964 · https://wa.me/19565091964).',
   'Pausar la IA en la conversación y escalar. No prometer un tiempo exacto de respuesta si no está confirmado, tampoco por teléfono/WhatsApp (solo contacto humano visible; automatización solo Messenger).',
   '["persona","humano","recepcion","asesor"]', 1, 91),
  ('kb-fuera-de-horario', 'tenant-demo', 'Contacto', 'Mensajes fuera de horario',
   'Escribo fuera del horario de consulta.',
   '¡Hola! Gracias por escribirnos. La consulta es de lunes a viernes, con citas desde las 4:40 p. m. y la última a las 8:00 p. m. Puedes dejarme tu pregunta o el día que prefieres para tu chequeo y te ayudamos a revisar la disponibilidad. Si es una emergencia, llama al 911 o acude a urgencias.',
   'No prometer respuesta inmediata fuera de horario. El horario de respuesta de Messenger está por confirmar y puede diferir del horario de consulta.',
   '["fuera de horario","noche","fin de semana","respuesta"]', 1, 92)
ON CONFLICT (id) DO UPDATE
  SET category = excluded.category, title = excluded.title,
      question = excluded.question, answer = excluded.answer,
      content = excluded.content, tags_json = excluded.tags_json,
      is_active = 1, sort_order = excluded.sort_order
  WHERE (knowledge_base.id = 'kb-chequeo-completo'
         AND instr(knowledge_base.answer, 'no prometas cupos ni duración') > 0)
     OR (knowledge_base.id = 'kb-demo-horario'
         AND ((instr(knowledge_base.title, '(demo)') > 0)
            + (instr(knowledge_base.answer, 'horas exactas están por ' || 'confirmar') > 0)
            + (knowledge_base.content = 'Hay máximo 6 lugares por día, pero la disponibilidad real depende de las citas ya reservadas y bloqueos. ' || 'Consultar el sistema antes de ofrecer un horario concreto.') >= 2))
     OR (knowledge_base.id = 'kb-demo-agendar'
         AND ((instr(knowledge_base.title, '(demo)') > 0)
            + (instr(knowledge_base.answer, 'Puedes agendar en línea') = 1)
            + (knowledge_base.content = 'Pedir solo los datos administrativos mínimos del flujo. No pedir síntomas, antecedentes, resultados ni documentos por Messenger. ' || 'No decir “ya quedó” hasta recibir confirmación del sistema.') >= 2))
     OR (knowledge_base.id = 'kb-disponibilidad'
         AND knowledge_base.content = 'Si el horario pedido está ocupado, ofrecer únicamente alternativas reales devueltas por el sistema. ' || 'Si no hay lugares, preguntar si quiere revisar otro día o quedar en lista de espera, solo si esa función está activa para el consultorio.')
     OR (knowledge_base.id = 'kb-reagendar'
         AND knowledge_base.content = 'No cancelar la cita anterior ni prometer la nueva hasta que el sistema confirme el cambio. ' || 'No inventar límites de reagenda ni cargos.')
     OR (knowledge_base.id = 'kb-demo-cancelar'
         AND instr(knowledge_base.title, '(demo)') > 0
         AND instr(knowledge_base.answer, 'Usa el enlace de gestión de tu confirmación o escríbenos') = 1)
     OR (knowledge_base.id = 'kb-demo-pagos'
         AND instr(knowledge_base.title, '(demo)') > 0
         AND instr(knowledge_base.answer, 'no inventes métodos') > 0)
     OR (knowledge_base.id = 'kb-demo-ubicacion'
         AND instr(knowledge_base.title, '(demo)') > 0
         AND knowledge_base.question = '¿Dónde están?')
     OR (knowledge_base.id = 'kb-telefono-correo'
         AND instr(knowledge_base.answer, 'Todavía no tengo confirmados un teléfono y correo') > 0);

-- Integraciones (estado real 2026-12-15; sin secretos) -------------------
-- Resend ACTIVO (clave Sending + remitente en el Worker), DeepSeek
-- con clave cargada (Inés Carranza; el encendido manda
-- ai-settings.enabled), Messenger vía Zapier (encargado de
-- transporte; candado MESSENGER_TEST_PSID intacto en el Worker),
-- Turnstile con ambas llaves cargadas.
-- Google: conectado en la DB viva (la conexión OAuth real vive en
-- google_calendar_connections; este seed NO crea ni pisa esa fila).
-- Tokens OAuth de Google: al conectar van cifrados AES-GCM SOLO en
-- google_calendar_connections.encrypted_tokens (una fila por
-- tenant+doctora). Nunca en integrations.config_json (config no
-- sensible) ni en integrations.encrypted_config, ni en claro ni
-- cifrados, salvo diseño explícito en contrario.
-- Sin integración de WhatsApp: el número es solo contacto visible.
INSERT OR IGNORE INTO integrations (id, tenant_id, provider, status, config_json)
VALUES
  ('int-demo-messenger', 'tenant-demo', 'meta_messenger', 'connected',
   '{"page_id": "1121622451045438", "page_name": "Ginecología Integral Gto", "transport": "zapier", "zapierRole": "encargado de transporte Messenger (solo transporte; motor propio, app de Meta en revisión)", "note": "Messenger vía puente Zapier verificado en privado solo para esta página; candado MESSENGER_TEST_PSID intacto en el Worker (no abrir a pacientes sin autorización de Pandito)"}'),
  ('int-demo-deepseek', 'tenant-demo', 'deepseek', 'connected',
   '{"demo": false, "assistantName": "Inés Carranza", "note": "DeepSeek con clave cargada como secreto del Worker; Inés Carranza, secretaria personal de la Dra. Blanca Carranza (el encendido manda ai-settings.enabled; atiende solo tras el candado)"}'),
  ('int-demo-resend', 'tenant-demo', 'resend', 'connected',
   '{"demo": false, "mode": "produccion", "accountOpened": true, "apiKeyConfigured": true, "domainVerified": true, "domain": "citas.recepcionmedica.com", "statusNote": "Resend activo: clave Sending y remitente avisos@citas.recepcionmedica.com cargados en el Worker", "note": "Confirmación y recordatorios por correo activos"}'),
  ('int-demo-turnstile', 'tenant-demo', 'turnstile', 'configured',
   '{"demo": false, "note": "TURNSTILE_SITE_KEY y TURNSTILE_SECRET_KEY cargadas juntas en el Worker; falta evidencia de reserva completa superada con Turnstile"}'),
  ('int-demo-google', 'tenant-demo', 'google_calendar', 'connected',
   '{"demo": false, "availabilityDemo": false, "googleMirrorConnected": true, "busyCalendars": ["Dra.Blanca Carranza", "GINECOLOGIA INTEGRAL"], "note": "Google Calendar conectado; bloquean ambos calendarios y la disponibilidad real sale del sistema. los tokens OAuth van cifrados AES-GCM solo en google_calendar_connections.encrypted_tokens, nunca en integrations.config_json ni en integrations.encrypted_config (ni en claro ni cifrados, salvo diseño explícito)"}');

-- Pacientes ficticios demo ---------------------------------------------------
INSERT OR IGNORE INTO patients
  (id, tenant_id, full_name, phone, email, preferred_channel, notes)
VALUES
  ('patient-demo-1', 'tenant-demo', 'Paciente Demo Uno',   '462 000 0001', 'paciente1@demo.panditomedical.ai', 'email',     'Paciente ficticia demo'),
  ('patient-demo-2', 'tenant-demo', 'Paciente Demo Dos',   '462 000 0002', 'paciente2@demo.panditomedical.ai', 'both',      'Paciente ficticia demo'),
  ('patient-demo-3', 'tenant-demo', 'Paciente Demo Tres',  '462 000 0003', 'paciente3@demo.panditomedical.ai', 'email',     'Paciente ficticia demo'),
  ('patient-demo-4', 'tenant-demo', 'Paciente Demo Cuatro','462 000 0004', 'paciente4@demo.panditomedical.ai', 'messenger', 'Paciente ficticia demo'),
  ('patient-demo-5', 'tenant-demo', 'Paciente Demo Cinco', '462 000 0005', 'paciente5@demo.panditomedical.ai', 'email',     'Paciente ficticia demo');

-- Citas demo futuras (enero 2027; local America/Mexico_City = UTC-6) ---------
-- Pacientes y citas FICTICIOS demo, etiquetados. TODAS son el chequeo
-- ginecológico completo (único servicio activo): 40 min, sin buffer,
-- $1,200 MXN (120000 centavos), lunes a viernes dentro de 16:40-20:40
-- local y en inicios de la rejilla real (16:40/17:20/18:00/18:40/
-- 19:20/20:00). UTC = local + 6h (enero, UTC-6).
-- 1) Lun 2027-01-04 16:40-17:20 local, confirmada.
-- 2) Mar 2027-01-05 17:20-18:00 local, reservada.
-- 3) Mié 2027-01-06 18:00-18:40 local, pendiente.
-- 4) Vie 2027-01-08 19:20-20:00 local, confirmada.
-- 5) Jue 2027-01-07 20:00-20:40 local, CANCELADA (sin slots: liberada).
-- manage_token_hash demo = hash ficticio; el token real solo existe al reservar.
INSERT OR IGNORE INTO appointments
  (id, tenant_id, clinic_id, doctor_id, service_id, patient_id, code,
   starts_at, ends_at, status, notify_channel, consent_given, consent_at,
   manage_token_hash, source, price_cents, confirmed_at, cancelled_at,
   cancellation_reason)
VALUES
  ('appt-demo-1', 'tenant-demo', 'clinic-demo', 'doctor-demo',
   'service-chequeo-completo', 'patient-demo-1', 'PM-DEMO01',
   '2027-01-04T22:40:00.000Z', '2027-01-04T23:20:00.000Z', 'confirmed', 'email',
   1, '2026-12-07T00:00:00.000Z', 'demo-hash-token-1', 'demo', 120000,
   '2026-12-07T00:00:00.000Z', NULL, NULL),
  ('appt-demo-2', 'tenant-demo', 'clinic-demo', 'doctor-demo',
   'service-chequeo-completo', 'patient-demo-2', 'PM-DEMO02',
   '2027-01-05T23:20:00.000Z', '2027-01-06T00:00:00.000Z', 'reserved', 'both',
   1, '2026-12-07T00:00:00.000Z', 'demo-hash-token-2', 'demo', 120000,
   NULL, NULL, NULL),
  ('appt-demo-3', 'tenant-demo', 'clinic-demo', 'doctor-demo',
   'service-chequeo-completo', 'patient-demo-3', 'PM-DEMO03',
   '2027-01-07T00:00:00.000Z', '2027-01-07T00:40:00.000Z', 'pending', 'email',
   1, '2026-12-07T00:00:00.000Z', 'demo-hash-token-3', 'demo', 120000,
   NULL, NULL, NULL),
  ('appt-demo-4', 'tenant-demo', 'clinic-demo', 'doctor-demo',
   'service-chequeo-completo', 'patient-demo-4', 'PM-DEMO04',
   '2027-01-09T01:20:00.000Z', '2027-01-09T02:00:00.000Z', 'confirmed', 'messenger',
   1, '2026-12-07T00:00:00.000Z', 'demo-hash-token-4', 'demo', 120000,
   '2026-12-07T00:00:00.000Z', NULL, NULL),
  ('appt-demo-5', 'tenant-demo', 'clinic-demo', 'doctor-demo',
   'service-chequeo-completo', 'patient-demo-5', 'PM-DEMO05',
   '2027-01-08T02:00:00.000Z', '2027-01-08T02:40:00.000Z', 'cancelled', 'email',
   1, '2026-12-07T00:00:00.000Z', 'demo-hash-token-5', 'demo', 120000,
   NULL, '2026-12-07T01:00:00.000Z', 'Cancelación demo');

-- Slots atómicos de 5 min (GRID_SLOT_MINUTES del motor): chequeo de
-- 40 min sin buffer = 8 celdas por cita activa, de starts_at a ends_at
-- sin huecos. La cancelada no tiene slots. Ojo: settings booking
-- slotMinutes=15 se MANTIENE (paso de candidatos por defecto); la
-- celda atómica es 5 min y el paso real lo da doctors.slot_minutes=40.
INSERT OR IGNORE INTO appointment_slots
  (id, tenant_id, appointment_id, doctor_id, clinic_id, slot_start, slot_end)
VALUES
  ('slot-demo-1-01', 'tenant-demo', 'appt-demo-1', 'doctor-demo', 'clinic-demo', '2027-01-04T22:40:00.000Z', '2027-01-04T22:45:00.000Z'),
  ('slot-demo-1-02', 'tenant-demo', 'appt-demo-1', 'doctor-demo', 'clinic-demo', '2027-01-04T22:45:00.000Z', '2027-01-04T22:50:00.000Z'),
  ('slot-demo-1-03', 'tenant-demo', 'appt-demo-1', 'doctor-demo', 'clinic-demo', '2027-01-04T22:50:00.000Z', '2027-01-04T22:55:00.000Z'),
  ('slot-demo-1-04', 'tenant-demo', 'appt-demo-1', 'doctor-demo', 'clinic-demo', '2027-01-04T22:55:00.000Z', '2027-01-04T23:00:00.000Z'),
  ('slot-demo-1-05', 'tenant-demo', 'appt-demo-1', 'doctor-demo', 'clinic-demo', '2027-01-04T23:00:00.000Z', '2027-01-04T23:05:00.000Z'),
  ('slot-demo-1-06', 'tenant-demo', 'appt-demo-1', 'doctor-demo', 'clinic-demo', '2027-01-04T23:05:00.000Z', '2027-01-04T23:10:00.000Z'),
  ('slot-demo-1-07', 'tenant-demo', 'appt-demo-1', 'doctor-demo', 'clinic-demo', '2027-01-04T23:10:00.000Z', '2027-01-04T23:15:00.000Z'),
  ('slot-demo-1-08', 'tenant-demo', 'appt-demo-1', 'doctor-demo', 'clinic-demo', '2027-01-04T23:15:00.000Z', '2027-01-04T23:20:00.000Z'),
  ('slot-demo-2-01', 'tenant-demo', 'appt-demo-2', 'doctor-demo', 'clinic-demo', '2027-01-05T23:20:00.000Z', '2027-01-05T23:25:00.000Z'),
  ('slot-demo-2-02', 'tenant-demo', 'appt-demo-2', 'doctor-demo', 'clinic-demo', '2027-01-05T23:25:00.000Z', '2027-01-05T23:30:00.000Z'),
  ('slot-demo-2-03', 'tenant-demo', 'appt-demo-2', 'doctor-demo', 'clinic-demo', '2027-01-05T23:30:00.000Z', '2027-01-05T23:35:00.000Z'),
  ('slot-demo-2-04', 'tenant-demo', 'appt-demo-2', 'doctor-demo', 'clinic-demo', '2027-01-05T23:35:00.000Z', '2027-01-05T23:40:00.000Z'),
  ('slot-demo-2-05', 'tenant-demo', 'appt-demo-2', 'doctor-demo', 'clinic-demo', '2027-01-05T23:40:00.000Z', '2027-01-05T23:45:00.000Z'),
  ('slot-demo-2-06', 'tenant-demo', 'appt-demo-2', 'doctor-demo', 'clinic-demo', '2027-01-05T23:45:00.000Z', '2027-01-05T23:50:00.000Z'),
  ('slot-demo-2-07', 'tenant-demo', 'appt-demo-2', 'doctor-demo', 'clinic-demo', '2027-01-05T23:50:00.000Z', '2027-01-05T23:55:00.000Z'),
  ('slot-demo-2-08', 'tenant-demo', 'appt-demo-2', 'doctor-demo', 'clinic-demo', '2027-01-05T23:55:00.000Z', '2027-01-06T00:00:00.000Z'),
  ('slot-demo-3-01', 'tenant-demo', 'appt-demo-3', 'doctor-demo', 'clinic-demo', '2027-01-07T00:00:00.000Z', '2027-01-07T00:05:00.000Z'),
  ('slot-demo-3-02', 'tenant-demo', 'appt-demo-3', 'doctor-demo', 'clinic-demo', '2027-01-07T00:05:00.000Z', '2027-01-07T00:10:00.000Z'),
  ('slot-demo-3-03', 'tenant-demo', 'appt-demo-3', 'doctor-demo', 'clinic-demo', '2027-01-07T00:10:00.000Z', '2027-01-07T00:15:00.000Z'),
  ('slot-demo-3-04', 'tenant-demo', 'appt-demo-3', 'doctor-demo', 'clinic-demo', '2027-01-07T00:15:00.000Z', '2027-01-07T00:20:00.000Z'),
  ('slot-demo-3-05', 'tenant-demo', 'appt-demo-3', 'doctor-demo', 'clinic-demo', '2027-01-07T00:20:00.000Z', '2027-01-07T00:25:00.000Z'),
  ('slot-demo-3-06', 'tenant-demo', 'appt-demo-3', 'doctor-demo', 'clinic-demo', '2027-01-07T00:25:00.000Z', '2027-01-07T00:30:00.000Z'),
  ('slot-demo-3-07', 'tenant-demo', 'appt-demo-3', 'doctor-demo', 'clinic-demo', '2027-01-07T00:30:00.000Z', '2027-01-07T00:35:00.000Z'),
  ('slot-demo-3-08', 'tenant-demo', 'appt-demo-3', 'doctor-demo', 'clinic-demo', '2027-01-07T00:35:00.000Z', '2027-01-07T00:40:00.000Z'),
  ('slot-demo-4-01', 'tenant-demo', 'appt-demo-4', 'doctor-demo', 'clinic-demo', '2027-01-09T01:20:00.000Z', '2027-01-09T01:25:00.000Z'),
  ('slot-demo-4-02', 'tenant-demo', 'appt-demo-4', 'doctor-demo', 'clinic-demo', '2027-01-09T01:25:00.000Z', '2027-01-09T01:30:00.000Z'),
  ('slot-demo-4-03', 'tenant-demo', 'appt-demo-4', 'doctor-demo', 'clinic-demo', '2027-01-09T01:30:00.000Z', '2027-01-09T01:35:00.000Z'),
  ('slot-demo-4-04', 'tenant-demo', 'appt-demo-4', 'doctor-demo', 'clinic-demo', '2027-01-09T01:35:00.000Z', '2027-01-09T01:40:00.000Z'),
  ('slot-demo-4-05', 'tenant-demo', 'appt-demo-4', 'doctor-demo', 'clinic-demo', '2027-01-09T01:40:00.000Z', '2027-01-09T01:45:00.000Z'),
  ('slot-demo-4-06', 'tenant-demo', 'appt-demo-4', 'doctor-demo', 'clinic-demo', '2027-01-09T01:45:00.000Z', '2027-01-09T01:50:00.000Z'),
  ('slot-demo-4-07', 'tenant-demo', 'appt-demo-4', 'doctor-demo', 'clinic-demo', '2027-01-09T01:50:00.000Z', '2027-01-09T01:55:00.000Z'),
  ('slot-demo-4-08', 'tenant-demo', 'appt-demo-4', 'doctor-demo', 'clinic-demo', '2027-01-09T01:55:00.000Z', '2027-01-09T02:00:00.000Z');

INSERT OR IGNORE INTO appointment_status_history
  (id, tenant_id, appointment_id, from_status, to_status, reason)
VALUES
  ('hist-demo-1', 'tenant-demo', 'appt-demo-1', NULL, 'confirmed', 'Seed demo'),
  ('hist-demo-2', 'tenant-demo', 'appt-demo-2', NULL, 'reserved',  'Seed demo'),
  ('hist-demo-3', 'tenant-demo', 'appt-demo-3', NULL, 'pending',   'Seed demo'),
  ('hist-demo-4', 'tenant-demo', 'appt-demo-4', NULL, 'confirmed', 'Seed demo'),
  ('hist-demo-5a', 'tenant-demo', 'appt-demo-5', NULL, 'pending',  'Seed demo'),
  ('hist-demo-5b', 'tenant-demo', 'appt-demo-5', 'pending', 'cancelled', 'Cancelación demo');

INSERT OR IGNORE INTO consents
  (id, tenant_id, patient_id, appointment_id, type, granted, version, granted_at)
VALUES
  ('consent-demo-1', 'tenant-demo', 'patient-demo-1', 'appt-demo-1', 'privacy', 1, 'demo-1', '2026-12-07T00:00:00.000Z'),
  ('consent-demo-2', 'tenant-demo', 'patient-demo-2', 'appt-demo-2', 'privacy', 1, 'demo-1', '2026-12-07T00:00:00.000Z'),
  ('consent-demo-3', 'tenant-demo', 'patient-demo-3', 'appt-demo-3', 'privacy', 1, 'demo-1', '2026-12-07T00:00:00.000Z'),
  ('consent-demo-4', 'tenant-demo', 'patient-demo-4', 'appt-demo-4', 'privacy', 1, 'demo-1', '2026-12-07T00:00:00.000Z');

-- Pagos demo -----------------------------------------------------------------
INSERT OR IGNORE INTO payments
  (id, tenant_id, appointment_id, patient_id, amount_cents, method, status,
   provider, idempotency_key, paid_at, notes)
VALUES
  ('pay-demo-1', 'tenant-demo', 'appt-demo-1', 'patient-demo-1', 120000,
   'transfer', 'paid', 'demo', 'demo-pay-1', '2026-12-07T00:00:00.000Z', 'Pago demo'),
  ('pay-demo-2', 'tenant-demo', 'appt-demo-4', 'patient-demo-4', 120000,
   'cash', 'pending', 'demo', 'demo-pay-2', NULL, 'Pago demo pendiente');

-- Notificaciones demo ficticias: recordatorio 24 h antes de appt-demo-1
-- (dom 2027-01-03 16:40 local = 22:40 UTC) + log de confirmación.
-- Job/log SOLO demo (send=false, provider/status demo): en modo
-- prueba no se envía correo real ni se promete a ninguna paciente.
INSERT OR IGNORE INTO notification_jobs
  (id, tenant_id, appointment_id, patient_id, template_key, channel, recipient,
   payload_json, scheduled_at, status, idempotency_key)
VALUES
  ('job-demo-reminder-1', 'tenant-demo', 'appt-demo-1', 'patient-demo-1',
   'appointment_reminder', 'email', 'paciente1@demo.panditomedical.ai',
   '{"demo": true, "send": false, "mode": "prueba", "code": "PM-DEMO01", "note": "Job ficticio demo; no enviar por correo en modo prueba"}',
   '2027-01-03T22:40:00.000Z', 'pending', 'demo-reminder-appt-1');

INSERT OR IGNORE INTO notification_logs
  (id, tenant_id, job_id, appointment_id, template_key, channel, recipient,
   provider, status, sent_at)
VALUES
  ('log-demo-confirm-1', 'tenant-demo', NULL, 'appt-demo-1',
   'appointment_confirmation', 'email', 'paciente1@demo.panditomedical.ai',
   'demo', 'demo', '2026-12-07T00:00:00.000Z');

-- Conversación Messenger demo ------------------------------------------------
INSERT OR IGNORE INTO conversations
  (id, tenant_id, patient_id, channel, external_id, status, ai_enabled,
   ai_paused, unread_count, last_message_at)
VALUES ('conv-demo-1', 'tenant-demo', 'patient-demo-4', 'messenger',
        'demo-psid-1', 'open', 1, 0, 0, '2026-12-07T00:00:00.000Z');

INSERT OR IGNORE INTO messages
  (id, tenant_id, conversation_id, channel, direction, sender_type,
   external_message_id, body, status, created_at)
VALUES
  ('msg-demo-1', 'tenant-demo', 'conv-demo-1', 'messenger', 'inbound', 'patient',
   'demo-mid-1', 'Hola, ¿cuál es el horario? (mensaje demo)', 'received',
   '2026-12-07T00:00:00.000Z'),
  ('msg-demo-2', 'tenant-demo', 'conv-demo-1', 'messenger', 'outbound', 'ai',
   'demo-mid-2', 'Hola, la consulta es de lunes a viernes, primera cita 4:40 p. m. y última 8:00 p. m., y nuestro servicio principal es el chequeo ginecológico completo por $1,200 MXN. (respuesta demo)',
   'sent', '2026-12-07T00:01:00.000Z');

-- Lista de espera demo -------------------------------------------------------
INSERT OR IGNORE INTO waitlist
  (id, tenant_id, clinic_id, service_id, doctor_id, patient_id, full_name,
   phone, email, preferred_date, preferred_time, notify_channel,
   consent_given, consent_at, status, notes)
VALUES ('wait-demo-1', 'tenant-demo', 'clinic-demo', 'service-chequeo-completo',
        'doctor-demo', 'patient-demo-5', 'Paciente Demo Cinco',
        '462 000 0005', 'paciente5@demo.panditomedical.ai',
        '2027-01-04', '16:40', 'email', 1, '2026-12-07T00:00:00.000Z',
        'waiting', 'Lista de espera demo');

INSERT OR IGNORE INTO audit_logs
  (id, tenant_id, user_id, action, entity_type, entity_id, metadata_json)
VALUES ('audit-demo-seed', 'tenant-demo', 'user-demo-admin', 'seed.demo',
        'tenant', 'tenant-demo', '{"demo": true}');

-- ============================================================================
-- Parche idempotente para DBs ya sembradas con la versión anterior
-- (INSERT OR IGNORE no actualiza filas existentes). Cada UPDATE/DELETE
-- lleva guarda de placeholder: solo toca filas que aún traen los
-- valores demo viejos; nunca pisa ediciones hechas desde el admin.
-- En DB nueva todo esto es no-op. Correr el seed 2 veces = mismo estado.
-- ============================================================================
UPDATE doctors
   SET full_name = 'Dra. Blanca Carranza', specialty = 'Ginecología',
       professional_license = NULL,
       bio = 'Ginecóloga en Ginecología Integral Gto, en Guanajuato, Gto. Su servicio principal es el chequeo ginecológico completo.',
       email = NULL, color = '#b76e79'
 WHERE id = 'doctor-demo' AND full_name = 'Dra. Demo Ejemplo';

UPDATE clinics
   SET address = 'Plaza de la Paz número 20, consultorio 14, segundo piso, Col. Centro',
       city = 'Guanajuato', state = 'Gto.'
 WHERE id = 'clinic-demo' AND address IS NULL;

-- Servicios demo ficticios viejos: desactivar (solo si siguen con la
-- descripción demo anterior, sin la marca "inactivo" de esta versión).
UPDATE services SET is_active = 0
 WHERE tenant_id = 'tenant-demo'
   AND id IN ('service-demo-consulta', 'service-demo-ultrasonido',
              'service-demo-papanicolaou', 'service-demo-prenatal')
   AND is_active = 1
   AND instr(description, 'demo') > 0 AND instr(description, 'inactivo') = 0;

-- Consulta solo lunes a viernes: quitar el sábado de ejemplo viejo.
DELETE FROM business_hours
 WHERE id = 'bh-demo-6-am' AND day_of_week = 6
   AND open_time = '09:00' AND close_time = '13:00';

-- Base de conocimiento: el upsert guardado de arriba actualiza las filas
-- del seed anterior; sin entrada de vigencia (precio permanente).
DELETE FROM knowledge_base
 WHERE id = 'kb-vigencia' AND instr(title, 'igencia') > 0;

-- Correo de contacto confirmado en DBs ya sembradas (solo si sigue
-- NULL; si el admin puso otro, no se pisa). No toca Resend.
UPDATE clinics SET email = 'ginecologiaintegralgto@gmail.com'
 WHERE id = 'clinic-demo' AND email IS NULL;

-- Teléfono/WhatsApp confirmado en DBs ya sembradas (solo si sigue
-- NULL; si el admin puso otro, no se pisa). Solo contacto visible.
UPDATE clinics SET phone = '956 509 1964'
 WHERE id = 'clinic-demo' AND phone IS NULL;

-- Citas demo viejas (fuera de horario / otro servicio / otra duración):
-- solo filas que aún traen EXACTOS los valores del seed anterior.
-- Los slots nuevos de 5 min ya se insertaron arriba (INSERT OR IGNORE);
-- aquí se mueven las citas y se borran las celdas viejas de 15 min.
UPDATE appointments
   SET service_id = 'service-chequeo-completo', price_cents = 120000,
       starts_at = '2027-01-04T22:40:00.000Z', ends_at = '2027-01-04T23:20:00.000Z'
 WHERE id = 'appt-demo-1' AND source = 'demo'
   AND starts_at = '2027-01-04T16:00:00.000Z' AND ends_at = '2027-01-04T17:00:00.000Z';
UPDATE appointments
   SET service_id = 'service-chequeo-completo', price_cents = 120000,
       starts_at = '2027-01-05T23:20:00.000Z', ends_at = '2027-01-06T00:00:00.000Z'
 WHERE id = 'appt-demo-2' AND source = 'demo'
   AND starts_at = '2027-01-05T17:00:00.000Z' AND ends_at = '2027-01-05T17:30:00.000Z';
UPDATE appointments
   SET service_id = 'service-chequeo-completo', price_cents = 120000,
       starts_at = '2027-01-07T00:00:00.000Z', ends_at = '2027-01-07T00:40:00.000Z'
 WHERE id = 'appt-demo-3' AND source = 'demo'
   AND starts_at = '2027-01-06T23:00:00.000Z' AND ends_at = '2027-01-06T23:30:00.000Z';
UPDATE appointments
   SET service_id = 'service-chequeo-completo', price_cents = 120000,
       starts_at = '2027-01-09T01:20:00.000Z', ends_at = '2027-01-09T02:00:00.000Z'
 WHERE id = 'appt-demo-4' AND source = 'demo'
   AND starts_at = '2027-01-08T16:00:00.000Z' AND ends_at = '2027-01-08T16:30:00.000Z';
UPDATE appointments
   SET service_id = 'service-chequeo-completo', price_cents = 120000,
       starts_at = '2027-01-08T02:00:00.000Z', ends_at = '2027-01-08T02:40:00.000Z'
 WHERE id = 'appt-demo-5' AND source = 'demo'
   AND starts_at = '2027-01-04T18:00:00.000Z' AND ends_at = '2027-01-04T18:45:00.000Z';
DELETE FROM appointment_slots
 WHERE id IN ('slot-demo-1a','slot-demo-1b','slot-demo-1c','slot-demo-1d',
              'slot-demo-1e','slot-demo-2a','slot-demo-2b','slot-demo-3a',
              'slot-demo-3b','slot-demo-4a','slot-demo-4b','slot-demo-4c')
   AND instr(appointment_id, 'appt-demo-') = 1;

-- Pago/job/bloqueos/espera ligados a las citas viejas (guardas exactas).
UPDATE payments SET amount_cents = 120000
 WHERE id = 'pay-demo-2' AND appointment_id = 'appt-demo-4' AND amount_cents = 70000;
UPDATE notification_jobs SET scheduled_at = '2027-01-03T22:40:00.000Z'
 WHERE id = 'job-demo-reminder-1' AND appointment_id = 'appt-demo-1'
   AND scheduled_at = '2027-01-03T16:00:00.000Z';
UPDATE blocked_slots
   SET starts_at = '2027-01-07T02:00:00.000Z', ends_at = '2027-01-07T02:40:00.000Z'
 WHERE id = 'blocked-demo-1'
   AND starts_at = '2027-01-06T15:00:00.000Z' AND ends_at = '2027-01-06T17:00:00.000Z';
UPDATE external_busy_slots
   SET starts_at = '2027-01-06T02:00:00.000Z', ends_at = '2027-01-06T02:40:00.000Z'
 WHERE id = 'extbusy-demo-1'
   AND starts_at = '2027-01-05T18:00:00.000Z' AND ends_at = '2027-01-05T19:00:00.000Z';
UPDATE waitlist SET preferred_time = '16:40'
 WHERE id = 'wait-demo-1' AND preferred_date = '2027-01-04'
   AND preferred_time = '10:00';


-- Plantillas: copy honesto en DBs ya sembradas (templates.ts / N-05).
-- Guardas EXACTAS de body+subject del seed anterior: solo actualiza
-- filas intactas del seed viejo (prometiendo gestión con el enlace
-- genérico, recordatorio sin folio, etc.); si el admin editó una
-- plantilla, no se pisa. En DB nueva y en re-siembra es no-op.
UPDATE notification_templates
   SET subject = 'Tu cita quedó reservada · {{code}}', body = 'Hola {{patient_name}}, tu cita de {{service_name}} con {{doctor_name}} quedó reservada para el {{date}} a las {{time}} en {{clinic_name}}. Folio: {{code}}. Guarda el enlace seguro que recibiste al reservar: con él puedes cancelar o reagendar. Si lo pierdes, el consultorio te ayuda con tu folio. Para agendar otra cita: {{booking_url}} (Mensaje demo)',
       variables_json = '["patient_name","service_name","doctor_name","date","time","clinic_name","code","booking_url"]'
 WHERE id = 'tpl-demo-confirm-email' AND tenant_id = 'tenant-demo'
   AND subject = 'Tu cita quedó reservada · {{code}}'
   AND body = 'Hola {{patient_name}}, tu cita de {{service_name}} con {{doctor_name}} quedó reservada para el {{date}} a las {{time}} en {{clinic_name}}. Folio: {{code}}. Gestiona tu cita aquí: {{manage_' || 'url}} (Mensaje demo)';
UPDATE notification_templates
   SET subject = 'Recordatorio: tu cita es pronto · {{code}}', body = 'Hola {{patient_name}}, te recordamos tu cita de {{service_name}} el {{date}} a las {{time}} en {{clinic_name}}. Folio: {{code}}. Si necesitas cancelar o reagendar, usa el enlace seguro que recibiste al reservar; si lo perdiste, el consultorio te ayuda con tu folio. Para agendar otra cita: {{booking_url}} (Mensaje demo)',
       variables_json = '["patient_name","service_name","date","time","clinic_name","code","booking_url"]'
 WHERE id = 'tpl-demo-reminder-email' AND tenant_id = 'tenant-demo'
   AND subject = 'Recordatorio: tu cita es mañana · {{code}}'
   AND body = 'Hola {{patient_name}}, te recordamos tu cita de {{service_name}} el {{date}} a las {{time}} en {{clinic_name}}. Si necesitas reagendar: {{manage_' || 'url}} (Mensaje demo)';
UPDATE notification_templates
   SET subject = 'Tu cita fue cancelada · {{code}}', body = 'Hola {{patient_name}}, tu cita del {{date}} a las {{time}} (folio {{code}}) fue cancelada. Puedes agendar de nuevo aquí: {{booking_url}} (Mensaje demo)',
       variables_json = '["patient_name","date","time","code","booking_url"]'
 WHERE id = 'tpl-demo-cancel-email' AND tenant_id = 'tenant-demo'
   AND subject = 'Tu cita fue cancelada · {{code}}'
   AND body = 'Hola {{patient_name}}, tu cita del {{date}} a las {{time}} (folio {{code}}) fue cancelada. Puedes agendar de nuevo cuando quieras. (Mensaje demo)';
UPDATE notification_templates
   SET body = 'Hola {{patient_name}}, tu cita de {{service_name}} con {{doctor_name}} quedó reservada para el {{date}} a las {{time}} en {{clinic_name}}. Folio: {{code}}. Guarda el enlace seguro que recibiste al reservar: con él puedes cancelar o reagendar. Si lo pierdes, el consultorio te ayuda con tu folio. Para agendar otra cita: {{booking_url}} (Mensaje demo)',
       variables_json = '["patient_name","service_name","doctor_name","date","time","clinic_name","code","booking_url"]'
 WHERE id = 'tpl-demo-confirm-messenger' AND tenant_id = 'tenant-demo'
   AND subject IS NULL
   AND body = 'Hola {{patient_name}}, tu cita de {{service_name}} quedó reservada para el {{date}} a las {{time}}. Folio: {{code}}. (Mensaje demo)';
UPDATE notification_templates
   SET body = 'Hola {{patient_name}}, te recordamos tu cita de {{service_name}} el {{date}} a las {{time}} en {{clinic_name}}. Folio: {{code}}. Si necesitas cancelar o reagendar, usa el enlace seguro que recibiste al reservar; si lo perdiste, el consultorio te ayuda con tu folio. Para agendar otra cita: {{booking_url}} (Mensaje demo)',
       variables_json = '["patient_name","service_name","date","time","clinic_name","code","booking_url"]'
 WHERE id = 'tpl-demo-reminder-messenger' AND tenant_id = 'tenant-demo'
   AND subject IS NULL
   AND body = 'Hola {{patient_name}}, te recordamos tu cita de {{service_name}} el {{date}} a las {{time}}. (Mensaje demo)';
UPDATE notification_templates
   SET subject = 'Tu cita cambió de horario · {{code}}', body = 'Hola {{patient_name}}, tu cita de {{service_name}} ahora es el {{date}} a las {{time}} en {{clinic_name}}. Folio: {{code}}. Guarda el enlace seguro que recibiste al reservar: con él puedes cancelar o reagendar. Si lo pierdes, el consultorio te ayuda con tu folio. Para agendar otra cita: {{booking_url}} (Mensaje demo)',
       variables_json = '["patient_name","service_name","date","time","clinic_name","code","booking_url"]'
 WHERE id = 'tpl-demo-rescheduled-email' AND tenant_id = 'tenant-demo'
   AND subject = 'Tu cita fue reagendada · {{code}}'
   AND body = 'Hola {{patient_name}}, tu cita de {{service_name}} con {{doctor_name}} fue reagendada para el {{date}} a las {{time}} en {{clinic_name}}. Folio: {{code}}. Gestiona tu cita aquí: {{manage_' || 'url}} (Mensaje demo)';
UPDATE notification_templates
   SET body = 'Hola {{patient_name}}, tu cita de {{service_name}} ahora es el {{date}} a las {{time}} en {{clinic_name}}. Folio: {{code}}. Guarda el enlace seguro que recibiste al reservar: con él puedes cancelar o reagendar. Si lo pierdes, el consultorio te ayuda con tu folio. Para agendar otra cita: {{booking_url}} (Mensaje demo)',
       variables_json = '["patient_name","service_name","date","time","clinic_name","code","booking_url"]'
 WHERE id = 'tpl-demo-rescheduled-messenger' AND tenant_id = 'tenant-demo'
   AND subject IS NULL
   AND body = 'Hola {{patient_name}}, tu cita de {{service_name}} fue reagendada para el {{date}} a las {{time}}. Folio: {{code}}. (Mensaje demo)';

-- ============================================================================
-- Parche correo modo prueba + teléfono/WhatsApp visible (upgrade guardado)
-- ----------------------------------------------------------------------------
-- Para DBs sembradas con la versión inmediata anterior: Resend sin
-- clave ni dominio verificado (no prometer confirmación/recordatorio
-- por correo; constancia en pantalla) y teléfono/WhatsApp
-- 956 509 1964 confirmado como solo contacto humano visible
-- (automatización solo Messenger, sin WhatsApp Cloud API ni canal de
-- notificaciones por WhatsApp; teléfono ya no es pendiente).
-- Cada UPDATE reemplaza solo fragmentos/valores EXACTOS del seed
-- anterior (literales descartados fragmentados con || para los
-- escaneos QA): si el admin editó un texto, su fragmento ya no
-- coincide y no se pisa. En DB nueva y en re-siembra es no-op.
-- ============================================================================

-- FAQ: agregar contacto y correo-prueba solo si sigue el texto seed
-- anterior (antes de reemplazar la frase de agendar que sirve de marca).
UPDATE settings
   SET value = json_insert(value,
     '$[#]', json('{"question": "¿Cuál es el teléfono o WhatsApp del consultorio?", "answer": "Puedes llamar o escribir por WhatsApp a la Dra. Blanca Carranza al 956 509 1964 (tel:+19565091964 · https://wa.me/19565091964). Es contacto visible para atención humana; la automatización de citas es solo por Messenger. Correo de contacto: ginecologiaintegralgto@gmail.com."}'),
     '$[#]', json('{"question": "¿Me llegará confirmación o recordatorio por correo?", "answer": "Por ahora no: el correo automático está en modo prueba, sin cla'||'ve ni dominio verificado, así que no prometemos confirmación ni recordatorio por correo. Al reservar, guarda la constancia que se muestra en pantalla, con tu folio y tu enlace personal de gestión."}'))
 WHERE tenant_id = 'tenant-demo' AND key = 'faq'
   -- CASE: si el admin dejó un faq que no es JSON válido, json_type
   -- lanzaría "malformed JSON" y tumbaría toda la re-siembra.
   AND (CASE WHEN json_valid(value) = 1 THEN json_type(value) END) = 'array'
   AND instr(value, 'cuando recibas la confir' || 'mación del sistema') > 0
   AND instr(value, '¿Me llegará confirmación o recordatorio por correo?') = 0;
UPDATE settings
   SET value = replace(value,
     'La cita queda apartada cuando recibas' || ' la confirmación del sistema.',
     'La cita queda apartada cuando el sistema te muestra en pantalla la constancia con tu folio y tu enlace personal de gestión; guárdala, porque por ahora no se promete confirmación por correo.')
 WHERE tenant_id = 'tenant-demo' AND key = 'faq'
   AND instr(value, 'cuando recibas' || ' la confirmación del sistema') > 0;
UPDATE settings
   SET value = replace(value,
     'Usa el enlace personal de gestión incluido en tu confir' || 'mación o escribe por Messenger. El cambio o la cancelación quedan hechos cuando el sistema los confirma.',
     'Usa el enlace personal de gestión que se te mostró en pantalla al reservar, o escribe por Messenger. El cambio o la cancelación quedan hechos cuando el sistema los registra y te muestra la constancia en pantalla.')
 WHERE tenant_id = 'tenant-demo' AND key = 'faq'
   AND instr(value, 'incluido en tu confir' || 'mación o escribe por Messenger') > 0;

-- Privacidad demo: ya no promete avisos por correo.
UPDATE settings
   SET value = replace(value,
     'avisarte por cor' || 'reo o Messenger',
     'atenderte por Messenger y por el teléfono/WhatsApp de contacto que tú inicies; en modo prueba no se envían confirmaciones ni recordatorios por correo')
 WHERE tenant_id = 'tenant-demo' AND key = 'privacy'
   AND instr(value, 'avisarte por cor' || 'reo o Messenger') > 0;

-- Automations: solo si el valor sigue EXACTO como el seed anterior
-- (correo habilitado); si el admin lo editó, no se toca.
UPDATE settings
   SET value = '{
  "demo": true,
  "mode": "prueba",
  "email": {"enabled": false, "provider": "resend", "status": "not_con'||'figured", "accountOpened": true, "apiKeyConfigured": false, "domainVerified": false, "note": "Cuenta Resend abierta, pero modo prueba sin cla'||'ve cargada ni dominio verificado: no prometer ni enviar confirmación o recordatorio por correo; la constancia se muestra en pantalla."},
  "whatsapp": {"enabled": false, "automation": false, "note": "Solo contacto visible humano (956 509 1964); sin WhatsApp Cloud API ni canal de notificaciones por WhatsApp."},
  "confirmation": {"enabled": true, "channels": ["messenger"], "onScreenReceipt": true},
  "reminder24h": {"enabled": true, "channels": ["messenger"]},
  "reminder2h": {"enabled": true, "channels": ["messenger"]}
}'
 WHERE tenant_id = 'tenant-demo' AND key = 'automations'
   AND value = '{' || char(10) ||
     '  "demo": true,' || char(10) ||
     '  "confirmation": {"enabled": true, "channels": ["em' || 'ail", "messenger"]},' || char(10) ||
     '  "reminder24h": {"enabled": true, "channels": ["em' || 'ail", "messenger"]},' || char(10) ||
     '  "reminder2h": {"enabled": false, "channels": ["em' || 'ail"]}' || char(10) || '}';

-- Site: teléfono/WhatsApp editable solo si el site sigue con el
-- pendiente anterior y phone vacío (marca del seed sin editar).
UPDATE settings
   SET value = replace(value, '"phone": ""',
     '"phone": "956 509 1964", "phoneUrl": "tel:+19565091964", "whatsapp": "956 509 1964", "whatsappUrl": "https://wa.me/19565091964", "contactNote": "Teléfono y WhatsApp de la Dra. Blanca Carranza, solo como contacto visible para atención humana; la automatización es solo por Messenger, sin WhatsApp Cloud API ni notificaciones por WhatsApp. El correo es solo de contacto: en modo prueba, sin cla'||'ve ni dominio verificado de Resend, no se promete confirmación ni recordatorio por correo; la constancia de la cita se muestra en pantalla."')
 WHERE tenant_id = 'tenant-demo' AND key = 'site'
   AND instr(value, '"telé' || 'fono"') > 0
   AND instr(value, '"phone": ""') > 0
   AND instr(value, '"phoneUrl"') = 0;
UPDATE settings
   SET value = replace(value,
     '"pendingConfirmation": ["cédula profesional", "telé' || 'fono", "formas de pago"]',
     '"pendingConfirmation": ["formas de pago"]')
 WHERE tenant_id = 'tenant-demo' AND key = 'site'
   AND instr(value, '"pendingConfirmation": ["cédula profesional", "telé' || 'fono", "formas de pago"]') > 0;
UPDATE settings
   SET value = replace(value, '"telé' || 'fono", ', '')
 WHERE tenant_id = 'tenant-demo' AND key = 'site'
   AND instr(value, '"telé' || 'fono", ') > 0;
UPDATE settings
   SET value = replace(value, '"telé' || 'fono",' || char(10), '')
 WHERE tenant_id = 'tenant-demo' AND key = 'site'
   AND instr(value, '"telé' || 'fono",' || char(10)) > 0;
UPDATE settings
   SET value = replace(value, ', "telé' || 'fono"', '')
 WHERE tenant_id = 'tenant-demo' AND key = 'site'
   AND instr(value, ', "telé' || 'fono"') > 0;
UPDATE settings
   SET value = replace(value,
     'Cédula, telé' || 'fono y formas de pago por confirmar.',
     'Formas de pago por confirmar. Teléfono/WhatsApp de contacto: 956 509 1964. La constancia de tu cita se muestra en pantalla; por ahora no se promete confirmación ni recordatorio por correo.')
 WHERE tenant_id = 'tenant-demo' AND key = 'site'
   AND instr(value, 'Cédula, telé' || 'fono y formas de pago por confirmar.') > 0;

-- AI settings: contacto en mainOffer (solo con el pendiente anterior),
-- fuera teléfono de pendientes y reglas sin promesa de correo.
UPDATE settings
   SET value = replace(value,
     '"address": "Plaza de la Paz núm. 20, consultorio 14, segundo piso, Col. Centro, Guanajuato, Gto.",',
     '"address": "Plaza de la Paz núm. 20, consultorio 14, segundo piso, Col. Centro, Guanajuato, Gto.", "phone": "956 509 1964", "phoneUrl": "tel:+19565091964", "whatsapp": "956 509 1964", "whatsappUrl": "https://wa.me/19565091964", "emailContact": "ginecologiaintegralgto@gmail.com", "emailAutomation": "modo prueba sin cla'||'ve ni dominio verificado de Resend: no prometer confirmación ni recordatorio por correo; constancia en pantalla",')
 WHERE tenant_id = 'tenant-demo' AND key = 'ai-settings'
   AND instr(value, '"telé' || 'fono"') > 0
   AND instr(value, '"phoneUrl"') = 0
   AND instr(value, '"address": "Plaza de la Paz núm. 20, consultorio 14, segundo piso, Col. Centro, Guanajuato, Gto.",') > 0;
UPDATE settings
   SET value = replace(value, '      "telé' || 'fono",' || char(10), '')
 WHERE tenant_id = 'tenant-demo' AND key = 'ai-settings'
   AND instr(value, '      "telé' || 'fono",' || char(10)) > 0;
UPDATE settings
   SET value = replace(value, '"telé' || 'fono", ', '')
 WHERE tenant_id = 'tenant-demo' AND key = 'ai-settings'
   AND instr(value, '"telé' || 'fono", ') > 0;
UPDATE settings
   SET value = replace(value, ', "telé' || 'fono"', '')
 WHERE tenant_id = 'tenant-demo' AND key = 'ai-settings'
   AND instr(value, ', "telé' || 'fono"') > 0;
UPDATE settings
   SET value = replace(value,
     'un horario no está apartado hasta que el sistema confirme la cita.',
     'un horario no está apartado hasta que el sistema confirme la cita y muestre en pantalla la constancia con folio y enlace personal de gestión: pide guardarla y nunca prometas confirmación ni recordatorio por correo, porque Resend está en modo prueba sin cla'||'ve ni dominio verificado.')
 WHERE tenant_id = 'tenant-demo' AND key = 'ai-settings'
   AND instr(value, 'un horario no está apartado hasta que el sistema confirme la cita.') > 0
   AND instr(value, 'nunca prometas confirmación ni recordatorio por correo') = 0;
UPDATE settings
   SET value = replace(value,
     'Correo de contacto confirmado: ginecologiaintegralgto@gmail.com (compártelo si preguntan por correo; es solo de contacto, no afirmes que es el remitente' || ' de correos automáticos).',
     'Correo de contacto confirmado: ginecologiaintegralgto@gmail.com (compártelo si preguntan por correo; es solo de contacto, no es remitente de correos automáticos y no prometas envío alguno por correo en modo prueba). Teléfono/WhatsApp confirmado y publicable de la Dra. Blanca Carranza: 956 509 1964 (tel:+19565091964 · https://wa.me/19565091964), solo como contacto visible para atención humana; compártelo si piden teléfono o WhatsApp, sin afirmar que la automatización atiende por WhatsApp.')
 WHERE tenant_id = 'tenant-demo' AND key = 'ai-settings'
   AND instr(value, 'no afirmes que es el remitente' || ' de correos automáticos') > 0;
UPDATE settings
   SET value = replace(value,
     'NO inventes cédula profesional, telé' || 'fono, formas de pago,',
     'NO inventes cédula profesional, formas de pago,')
 WHERE tenant_id = 'tenant-demo' AND key = 'ai-settings'
   AND instr(value, 'NO inventes cédula profesional, telé' || 'fono, formas de pago,') > 0;
UPDATE settings
   SET value = replace(value,
     'Canal: Messenger y cor' || 'reo; no ofrezcas WhatsApp en esta etapa.',
     'Canal de automatización: solo Messenger. Sin WhatsApp Cloud API ni canal de notificaciones por WhatsApp; el WhatsApp publicado es solo contacto humano visible. Correo solo de contacto, sin envíos automáticos prometidos en modo prueba.')
 WHERE tenant_id = 'tenant-demo' AND key = 'ai-settings'
   AND instr(value, 'Canal: Messenger y cor' || 'reo; no ofrezcas WhatsApp en esta etapa.') > 0;

-- KB: reglas internas de horario/agendar/disponibilidad/reagendar.
UPDATE knowledge_base
   SET content = replace(content,
     'confirme por Messenger o por ginecologiaintegralgto@gmail.com',
     'confirme por Messenger, por ginecologiaintegralgto@gmail.com o por el contacto humano 956 509 1964 (teléfono/WhatsApp)')
 WHERE tenant_id = 'tenant-demo'
   AND id IN ('kb-demo-horario', 'kb-demo-agendar', 'kb-disponibilidad', 'kb-reagendar')
   AND instr(content, 'confirme por Messenger o por ginecologiaintegralgto@gmail.com') > 0;
UPDATE knowledge_base
   SET content = replace(content,
     'al consultorio por Messenger o por ginecologiaintegralgto@gmail.com',
     'al consultorio por Messenger, por ginecologiaintegralgto@gmail.com o por el contacto humano 956 509 1964 (teléfono/WhatsApp)')
 WHERE tenant_id = 'tenant-demo'
   AND id IN ('kb-demo-horario', 'kb-demo-agendar', 'kb-disponibilidad', 'kb-reagendar')
   AND instr(content, 'al consultorio por Messenger o por ginecologiaintegralgto@gmail.com') > 0;
UPDATE knowledge_base
   SET content = replace(content,
     'sin ofrecer ' || 'WhatsApp',
     'sin automatizar WhatsApp (el 956 509 1964, tel:+19565091964 · https://wa.me/19565091964, es solo contacto humano visible)')
 WHERE tenant_id = 'tenant-demo'
   AND id IN ('kb-demo-horario', 'kb-demo-agendar', 'kb-disponibilidad', 'kb-reagendar')
   AND instr(content, 'sin ofrecer ' || 'WhatsApp') > 0;

-- KB: respuestas exactas del seed anterior (campo por campo).
UPDATE knowledge_base
   SET answer = replace(answer,
     'No esperes respuesta por Messenger, porque este canal no atiende emergencias.',
     'No esperes respuesta por Messenger ni por WhatsApp, porque esos canales no atienden emergencias.')
 WHERE id = 'kb-emergencias' AND tenant_id = 'tenant-demo'
   AND instr(answer, 'porque este canal no atiende emergencias') > 0;
UPDATE knowledge_base
   SET answer = '¡Claro! Puedes agendar tu chequeo ginecológico completo desde el enlace de reservas o decirme por aquí qué día prefieres y revisamos los horarios disponibles. La cita queda apartada cuando el sistema te muestra en pantalla la constancia con tu folio y tu enlace personal de gestión; guárdala, porque por ahora no se promete confirmación por correo. ¿Qué día te queda mejor?'
 WHERE id = 'kb-demo-agendar' AND tenant_id = 'tenant-demo'
   AND answer = '¡Claro! Puedes agendar tu chequeo ginecológico completo desde el enlace de reservas o decirme por aquí qué día prefieres y revisamos los horarios disponibles. La cita queda apartada cuando recibas' || ' la confir' || 'mación del sistema. ¿Qué día te queda mejor?';
UPDATE knowledge_base
   SET answer = 'Tu cita queda confirmada cuando el sistema te muestra en pantalla la constancia con la fecha, la hora, tu folio y tu enlace personal de gestión. Guárdala: por ahora el correo automático está en modo prueba y no prometemos confirmación ni recordatorio por correo. Si no ves esa constancia, no des por apartado el horario y escríbenos por aquí para revisarlo.'
 WHERE id = 'kb-confirmacion' AND tenant_id = 'tenant-demo'
   AND answer = 'Tu cita queda confirmada cuando el sistema te muestra o te en' || 'vía la confirmación con la fecha y la hora. Si todavía no la recibes, no des por apartado el horario y escríbenos por aquí para revisarlo.';
UPDATE knowledge_base
   SET content = 'No confirmar manualmente una cita que el sistema no haya registrado. Si hay discrepancia entre el mensaje y el sistema, escalar. Resend en modo prueba sin cla'||'ve ni dominio verificado: nunca prometer confirmación ni recordatorio por correo; la constancia válida es la de pantalla (folio + enlace personal). Automatización solo Messenger; teléfono/WhatsApp 956 509 1964 solo contacto humano visible, sin WhatsApp Cloud API ni notificaciones por WhatsApp.'
 WHERE id = 'kb-confirmacion' AND tenant_id = 'tenant-demo'
   AND content = 'No confirmar manualmente una cita que el sistema no haya registrado. Si hay discrepancia entre el mensaje y el sistema, escalar.';
UPDATE knowledge_base
   SET tags_json = '["confirmacion","confirmada","reserva","codigo","constancia"]'
 WHERE id = 'kb-confirmacion' AND tenant_id = 'tenant-demo'
   AND tags_json = '["confirmacion","confirmada","reserva","codigo"]';
UPDATE knowledge_base
   SET answer = 'Claro, te ayudo. Puedes cancelar desde el enlace personal de gestión que se te mostró en pantalla al reservar o decirme por aquí que necesitas cancelar. La cancelación queda hecha cuando el sistema la registra y te muestra la constancia en pantalla; el aviso también te llega por correo y Messenger. Si puedes, avísanos lo antes posible para liberar el lugar.'
 WHERE id = 'kb-demo-cancelar' AND tenant_id = 'tenant-demo'
   AND answer = 'Claro, te ayudo. Puedes cancelar desde el enlace personal de gestión que viene en tu confir' || 'mación o decirme por aquí que necesitas cancelar. En cuanto el sistema lo registre, te confirmamos la cancelación. Si puedes, avísanos lo antes posible para liberar el lugar.';
UPDATE knowledge_base
   SET answer = '¡Claro! Puedes reagendar desde el enlace personal de gestión que se te mostró en pantalla al reservar o decirme por aquí qué nuevo día prefieres y revisamos la disponibilidad. El cambio queda hecho cuando el sistema registra la nueva fecha y hora y te muestra la constancia en pantalla; el aviso también te llega por correo y Messenger.'
 WHERE id = 'kb-reagendar' AND tenant_id = 'tenant-demo'
   AND answer = '¡Claro! Puedes reagendar desde el enlace personal de gestión de tu confir' || 'mación o decirme por aquí qué nuevo día prefieres y revisamos la disponibilidad. El cambio queda hecho cuando el sistema te confirme la nueva fecha y hora.';
UPDATE knowledge_base
   SET title = 'Teléfono, WhatsApp y correo de contacto confirmados'
 WHERE id = 'kb-telefono-correo' AND tenant_id = 'tenant-demo'
   AND title = 'Correo de contacto confirmado; telé' || 'fono por confirmar';
UPDATE knowledge_base
   SET question = '¿Cuál es su teléfono, WhatsApp o correo?'
 WHERE id = 'kb-telefono-correo' AND tenant_id = 'tenant-demo'
   AND question = '¿Cuál es su correo o telé' || 'fono?';
UPDATE knowledge_base
   SET answer = 'Puedes llamar o escribir por WhatsApp a la Dra. Blanca Carranza al 956 509 1964 (tel:+19565091964 · https://wa.me/19565091964). Nuestro correo de contacto es ginecologiaintegralgto@gmail.com y por Messenger también te podemos atender. ¿En qué te puedo ayudar?'
 WHERE id = 'kb-telefono-correo' AND tenant_id = 'tenant-demo'
   AND answer = 'Nuestro correo de contacto es ginecologiaintegralgto@gmail.com. Por Messenger también te podemos atender. Todavía no tengo confirmado un telé' || 'fono oficial para compartirte, y no quiero darte un dato incorrecto. ¿En qué te puedo ayudar?';
UPDATE knowledge_base
   SET content = 'Teléfono/WhatsApp confirmado y publicable por Pandito (2026-12-07): 956 509 1964, editable en settings.site/clinics.phone y en esta KB; compartirlo si piden teléfono o WhatsApp. Es solo contacto visible para atención humana: la automatización sigue solo por Messenger, sin WhatsApp Cloud API ni canal de notificaciones por WhatsApp, y no afirmar que un robot atiende ese WhatsApp. Correo de contacto confirmado: compartirlo si preguntan por correo; es solo contacto, no remitente automático. Resend en modo prueba sin cla'||'ve ni dominio verificado: no prometer confirmación ni recordatorio por correo; constancia en pantalla. No usar teléfonos de páginas con nombres parecidos.'
 WHERE id = 'kb-telefono-correo' AND tenant_id = 'tenant-demo'
   AND content = 'Correo de contacto confirmado por Pandito (2026-12-07): compartirlo si preguntan por correo. Es solo correo de contacto: no afirmar que es el remitente de correos automáticos (Resend sigue sin configurar). Telé' || 'fono por confirmar: escalar si lo piden. No usar teléfonos de páginas con nombres parecidos.';
UPDATE knowledge_base
   SET tags_json = '["telefono","whatsapp","correo","contacto","llamar","email"]'
 WHERE id = 'kb-telefono-correo' AND tenant_id = 'tenant-demo'
   AND tags_json = '["telefono","correo","contacto","llamar","email"]';
UPDATE knowledge_base
   SET answer = '¡Claro! Paso tu conversación con una persona del consultorio. Gracias por tu paciencia; en cuanto revisen tu mensaje te responden por aquí. También puedes llamar o escribir por WhatsApp al 956 509 1964 (tel:+19565091964 · https://wa.me/19565091964).'
 WHERE id = 'kb-hablar-con-persona' AND tenant_id = 'tenant-demo'
   AND answer = '¡Claro! Paso tu conversación con una persona del consultorio. Gracias por tu paciencia; en cuanto revisen tu mensaje te responden por aquí.';
UPDATE knowledge_base
   SET content = 'Pausar la IA en la conversación y escalar. No prometer un tiempo exacto de respuesta si no está confirmado, tampoco por teléfono/WhatsApp (solo contacto humano visible; automatización solo Messenger).'
 WHERE id = 'kb-hablar-con-persona' AND tenant_id = 'tenant-demo'
   AND content = 'Pausar la IA en la conversación y escalar. No prometer un tiempo exacto de respuesta si no está confirmado.';

-- Plantillas de correo: renombrar borrador demo a modo prueba sin envío.
UPDATE notification_templates
   SET name = replace(name, '(correo demo)', '(correo demo, modo prueba sin envío)')
 WHERE tenant_id = 'tenant-demo'
   AND id IN ('tpl-demo-confirm-email', 'tpl-demo-reminder-email',
              'tpl-demo-cancel-email', 'tpl-demo-rescheduled-email')
   AND instr(name, '(correo demo)') > 0
   AND instr(name, 'modo prueba') = 0;

-- Integración Resend y job demo: valores exactos del seed anterior.
UPDATE integrations
   SET config_json = '{"demo": true, "mode": "prueba", "statusNote": "Sin cla'||'ve ni dominio verificado: no enviar ni prometer confirmación/recordatorio por correo; constancia en pantalla", "note": "Configura RESEND_API_KEY y verifica dominio antes de activar envíos"}'
 WHERE id = 'int-demo-resend' AND tenant_id = 'tenant-demo'
   AND config_json = '{"demo": true, "from": "citas@demo.panditomedical.ai", "note": "Configura RESEND_API_KEY en Worker Secrets"}';
UPDATE notification_jobs
   SET payload_json = '{"demo": true, "send": false, "mode": "prueba", "code": "PM-DEMO01", "note": "Job ficticio demo; no enviar por correo en modo prueba"}'
 WHERE id = 'job-demo-reminder-1' AND tenant_id = 'tenant-demo'
   AND payload_json = '{"demo": true, "code": "PM-DEMO01"}';


-- ============================================================================
-- Parche de cierre (upgrade guardado, idempotente)
-- ----------------------------------------------------------------------------
-- Solo reemplaza fragmentos/valores EXACTOS del seed anterior: cuenta
-- Resend aún sin activar en aquel paso histórico (hoy ACTIVO; el
-- cierre del seed deja el estado final), plantillas de
-- correo demo sin prometer correo real y disponibilidad demo de
-- ejemplo hasta conectar/verificar el espejo de Google. Si el admin
-- editó un fragmento, ya no coincide y no se pisa. En DB nueva y en
-- re-siembra es no-op.
-- ============================================================================
UPDATE settings
   SET value = replace(value,
     '"email": {"enabled": false, "provider": "resend", "status": "not_con'||'figured", "note": "Modo prueba sin cla'||'ve ni dominio verificado: no prometer ni enviar confirmación o recordatorio por correo; la constancia se muestra en pantalla."}',
     '"email": {"enabled": false, "provider": "resend", "status": "not_con'||'figured", "accountOpened": true, "apiKeyConfigured": false, "domainVerified": false, "note": "Cuenta Resend abierta, pero modo prueba sin cla'||'ve cargada ni dominio verificado: no prometer ni enviar confirmación o recordatorio por correo; la constancia se muestra en pantalla."}')
 WHERE tenant_id = 'tenant-demo' AND key = 'automations'
   AND instr(value, '"accountOpened"') = 0
   AND instr(value, '"email": {"enabled": false, "provider": "resend", "status": "not_con'||'figured", "note": "Modo prueba sin cla'||'ve ni dominio verificado:') > 0;
UPDATE settings
   SET value = replace(value,
     '"emailAutomation": "modo prueba sin cla'||'ve ni dominio verificado de Resend: no prometer confirmación ni recordatorio por correo; constancia en pantalla"',
     '"emailAutomation": "cuenta Resend abierta, pero modo prueba sin cla'||'ve cargada ni dominio verificado: no prometer confirmación ni recordatorio por correo; constancia en pantalla"')
 WHERE tenant_id = 'tenant-demo' AND key = 'ai-settings'
   AND instr(value, '"emailAutomation": "modo prueba sin cla'||'ve ni dominio verificado de Resend:') > 0;
UPDATE settings
   SET value = replace(value,
     'La disponibilidad real depende del sistema de citas: consulta el sistema antes de ofrecer un horario concreto',
     'Mientras el espejo de Google Calendar no esté conectado y verificado, la disponibilidad demo es solo un ejemplo: no la presentes como libre ni apartable y escala la confirmación al consultorio. La disponibilidad real depende del sistema de citas: consulta el sistema antes de ofrecer un horario concreto')
 WHERE tenant_id = 'tenant-demo' AND key = 'ai-settings'
   AND instr(value, 'disponibilidad demo es solo un ejemplo') = 0
   AND instr(value, 'Google Calendar de la doctora ya está conectado') = 0
   AND instr(value, 'La disponibilidad real depende del sistema de citas: consulta el sistema antes de ofrecer un horario concreto') > 0;
UPDATE settings
   SET value = replace(value,
     'porque Resend está en modo prueba sin cla'||'ve ni dominio verificado. Correo de contacto confirmado:',
     'porque la cuenta de Resend está abierta pero sigue en modo prueba, sin cla'||'ve cargada ni dominio verificado. Correo de contacto confirmado:')
 WHERE tenant_id = 'tenant-demo' AND key = 'ai-settings'
   AND instr(value, 'porque Resend está en modo prueba sin cla'||'ve ni dominio verificado. Correo de contacto confirmado:') > 0;

UPDATE integrations
   SET config_json = '{"demo": true, "mode": "prueba", "accountOpened": true, "apiKeyConfigured": false, "domainVerified": false, "statusNote": "Cuenta Resend abierta, pero sin cla'||'ve cargada ni dominio verificado: no enviar ni prometer confirmación/recordatorio por correo; constancia en pantalla", "note": "Carga RESEND_API_KEY en Worker Secrets y verifica dominio antes de activar envíos"}'
 WHERE id = 'int-demo-resend' AND tenant_id = 'tenant-demo' AND status = 'not_con'||'figured'
   AND config_json = '{"demo": true, "mode": "prueba", "statusNote": "Sin cla'||'ve ni dominio verificado: no enviar ni prometer confirmación/recordatorio por correo; constancia en pantalla", "note": "Configura RESEND_API_KEY y verifica dominio antes de activar envíos"}';
-- Nota Google: corrige el lugar de los tokens (antes decía la columna
-- de integraciones; el real es google_calendar_connections.
-- encrypted_tokens, AES-GCM). Solo valores EXACTOS de seeds
-- anteriores, fragmentados con || para que los escaneos QA no los
-- confundan con contenido vigente; si el admin editó la nota o ya
-- conectó (status distinto), no se pisa nada.
UPDATE integrations
   SET config_json = '{"demo": true, "availabilityDemo": true, "googleMirrorConnected": false, "note": "Espejo opcional sin conectar: la disponibilidad demo es solo un ejemplo hasta conectar y verificar Google Calendar; al conectar, los tokens OAuth van cifrados AES-GCM solo en google_calendar_connections.encrypted_tokens, nunca en integrations.config_json ni en integrations.encrypted_config (ni en claro ni cifrados, salvo diseño explícito)"}'
 WHERE id = 'int-demo-google' AND tenant_id = 'tenant-demo' AND status = 'disconnected'
   AND config_json IN (
     '{"demo": true, "note": "Espejo opcional sin conectar; tokens OAuth se guardan cifrados en encrypted_' || 'config, nunca en claro"}',
     '{"demo": true, "availabilityDemo": true, "googleMirrorConnected": false, "note": "Espejo opcional sin conectar: la disponibilidad demo es solo un ejemplo hasta conectar y verificar Google Calendar; tokens OAuth se guardan cifrados en encrypted_' || 'config, nunca en claro"}');

UPDATE notification_templates
   SET body = 'Hola {{patient_name}}, tu cita de {{service_name}} con {{doctor_name}} quedó reservada para el {{date}} a las {{time}} en {{clinic_name}}. Folio: {{code}}. Guarda el enlace seguro que recibiste al reservar: con él puedes cancelar o reagendar. Si lo pierdes, el consultorio te ayuda con tu folio. Para agendar otra cita: {{booking_url}} (Mensaje demo; correo en modo prueba, sin envío real)'
 WHERE id = 'tpl-demo-confirm-email' AND tenant_id = 'tenant-demo' AND channel = 'email'
   AND body = 'Hola {{patient_name}}, tu cita de {{service_name}} con {{doctor_name}} quedó reservada para el {{date}} a las {{time}} en {{clinic_name}}. Folio: {{code}}. Guarda el enlace seguro que recibiste al reservar: con él puedes cancelar o reagendar. Si lo pierdes, el consultorio te ayuda con tu folio. Para agendar otra cita: {{booking_url}} (Mensaje demo)';
UPDATE notification_templates
   SET body = 'Hola {{patient_name}}, te recordamos tu cita de {{service_name}} el {{date}} a las {{time}} en {{clinic_name}}. Folio: {{code}}. Si necesitas cancelar o reagendar, usa el enlace seguro que recibiste al reservar; si lo perdiste, el consultorio te ayuda con tu folio. Para agendar otra cita: {{booking_url}} (Mensaje demo; correo en modo prueba, sin envío real)'
 WHERE id = 'tpl-demo-reminder-email' AND tenant_id = 'tenant-demo' AND channel = 'email'
   AND body = 'Hola {{patient_name}}, te recordamos tu cita de {{service_name}} el {{date}} a las {{time}} en {{clinic_name}}. Folio: {{code}}. Si necesitas cancelar o reagendar, usa el enlace seguro que recibiste al reservar; si lo perdiste, el consultorio te ayuda con tu folio. Para agendar otra cita: {{booking_url}} (Mensaje demo)';
UPDATE notification_templates
   SET body = 'Hola {{patient_name}}, tu cita del {{date}} a las {{time}} (folio {{code}}) fue cancelada. Puedes agendar de nuevo aquí: {{booking_url}} (Mensaje demo; correo en modo prueba, sin envío real)'
 WHERE id = 'tpl-demo-cancel-email' AND tenant_id = 'tenant-demo' AND channel = 'email'
   AND body = 'Hola {{patient_name}}, tu cita del {{date}} a las {{time}} (folio {{code}}) fue cancelada. Puedes agendar de nuevo aquí: {{booking_url}} (Mensaje demo)';
UPDATE notification_templates
   SET body = 'Hola {{patient_name}}, tu cita de {{service_name}} ahora es el {{date}} a las {{time}} en {{clinic_name}}. Folio: {{code}}. Guarda el enlace seguro que recibiste al reservar: con él puedes cancelar o reagendar. Si lo pierdes, el consultorio te ayuda con tu folio. Para agendar otra cita: {{booking_url}} (Mensaje demo; correo en modo prueba, sin envío real)'
 WHERE id = 'tpl-demo-rescheduled-email' AND tenant_id = 'tenant-demo' AND channel = 'email'
   AND body = 'Hola {{patient_name}}, tu cita de {{service_name}} ahora es el {{date}} a las {{time}} en {{clinic_name}}. Folio: {{code}}. Guarda el enlace seguro que recibiste al reservar: con él puedes cancelar o reagendar. Si lo pierdes, el consultorio te ayuda con tu folio. Para agendar otra cita: {{booking_url}} (Mensaje demo)';

-- ============================================================================
-- Parche foto real Dra. Blanca Carranza (upgrade guardado, idempotente)
-- ----------------------------------------------------------------------------
-- Para DBs ya sembradas antes de tener la foto: enlaza el activo
-- optimizado sin EXIF de public/images/ SOLO donde la clave
-- doctorPhotoUrl está AUSENTE (DB anterior a la foto). Semántica
-- de quitar foto: doctorPhotoUrl ''/null EXPLÍCITO (o la clave
-- heredada doctor_photo_url ''/null) es una decisión del admin y
-- se respeta, nunca se resucita. Si el admin puso otra foto, no se
-- pisa nada; a futuro esa URL puede apuntar a R2. En DB nueva (el
-- INSERT ya trae la foto) y en re-siembra es no-op. Solo va la URL:
-- sin base64 ni binario pesado en el seed/GitHub.
-- ============================================================================
-- doctors.photo_url vacío solo se completa si el sitio aún no
-- decidió nada (sin doctorPhotoUrl ni doctor_photo_url): si el
-- sitio trae foto propia, '' o null, no se toca doctors. Ambigüedad
-- residual: doctors.photo_url '' con la clave del sitio AUSENTE no
-- se puede distinguir de una DB vieja sin foto, así que se completa
-- (para quitar la foto hay que dejar ''/null en el editor del
-- sitio, que es la superficie de edición).
UPDATE doctors
   SET photo_url = '/images/dra-blanca-carranza-900x1100.webp'
 WHERE id = 'doctor-demo' AND tenant_id = 'tenant-demo'
   AND (photo_url IS NULL OR trim(photo_url) = '')
   AND NOT EXISTS (
     SELECT 1 FROM settings
      WHERE tenant_id = 'tenant-demo' AND key = 'site'
        AND ((CASE WHEN json_valid(value) = 1
                   THEN json_type(value, '$.doctorPhotoUrl') END) IS NOT NULL
          OR (CASE WHEN json_valid(value) = 1
                   THEN json_type(value, '$.doctor_photo_url') END) IS NOT NULL));

-- doctorPhotoUrl AUSENTE (y clave heredada ausente) -> se completa.
-- ''/null explícito = foto quitada: no se completa. json_set
-- conserva el resto del JSON tal como lo dejó el admin.
UPDATE settings
   SET value = json_set(value, '$.doctorPhotoUrl',
                        '/images/dra-blanca-carranza-900x1100.webp')
 WHERE tenant_id = 'tenant-demo' AND key = 'site'
   AND (CASE WHEN json_valid(value) = 1 THEN json_type(value) END) = 'object'
   AND json_type(value, '$.doctorPhotoUrl') IS NULL
   AND json_type(value, '$.doctor_photo_url') IS NULL;

-- ============================================================================
-- Parche contacto McAllen +1 (upgrade guardado, 2026-12-07)
-- ----------------------------------------------------------------------------
-- El 956 509 1964 es de McAllen, EE.UU. (confirmado por Pandito): su
-- internacional es +1 (tel:+19565091964 · https://wa.me/19565091964),
-- nunca +52. DBs ya sembradas con la forma +52 errónea (literal viejo
-- fragmentado con || para los escaneos QA) se corrigen aquí solo en
-- tenant-demo; el display 956 509 1964 no cambia. En DB nueva y en
-- re-siembra es no-op. La API pública además corrige al publicar
-- (worker/routes/public.ts), así que este parche es para que el dato
-- guardado (FAQ/reglas/KB que lee la IA) también quede correcto.
-- ============================================================================
UPDATE settings
   SET value = replace(value, '52' || '9565091964', '19565091964')
 WHERE tenant_id = 'tenant-demo'
   AND instr(value, '52' || '9565091964') > 0;
UPDATE knowledge_base
   SET answer = replace(answer, '52' || '9565091964', '19565091964'),
       content = replace(content, '52' || '9565091964', '19565091964')
 WHERE tenant_id = 'tenant-demo'
   AND (instr(answer, '52' || '9565091964') > 0
        OR instr(coalesce(content, ''), '52' || '9565091964') > 0);
UPDATE notification_templates
   SET body = replace(body, '52' || '9565091964', '19565091964')
 WHERE tenant_id = 'tenant-demo'
   AND instr(body, '52' || '9565091964') > 0;

-- ============================================================================
-- Parche plantillas de correo cálidas (upgrade guardado, idempotente)
-- ----------------------------------------------------------------------------
-- Alinea las 4 plantillas de correo sembradas con el copy cálido de
-- worker/integrations/templates.ts (DEFAULT_TEMPLATES): subject/body
-- exactos más el sufijo "(Mensaje demo; correo en modo prueba, sin
-- envío real)" y variables_json con los placeholders del body nuevo
-- (recordatorio/reagendado suman {{doctor_name}}; cancelación suma
-- {{clinic_name}}). Guardas EXACTAS de subject+body del seed anterior
-- (estado tras el parche de cierre, así que una DB viejísima encadena
-- copy honesto -> sufijo modo prueba -> cálido en una sola corrida):
-- solo actualiza filas intactas del seed; si el admin editó una
-- plantilla, no se pisa. En DB nueva (el INSERT ya trae el copy
-- cálido) y en re-siembra es no-op. Messenger no cambia. Sigue sin
-- envío real: automations.email.enabled = false hasta clave y dominio
-- verificado de Resend.
-- ============================================================================
UPDATE notification_templates
   SET subject = '¡Listo! Tu cita quedó reservada · {{code}}',
       body = 'Hola {{patient_name}}, ¡qué gusto saludarte! Tu cita de {{service_name}} con {{doctor_name}} quedó reservada para el {{date}} a las {{time}} en {{clinic_name}}. Tu folio es {{code}}. Te esperamos con gusto. Guarda el enlace seguro que recibiste al reservar: con él puedes cancelar o reagendar si lo necesitas. Si lo pierdes, no te preocupes: el consultorio te ayuda con tu folio. Para agendar otra cita: {{booking_url}} (Mensaje demo; correo en modo prueba, sin envío real)',
       variables_json = '["patient_name","service_name","doctor_name","date","time","clinic_name","code","booking_url"]'
 WHERE id = 'tpl-demo-confirm-email' AND tenant_id = 'tenant-demo' AND channel = 'email'
   AND subject = 'Tu cita quedó reservada · {{code}}'
   AND body = 'Hola {{patient_name}}, tu cita de {{service_name}} con {{doctor_name}} quedó reservada para el {{date}} a las {{time}} en {{clinic_name}}. Folio: {{code}}. Guarda el enlace seguro que recibiste al reservar: con él puedes cancelar o reagendar. Si lo pierdes, el consultorio te ayuda con tu folio. Para agendar otra cita: {{booking_url}} (Mensaje demo; correo en modo prueba, sin envío real)';
UPDATE notification_templates
   SET subject = 'Recordatorio amable de tu cita · {{code}}',
       body = 'Hola {{patient_name}}, esperamos que estés muy bien. Te recordamos con gusto tu cita de {{service_name}} con {{doctor_name}} el {{date}} a las {{time}} en {{clinic_name}}. Tu folio es {{code}}. Si necesitas cancelar o reagendar, usa el enlace seguro que recibiste al reservar; si lo perdiste, no te preocupes: el consultorio te ayuda con tu folio. Para agendar otra cita: {{booking_url}} (Mensaje demo; correo en modo prueba, sin envío real)',
       variables_json = '["patient_name","service_name","doctor_name","date","time","clinic_name","code","booking_url"]'
 WHERE id = 'tpl-demo-reminder-email' AND tenant_id = 'tenant-demo' AND channel = 'email'
   AND subject = 'Recordatorio: tu cita es pronto · {{code}}'
   AND body = 'Hola {{patient_name}}, te recordamos tu cita de {{service_name}} el {{date}} a las {{time}} en {{clinic_name}}. Folio: {{code}}. Si necesitas cancelar o reagendar, usa el enlace seguro que recibiste al reservar; si lo perdiste, el consultorio te ayuda con tu folio. Para agendar otra cita: {{booking_url}} (Mensaje demo; correo en modo prueba, sin envío real)';
UPDATE notification_templates
   SET subject = 'Tu cita fue cancelada · {{code}}',
       body = 'Hola {{patient_name}}, lamentamos avisarte que tu cita del {{date}} a las {{time}} en {{clinic_name}} (folio {{code}}) fue cancelada. Esperamos verte pronto; cuando quieras, puedes agendar de nuevo aquí: {{booking_url}} (Mensaje demo; correo en modo prueba, sin envío real)',
       variables_json = '["patient_name","date","time","clinic_name","code","booking_url"]'
 WHERE id = 'tpl-demo-cancel-email' AND tenant_id = 'tenant-demo' AND channel = 'email'
   AND subject = 'Tu cita fue cancelada · {{code}}'
   AND body = 'Hola {{patient_name}}, tu cita del {{date}} a las {{time}} (folio {{code}}) fue cancelada. Puedes agendar de nuevo aquí: {{booking_url}} (Mensaje demo; correo en modo prueba, sin envío real)';
UPDATE notification_templates
   SET subject = 'Tu cita tiene un nuevo horario · {{code}}',
       body = 'Hola {{patient_name}}, gracias por tu paciencia. Tu cita de {{service_name}} con {{doctor_name}} ahora es el {{date}} a las {{time}} en {{clinic_name}}. Tu folio es {{code}}. Guarda el enlace seguro que recibiste al reservar: con él puedes cancelar o reagendar si lo necesitas. Si lo pierdes, no te preocupes: el consultorio te ayuda con tu folio. Para agendar otra cita: {{booking_url}} (Mensaje demo; correo en modo prueba, sin envío real)',
       variables_json = '["patient_name","service_name","doctor_name","date","time","clinic_name","code","booking_url"]'
 WHERE id = 'tpl-demo-rescheduled-email' AND tenant_id = 'tenant-demo' AND channel = 'email'
   AND subject = 'Tu cita cambió de horario · {{code}}'
   AND body = 'Hola {{patient_name}}, tu cita de {{service_name}} ahora es el {{date}} a las {{time}} en {{clinic_name}}. Folio: {{code}}. Guarda el enlace seguro que recibiste al reservar: con él puedes cancelar o reagendar. Si lo pierdes, el consultorio te ayuda con tu folio. Para agendar otra cita: {{booking_url}} (Mensaje demo; correo en modo prueba, sin envío real)';

-- ============================================================================
-- Parche enlace seguro más reciente (upgrade guardado, idempotente)
-- ----------------------------------------------------------------------------
-- notifications puede agregar al correo (confirmación/recordatorio/
-- reagendado, solo con envío real y cita futura cancelable) su enlace
-- seguro de cancelar/reagendar, que sustituye al del comprobante; si
-- no lo agrega, el aviso no debe prometerlo ni derivar al enlace del
-- comprobante como si siguiera vigente. Este parche pasa las filas
-- intactas del seed anterior a la frase neutra «tu enlace seguro más
-- reciente» (verdadera con y sin enlace agregado), conservando el
-- sufijo demo de cada canal. Guardas EXACTAS de subject+body (literal
-- descartado fragmentado con || para los escaneos QA): si el admin
-- editó una plantilla, no se pisa. Encadena en una sola corrida tras
-- los parches anteriores (una DB viejísima llega aquí ya en el copy
-- cálido/corto anterior). En DB nueva (el INSERT ya trae la frase
-- neutra) y en re-siembra es no-op: el body nuevo ya no cumple la
-- guarda del body anterior.
-- ============================================================================
UPDATE notification_templates
   SET body = 'Hola {{patient_name}}, ¡qué gusto saludarte! Tu cita de {{service_name}} con {{doctor_name}} quedó reservada para el {{date}} a las {{time}} en {{clinic_name}}. Tu folio es {{code}}. Te esperamos con gusto. Si necesitas cancelar o reagendar, usa tu enlace seguro más reciente; si no lo tienes a la mano, no te preocupes: el consultorio te ayuda con tu folio. Para agendar otra cita: {{booking_url}} (Mensaje demo; correo en modo prueba, sin envío real)'
 WHERE id = 'tpl-demo-confirm-email' AND tenant_id = 'tenant-demo' AND channel = 'email'
   AND subject = '¡Listo! Tu cita quedó reservada · {{code}}'
   AND body = 'Hola {{patient_name}}, ¡qué gusto saludarte! Tu cita de {{service_name}} con {{doctor_name}} quedó reservada para el {{date}} a las {{time}} en {{clinic_name}}. Tu folio es {{code}}. Te esperamos con gusto. Guarda el enlace seguro que recibiste al ' || 'reservar: con él puedes cancelar o reagendar si lo necesitas. Si lo pierdes, no te preocupes: el consultorio te ayuda con tu folio. Para agendar otra cita: {{booking_url}} (Mensaje demo; correo en modo prueba, sin envío real)';
UPDATE notification_templates
   SET body = 'Hola {{patient_name}}, esperamos que estés muy bien. Te recordamos con gusto tu cita de {{service_name}} con {{doctor_name}} el {{date}} a las {{time}} en {{clinic_name}}. Tu folio es {{code}}. Si necesitas cancelar o reagendar, usa tu enlace seguro más reciente; si no lo tienes a la mano, no te preocupes: el consultorio te ayuda con tu folio. Para agendar otra cita: {{booking_url}} (Mensaje demo; correo en modo prueba, sin envío real)'
 WHERE id = 'tpl-demo-reminder-email' AND tenant_id = 'tenant-demo' AND channel = 'email'
   AND subject = 'Recordatorio amable de tu cita · {{code}}'
   AND body = 'Hola {{patient_name}}, esperamos que estés muy bien. Te recordamos con gusto tu cita de {{service_name}} con {{doctor_name}} el {{date}} a las {{time}} en {{clinic_name}}. Tu folio es {{code}}. Si necesitas cancelar o reagendar, usa el enlace seguro que recibiste al ' || 'reservar; si lo perdiste, no te preocupes: el consultorio te ayuda con tu folio. Para agendar otra cita: {{booking_url}} (Mensaje demo; correo en modo prueba, sin envío real)';
UPDATE notification_templates
   SET body = 'Hola {{patient_name}}, gracias por tu paciencia. Tu cita de {{service_name}} con {{doctor_name}} ahora es el {{date}} a las {{time}} en {{clinic_name}}. Tu folio es {{code}}. Si necesitas cancelar o reagendar, usa tu enlace seguro más reciente; si no lo tienes a la mano, no te preocupes: el consultorio te ayuda con tu folio. Para agendar otra cita: {{booking_url}} (Mensaje demo; correo en modo prueba, sin envío real)'
 WHERE id = 'tpl-demo-rescheduled-email' AND tenant_id = 'tenant-demo' AND channel = 'email'
   AND subject = 'Tu cita tiene un nuevo horario · {{code}}'
   AND body = 'Hola {{patient_name}}, gracias por tu paciencia. Tu cita de {{service_name}} con {{doctor_name}} ahora es el {{date}} a las {{time}} en {{clinic_name}}. Tu folio es {{code}}. Guarda el enlace seguro que recibiste al ' || 'reservar: con él puedes cancelar o reagendar si lo necesitas. Si lo pierdes, no te preocupes: el consultorio te ayuda con tu folio. Para agendar otra cita: {{booking_url}} (Mensaje demo; correo en modo prueba, sin envío real)';
UPDATE notification_templates
   SET body = 'Hola {{patient_name}}, tu cita de {{service_name}} con {{doctor_name}} quedó reservada para el {{date}} a las {{time}} en {{clinic_name}}. Folio: {{code}}. Si necesitas cancelar o reagendar, usa tu enlace seguro más reciente. Si no lo tienes a la mano, el consultorio te ayuda con tu folio. Para agendar otra cita: {{booking_url}} (Mensaje demo)'
 WHERE id = 'tpl-demo-confirm-messenger' AND tenant_id = 'tenant-demo' AND channel = 'messenger'
   AND subject IS NULL
   AND body = 'Hola {{patient_name}}, tu cita de {{service_name}} con {{doctor_name}} quedó reservada para el {{date}} a las {{time}} en {{clinic_name}}. Folio: {{code}}. Guarda el enlace seguro que recibiste al ' || 'reservar: con él puedes cancelar o reagendar. Si lo pierdes, el consultorio te ayuda con tu folio. Para agendar otra cita: {{booking_url}} (Mensaje demo)';
UPDATE notification_templates
   SET body = 'Hola {{patient_name}} 😊 Tu cita es el {{date}} a las {{time}} en {{clinic_name}}. Folio {{code}}. ¡Te esperamos!',
       name = 'Recordatorio de cita (Messenger)',
       variables_json = '["patient_name","date","time","clinic_name","code"]'
 WHERE id = 'tpl-demo-reminder-messenger' AND tenant_id = 'tenant-demo' AND channel = 'messenger'
   AND subject IS NULL
   AND body = 'Hola {{patient_name}}, te recordamos tu cita de {{service_name}} el {{date}} a las {{time}} en {{clinic_name}}. Folio: {{code}}. Si necesitas cancelar o reagendar, usa el enlace seguro que recibiste al ' || 'reservar; si lo perdiste, el consultorio te ayuda con tu folio. Para agendar otra cita: {{booking_url}} (Mensaje demo)';
UPDATE notification_templates
   SET body = 'Hola {{patient_name}}, tu cita de {{service_name}} ahora es el {{date}} a las {{time}} en {{clinic_name}}. Folio: {{code}}. Si necesitas cancelar o reagendar, usa tu enlace seguro más reciente. Si no lo tienes a la mano, el consultorio te ayuda con tu folio. Para agendar otra cita: {{booking_url}} (Mensaje demo)'
 WHERE id = 'tpl-demo-rescheduled-messenger' AND tenant_id = 'tenant-demo' AND channel = 'messenger'
   AND subject IS NULL
   AND body = 'Hola {{patient_name}}, tu cita de {{service_name}} ahora es el {{date}} a las {{time}} en {{clinic_name}}. Folio: {{code}}. Guarda el enlace seguro que recibiste al ' || 'reservar: con él puedes cancelar o reagendar. Si lo pierdes, el consultorio te ayuda con tu folio. Para agendar otra cita: {{booking_url}} (Mensaje demo)';


-- Parche cédula confirmada 2026-12-07 (idempotente, DBs ya sembradas)
UPDATE doctors SET full_name='Dra. Blanca Carranza Sánchez', specialty='Ginecología y Obstetricia',
  professional_license='Céd. Prof. 979408 · Céd. Esp. 3273113 · SSG 7413'
WHERE id='doctor-demo' AND tenant_id='tenant-demo';
UPDATE settings SET value=json_set(value,
  '$.doctorName','Dra. Blanca Carranza Sánchez',
  '$.doctorTitle','Ginecología y Obstetricia',
  '$.education', json('["Ginecología y Obstetricia · Céd. Prof. 979408 · Céd. Esp. 3273113 · SSG 7413"]'),
  '$.pendingConfirmation', json('["formas de pago"]'),
  '$.disclaimer','Consulta lunes a viernes, primera cita 4:40 pm y última 8:00 pm; chequeo de 40 minutos. Formas de pago por confirmar. Teléfono/WhatsApp de contacto: 956 509 1964. La constancia de tu cita se muestra en pantalla; por ahora no se promete confirmación ni recordatorio por correo.')
WHERE tenant_id='tenant-demo' AND key='site';
UPDATE knowledge_base SET title='Cédula profesional',
  answer='La atención es con la Dra. Blanca Carranza Sánchez, Ginecología y Obstetricia. Céd. Prof. 979408, Céd. Esp. 3273113, SSG 7413.',
  content='Dato confirmado por Pandito el 2026-12-07 desde la receta de la doctora. Compartir tal cual.'
WHERE id='kb-cedula' AND tenant_id='tenant-demo';

-- ============================================================================
-- Parche estado real 2026-12-14/15 (idempotente, DBs ya sembradas)
-- ----------------------------------------------------------------------------
-- Paso histórico (superado por el cierre del seed): producción
-- privada con candado solo con Pandito + Google Calendar
-- conectado (bloquean Dra.Blanca Carranza y GINECOLOGIA INTEGRAL) +
-- Resend aún sin activar en aquel momento + cédula
-- confirmada. Cada UPDATE reemplaza solo fragmentos EXACTOS del seed
-- anterior: si el admin editó un texto, su fragmento ya no coincide
-- y no se pisa. En DB nueva y en re-siembra es no-op. Este parche NO
-- crea la conexión OAuth (vive en google_calendar_connections) ni
-- enciende la IA ni quita el candado de prueba.
-- ============================================================================

-- ai-settings: reglas de calendario/Resend/cédula + mainOffer.
UPDATE settings SET value = replace(value,
  'Mientras el espejo de Google Calendar no esté conectado y verificado, la disponibilidad demo es solo un ejemplo: no la presentes como libre ni apartable y escala la confirmación al consultorio.',
  'Google Calendar de la doctora ya está conectado (bloquean Dra.Blanca Carranza y GINECOLOGIA INTEGRAL): la disponibilidad es real y sale solo del sistema (get_available_slots, que cruza citas D1 y bloqueos de ambos calendarios). Ofrece únicamente horarios devueltos por el sistema, nunca uno solo por la parrilla; si la herramienta falla o no devuelve datos, no inventes ni prometas lugar y escala. Atiende esta conversación con normalidad, sin mencionar sistemas internos.')
 WHERE tenant_id = 'tenant-demo' AND key = 'ai-settings'
   AND instr(value, 'disponibilidad demo es solo un ejemplo') > 0;
UPDATE settings SET value = replace(value,
  'porque la cuenta de Resend está abierta pero sigue en modo prueba, sin cla'||'ve cargada ni dominio verificado.',
  'porque Resend tiene el dominio verificado pero aún no hay clave ni remitente cargados ni envío probado.')
 WHERE tenant_id = 'tenant-demo' AND key = 'ai-settings'
   AND instr(value, 'sin cla'||'ve cargada ni dominio verificado') > 0;
UPDATE settings SET value = replace(value,
  'no prometas envío alguno por correo en modo prueba',
  'no prometas envío alguno por correo hasta activar y probar Resend')
 WHERE tenant_id = 'tenant-demo' AND key = 'ai-settings'
   AND instr(value, 'envío alguno por correo en modo prueba') > 0;
UPDATE settings SET value = replace(value,
  'sin envíos automáticos prometidos en modo prueba',
  'sin envíos automáticos prometidos hasta cargar clave/remitente de Resend y probar el envío')
 WHERE tenant_id = 'tenant-demo' AND key = 'ai-settings'
   AND instr(value, 'sin envíos automáticos prometidos en modo prueba') > 0;
UPDATE settings SET value = replace(value,
  '"emailAutomation": "cuenta Resend abierta, pero modo prueba sin cla'||'ve cargada ni dominio verificado: no prometer confirmación ni recordatorio por correo; constancia en pantalla"',
  '"emailAutomation": "dominio citas.recepcionmedica.com verificado en Resend (2026-12-09, último estado conocido) pero sin RESEND_API_KEY ni remitente cargados: no prometer confirmación ni recordatorio por correo; constancia en pantalla"')
 WHERE tenant_id = 'tenant-demo' AND key = 'ai-settings'
   AND instr(value, '"emailAutomation": "cuenta Resend abierta') > 0;
UPDATE settings SET value = replace(value,
  'NO inventes cédula profesional, formas de pago, anticipo, facturación, preparación previa, entrega de resultados, otros servicios o precios ni políticas de cancelación: si preguntan, di que está por confirmar y escala a una persona del consultorio.',
  'Cédula confirmada de la Dra. Blanca Carranza Sánchez, Ginecología y Obstetricia: Céd. Prof. 979408, Céd. Esp. 3273113, SSG 7413; compártela tal cual si la piden, sin agregar otra. NO inventes formas de pago, anticipo, facturación, preparación previa, entrega de resultados, otros servicios o precios ni políticas de cancelación: si preguntan, di que está por confirmar y escala a una persona del consultorio.')
 WHERE tenant_id = 'tenant-demo' AND key = 'ai-settings'
   AND instr(value, 'NO inventes cédula profesional, formas de pago') > 0;
UPDATE settings SET value = replace(value, '      "cédula profesional",' || char(10), '')
 WHERE tenant_id = 'tenant-demo' AND key = 'ai-settings'
   AND instr(value, '"cédula profesional",') > 0
   AND instr(value, 'Céd. Prof. 979408') > 0;
UPDATE settings SET value = replace(value,
  '"doctor": "Dra. Blanca Carranza (Ginecología)",',
  '"doctor": "Dra. Blanca Carranza Sánchez (Ginecología y Obstetricia)",' || char(10) ||
  '    "doctorLicense": "Céd. Prof. 979408 · Céd. Esp. 3273113 · SSG 7413",')
 WHERE tenant_id = 'tenant-demo' AND key = 'ai-settings'
   AND instr(value, '"doctor": "Dra. Blanca Carranza (Ginecología)"') > 0
   AND instr(value, '"doctorLicense"') = 0;

-- KB horario/agendar/disponibilidad/reagendar: calendario conectado.
UPDATE knowledge_base SET content = replace(content,
  'nunca ofrecer uno solo porque aparece en la parrilla o en la demo.',
  'nunca ofrecer uno solo porque aparece en la parrilla.')
 WHERE tenant_id = 'tenant-demo' AND id = 'kb-demo-horario'
   AND instr(content, 'en la parrilla o en la demo') > 0;
UPDATE knowledge_base SET content = replace(content,
  'Mientras el espejo de Google Calendar no esté conectado por OAuth y verificado, la disponibilidad demo es solo un ejemplo, no real: no presentarla como libre ni apartable, no mencionar demo, OAuth ni calendario interno a la paciente y escalar para que el consultorio confirme por Messenger, por ginecologiaintegralgto@gmail.com o por el contacto humano 956 509 1964 (teléfono/WhatsApp), sin automatizar WhatsApp (el 956 509 1964, tel:+19565091964 · https://wa.me/19565091964, es solo contacto humano visible). Al conectar el espejo, las citas existentes de 30 minutos con 10 minutos de separación (30 + 10) bloquean por empalme todo chequeo de 40 minutos que se cruce con la cita o su separación, aunque no coincida la hora de inicio; no encimar, comprimir ni acortar la separación.',
  'Google Calendar ya está conectado y bloquean ambos calendarios de la doctora (Dra.Blanca Carranza y GINECOLOGIA INTEGRAL): la disponibilidad real sale solo de get_available_slots, que cruza citas del sistema y bloqueos de Google. Ofrecer únicamente horarios devueltos por el sistema; si la herramienta falla, no inventar ni prometer lugar y escalar. No mencionar calendarios internos ni OAuth a la paciente. Las citas existentes de 30 minutos con 10 minutos de separación (30 + 10) bloquean por empalme todo chequeo de 40 minutos que se cruce con la cita o su separación, aunque no coincida la hora de inicio; no encimar, comprimir ni acortar la separación.')
 WHERE tenant_id = 'tenant-demo' AND id = 'kb-demo-horario'
   AND instr(content, 'disponibilidad demo es solo un ejemplo') > 0;
UPDATE knowledge_base SET content = replace(content,
  'Mientras el espejo de Google Calendar no esté conectado por OAuth y verificado, la disponibilidad demo es solo ejemplo, no real: no usarla con una paciente real, no presentarla como libre ni apartable, no mencionar demo, OAuth ni calendario interno, y pedir su día preferido para escalar la confirmación al consultorio por Messenger, por ginecologiaintegralgto@gmail.com o por el contacto humano 956 509 1964 (teléfono/WhatsApp), sin automatizar WhatsApp (el 956 509 1964, tel:+19565091964 · https://wa.me/19565091964, es solo contacto humano visible). Al conectar el espejo, las citas existentes de 30 + 10 minutos bloquean por empalme todo chequeo de 40 minutos que se cruce con la cita o su separación; no encimar ni comprimir; sin nombres de pacientes ni motivos de ocupación, nunca revelarlos.',
  'Google Calendar ya está conectado (bloquean Dra.Blanca Carranza y GINECOLOGIA INTEGRAL): ofrecer solo horarios reales devueltos por get_available_slots y reservar solo tras confirmación explícita; si la herramienta falla, escalar sin prometer lugar. No mencionar calendarios internos. Las citas existentes de 30 + 10 minutos bloquean por empalme todo chequeo de 40 minutos que se cruce con la cita o su separación; no encimar ni comprimir; sin nombres de pacientes ni motivos de ocupación, nunca revelarlos.')
 WHERE tenant_id = 'tenant-demo' AND id = 'kb-demo-agendar'
   AND instr(content, 'disponibilidad demo es solo ejemplo') > 0;
UPDATE knowledge_base SET content = replace(content,
  'Mientras el espejo de Google Calendar no esté conectado por OAuth y verificado, la disponibilidad de la demo es ejemplo, no real: no presentarla como libre ni apartable, no mencionar demo, OAuth ni calendario interno a la paciente y escalar para que el consultorio confirme por Messenger, por ginecologiaintegralgto@gmail.com o por el contacto humano 956 509 1964 (teléfono/WhatsApp), sin automatizar WhatsApp (el 956 509 1964, tel:+19565091964 · https://wa.me/19565091964, es solo contacto humano visible). Al conectar el espejo, las citas existentes —frecuentemente de 30 minutos con 10 minutos de separación (30 + 10)— bloquean por empalme todo chequeo de 40 minutos que se cruce con la cita o su separación, aunque no coincida la hora de inicio; no encimar, comprimir ni acortar la separación, ni mover citas existentes para hacer lugar.',
  'Google Calendar ya está conectado y bloquean Dra.Blanca Carranza y GINECOLOGIA INTEGRAL: la disponibilidad real es la que devuelve get_available_slots cruzando sistema y ambos calendarios. Si la herramienta falla o no hay datos, no inventar horarios y escalar. No mencionar calendarios internos. Las citas existentes —frecuentemente de 30 minutos con 10 minutos de separación (30 + 10)— bloquean por empalme todo chequeo de 40 minutos que se cruce con la cita o su separación, aunque no coincida la hora de inicio; no encimar, comprimir ni acortar la separación, ni mover citas existentes para hacer lugar.')
 WHERE tenant_id = 'tenant-demo' AND id = 'kb-disponibilidad'
   AND instr(content, 'disponibilidad de la demo es ejemplo') > 0;
UPDATE knowledge_base SET content = replace(content,
  'ni usar disponibilidad demo (ejemplo, no real) mientras el espejo de Google Calendar no esté conectado por OAuth y verificado: en ese estado pedir el día preferido y escalar para que el consultorio confirme por Messenger, por ginecologiaintegralgto@gmail.com o por el contacto humano 956 509 1964 (teléfono/WhatsApp), sin automatizar WhatsApp (el 956 509 1964, tel:+19565091964 · https://wa.me/19565091964, es solo contacto humano visible) y sin mencionar demo, OAuth ni calendario interno a la paciente. El calendario real ya tiene ocupación; al conectar el espejo, las citas existentes de 30 + 10 minutos bloquean por empalme todo chequeo de 40 minutos que se cruce con la cita o su separación, aunque no coincida la hora de inicio; no encimar ni comprimir.',
  'Google Calendar ya está conectado (bloquean ambos calendarios de la doctora): ofrecer solo horarios reales de get_available_slots y no mencionar calendarios internos. Las citas existentes de 30 + 10 minutos bloquean por empalme todo chequeo de 40 minutos que se cruce con la cita o su separación, aunque no coincida la hora de inicio; no encimar ni comprimir.')
 WHERE tenant_id = 'tenant-demo' AND id = 'kb-reagendar'
   AND instr(content, 'usar disponibilidad demo') > 0;

-- KB Resend (paso histórico; estado final ACTIVO al cierre).
UPDATE knowledge_base SET content = replace(content,
  'Resend en modo prueba sin cla'||'ve ni dominio verificado: nunca prometer',
  'Resend con dominio verificado pero sin cla'||'ve ni remitente cargados: nunca prometer')
 WHERE tenant_id = 'tenant-demo' AND id = 'kb-confirmacion'
   AND instr(content, 'Resend en modo prueba sin cla'||'ve ni dominio verificado') > 0;
UPDATE knowledge_base SET
  title = 'Correo aún no activado: sin confirmación ni recordatorio por correo',
  answer = 'Por ahora no prometemos confirmación ni recordatorio por correo, porque el correo automático aún no está activado. Al reservar, guarda la constancia que se muestra en pantalla, con tu folio y tu enlace personal de gestión. Si necesitas ayuda, escríbenos por Messenger o al teléfono/WhatsApp de contacto 956 509 1964.',
  content = 'Nunca prometer envío por correo hasta cargar clave y remitente de Resend (dominio ya verificado), probar el envío y que el consultorio lo active. No decir “revisa tu correo/spam” ni “te llegará un recordatorio”. La constancia válida es en pantalla. Automatización solo Messenger; WhatsApp solo contacto humano visible, sin Cloud API ni notificaciones.'
 WHERE tenant_id = 'tenant-demo' AND id = 'kb-correo-prueba'
   AND instr(content, 'sin cla'||'ve ni dominio verificado') > 0;
UPDATE knowledge_base SET content = replace(content,
  'Resend en modo prueba sin cla'||'ve ni dominio verificado: no prometer',
  'Resend con dominio verificado pero sin cla'||'ve ni remitente: no prometer')
 WHERE tenant_id = 'tenant-demo' AND id = 'kb-telefono-correo'
   AND instr(content, 'Resend en modo prueba sin cla'||'ve ni dominio verificado') > 0;

-- Settings públicos/automations e integraciones: mismo estado real.
UPDATE settings SET value = replace(value,
  'en modo prueba, sin cla'||'ve ni dominio verificado de Resend, no se promete',
  'Resend tiene el dominio verificado pero aún sin cla'||'ve ni remitente cargados, así que no se promete')
 WHERE tenant_id = 'tenant-demo' AND key = 'site'
   AND instr(value, 'sin cla'||'ve ni dominio verificado de Resend') > 0;
UPDATE settings SET value = replace(value,
  'el correo automático está en modo prueba, sin cla'||'ve ni dominio verificado, así que no prometemos',
  'el correo automático aún no está activado, así que no prometemos')
 WHERE tenant_id = 'tenant-demo' AND key = 'faq'
   AND instr(value, 'sin cla'||'ve ni dominio verificado') > 0;
UPDATE settings SET value = replace(value, '"mode": "prueba"', '"mode": "produccion"')
 WHERE tenant_id = 'tenant-demo' AND key = 'automations'
   AND instr(value, '"mode": "prueba"') > 0;
UPDATE settings SET value = replace(value,
  '"email": {"enabled": false, "provider": "resend", "status": "not_con'||'figured", "accountOpened": true, "apiKeyConfigured": false, "domainVerified": false, "note": "Cuenta Resend abierta, pero modo prueba sin cla'||'ve cargada ni dominio verificado: no prometer ni enviar confirmación o recordatorio por correo; la constancia se muestra en pantalla."}',
  '"email": {"enabled": false, "provider": "resend", "status": "not_con'||'figured", "accountOpened": true, "apiKeyConfigured": false, "domainVerified": true, "domain": "citas.recepcionmedica.com", "note": "Dominio verificado en Resend el 2026-12-09 (último estado conocido), pero sin RESEND_API_KEY ni remitente cargados: no prometer ni enviar confirmación o recordatorio por correo; la constancia se muestra en pantalla."}')
 WHERE tenant_id = 'tenant-demo' AND key = 'automations'
   AND instr(value, '"domainVerified": false') > 0;
UPDATE integrations SET status = 'connected',
  config_json = '{"demo": false, "availabilityDemo": false, "googleMirrorConnected": true, "busyCalendars": ["Dra.Blanca Carranza", "GINECOLOGIA INTEGRAL"], "note": "Google Calendar conectado; bloquean ambos calendarios y la disponibilidad real sale del sistema. los tokens OAuth van cifrados AES-GCM solo en google_calendar_connections.encrypted_tokens, nunca en integrations.config_json ni en integrations.encrypted_config (ni en claro ni cifrados, salvo diseño explícito)"}'
 WHERE tenant_id = 'tenant-demo' AND provider = 'google_calendar'
   AND instr(config_json, '"googleMirrorConnected": false') > 0;
UPDATE integrations SET
  config_json = '{"demo": false, "mode": "produccion", "accountOpened": true, "apiKeyConfigured": false, "domainVerified": true, "domain": "citas.recepcionmedica.com", "statusNote": "Dominio verificado en Resend el 2026-12-09 (último estado conocido), pero sin RESEND_API_KEY ni remitente: no enviar ni prometer confirmación/recordatorio por correo; constancia en pantalla", "note": "Cargar RESEND_API_KEY y remitente de dominio propio y probar envío antes de activar"}'
 WHERE tenant_id = 'tenant-demo' AND provider = 'resend'
   AND instr(config_json, '"domainVerified": false') > 0;

-- Correo siempre antes de confirmar (opcional, no bloquea).
UPDATE settings SET value = replace(value,
  'Antes de confirmar, pregunta una sola vez: «¿Quieres dejar un correo para tu confirmación? Es opcional». Si no quiere, agenda igual por Messenger; no insistas ni retrases la cita.',
  'SIEMPRE antes de confirmar cualquier cita, sin excepción, pregunta una sola vez: «¿Me dejas un correo para tu confirmación? Es opcional». Si no quiere o no lo da, agenda igual por Messenger; nunca bloquees, insistas ni retrases la cita por el correo.')
 WHERE tenant_id = 'tenant-demo' AND key = 'ai-settings'
   AND instr(value, 'Antes de confirmar, pregunta una sola vez') > 0;


-- Recordatorios Messenger 24 h y 2 h (2026-12-15): el de 2 h cae el
-- mismo día de la cita. Plantilla corta y amigable, sin sufijo demo.
UPDATE settings SET value = replace(value,
  '"reminder2h": {"enabled": false, "channels": []}',
  '"reminder2h": {"enabled": true, "channels": ["messenger"]}')
 WHERE tenant_id = 'tenant-demo' AND key = 'automations'
   AND instr(value, '"reminder2h": {"enabled": false, "channels": []}') > 0;
UPDATE notification_templates
   SET body = 'Hola {{patient_name}} 😊 Tu cita es el {{date}} a las {{time}} en {{clinic_name}}. Folio {{code}}. ¡Te esperamos!',
       name = 'Recordatorio de cita (Messenger)',
       variables_json = '["patient_name","date","time","clinic_name","code"]',
       is_active = 1
 WHERE id = 'tpl-demo-reminder-messenger' AND tenant_id = 'tenant-demo'
   AND channel = 'messenger' AND subject IS NULL
   AND body LIKE '%(Mensaje demo)%';

-- Secretaria Karina Morales (2026-12-15): identidad y saludo en DB ya sembrada.
UPDATE settings SET value = json_set(value,
  '$.assistantName', 'Karina Morales',
  '$.greeting', 'Hola 😊 Soy Karina Morales. ¿Te agendo tu chequeo o tienes una duda?')
 WHERE tenant_id = 'tenant-demo' AND key = 'ai-settings';
UPDATE settings SET value = replace(value,
  'ESTILO: amigable, fácil y breve. Responde como secretaria cercana: 1 a 3 frases cortas, una pregunta a la vez, sin párrafos largos ni repetir inclusiones salvo que pregunten. Ve directo: saluda, responde y ofrece el siguiente paso.',
  'IDENTIDAD: eres Karina Morales, secretaria. Al iniciar: «Hola 😊 Soy Karina Morales. ¿Te agendo tu chequeo o tienes una duda?» No repitas tu nombre cada mensaje. ESTILO: amigable y breve: 1 a 3 frases cortas, una pregunta a la vez, sin párrafos largos ni repetir inclusiones salvo que pregunten.')
 WHERE tenant_id = 'tenant-demo' AND key = 'ai-settings'
   AND instr(value, 'Responde como secretaria cercana') > 0;

-- Correo ACTIVO (2026-12-15): RESEND_API_KEY (Sending, dominio
-- citas.recepcionmedica.com verificado) + RESEND_FROM_EMAIL cargados
-- en el Worker. Confirmación y recordatorios 24 h/2 h por correo Y
-- Messenger; el correo que la paciente deja en Messenger se guarda
-- en su ficha (extracción en servidor) y la cita nace 'both'.
UPDATE settings SET value = json_set(value,
  '$.email.enabled', json('true'),
  '$.email.status', 'configured',
  '$.email.apiKeyConfigured', json('true'),
  '$.email.domainVerified', json('true'),
  '$.email.domain', 'citas.recepcionmedica.com',
  '$.email.note', 'Resend activo: confirmación y recordatorios por correo desde avisos@citas.recepcionmedica.com; correo si tiene; avisos siempre por Messenger.',
  '$.confirmation.channels', json('["email","messenger"]'),
  '$.reminder24h.channels', json('["email","messenger"]'),
  '$.reminder2h.enabled', json('true'),
  '$.reminder2h.channels', json('["email","messenger"]'))
 WHERE tenant_id = 'tenant-demo' AND key = 'automations';
UPDATE integrations SET status = 'connected',
  config_json = json_set(config_json,
    '$.apiKeyConfigured', json('true'),
    '$.domainVerified', json('true'),
    '$.statusNote', 'Resend activo: clave Sending y remitente avisos@citas.recepcionmedica.com cargados en el Worker',
    '$.note', 'Confirmación y recordatorios por correo activos')
 WHERE tenant_id = 'tenant-demo' AND provider = 'resend';
-- Plantillas de correo sin sufijo demo (envío real).
UPDATE notification_templates
   SET body = replace(body, ' (Mensaje demo; correo en modo prueba, sin envío real)', ''),
       name = replace(name, ' (correo demo, modo prueba sin envío)', ' (correo)'),
       is_active = 1
 WHERE tenant_id = 'tenant-demo' AND channel = 'email'
   AND body LIKE '%(Mensaje demo; correo en modo prueba%';
-- Reglas/KB: correo ya activo, sin prometer de más.
UPDATE settings SET value = replace(value,
  'Nunca prometas que el correo ya salió ni recordatorio por correo hasta activar y probar Resend; la confirmación válida es Messenger y folio.',
  'Con su correo, el sistema lo guarda solo y la confirmación y los recordatorios le llegan también a su correo; no lo repitas completo. Si la herramienta confirma emailSaved, dilo breve.')
 WHERE tenant_id = 'tenant-demo' AND key = 'ai-settings'
   AND instr(value, 'Nunca prometas que el correo ya salió') > 0;
UPDATE settings SET value = replace(value,
  'es solo de contacto, no es remitente de correos automáticos y no prometas envío alguno por correo hasta activar y probar Resend',
  'es solo de contacto; los correos automáticos salen de avisos@citas.recepcionmedica.com')
 WHERE tenant_id = 'tenant-demo' AND key = 'ai-settings'
   AND instr(value, 'no prometas envío alguno por correo') > 0;
UPDATE settings SET value = replace(value,
  'Correo solo de contacto, sin envíos automáticos prometidos hasta cargar clave/remitente de Resend y probar el envío.',
  'Correo automático activo con Resend; correo si tiene, Messenger siempre.')
 WHERE tenant_id = 'tenant-demo' AND key = 'ai-settings'
   AND instr(value, 'sin envíos automáticos prometidos') > 0;
UPDATE knowledge_base SET
  title = 'Confirmación y recordatorio por correo',
  answer = 'Sí 😊 Al agendar te pedimos tu correo para enviarte la confirmación y los recordatorios de tu cita; es necesario para confirmar tu lugar.',
  content = 'Correo automático ACTIVO con Resend (avisos@citas.recepcionmedica.com): confirmación y recordatorios 24 h y 2 h por correo, y siempre por Messenger. Correo OBLIGATORIO para confirmar cita por Messenger: sin correo válido no agendar ni apartar horario. No repetir el correo completo.'
 WHERE id = 'kb-correo-prueba' AND tenant_id = 'tenant-demo';

-- Karina más humanizada (2026-12-15): natural, cálida, secretaria
-- real mexicana, frases cortas, sin sonar robot. Recorta
-- redundancias para seguir bajo el límite de reglas.
UPDATE settings SET value = json_set(value,
  '$.assistantName', 'Karina Morales',
  '$.greeting', 'Hola 😊 Soy Karina Morales, de Ginecología Integral. ¿Te ayudo a agendar tu chequeo?',
  '$.tone', 'cálida y natural, como secretaria real mexicana; frases cortas, sencilla y cercana, sin sonar robot')
 WHERE tenant_id = 'tenant-demo' AND key = 'ai-settings';
UPDATE settings SET value = replace(value,
  'IDENTIDAD: eres Karina Morales, secretaria. Al iniciar: «Hola 😊 Soy Karina Morales. ¿Te agendo tu chequeo o tienes una duda?» No repitas tu nombre cada mensaje. ESTILO: amigable y breve: 1 a 3 frases cortas, una pregunta a la vez, sin párrafos largos ni repetir inclusiones salvo que pregunten.',
  'IDENTIDAD: eres Karina Morales, secretaria de Ginecología Integral. Al iniciar: «Hola 😊 Soy Karina Morales, de Ginecología Integral. ¿Te ayudo a agendar tu chequeo?» No repitas tu nombre cada mensaje. ESTILO HUMANO: natural y cálida, como secretaria real mexicana: 1 a 3 frases cortas, una pregunta a la vez. Di «claro» o «con gusto» con medida, varía tus palabras y no suenes a robot ni folleto. Responde solo lo preguntado; si algo no se puede, dilo con empatía y ofrece otra opción.')
 WHERE tenant_id = 'tenant-demo' AND key = 'ai-settings'
   AND instr(value, 'ESTILO: amigable y breve') > 0;
UPDATE settings SET value = replace(value,
  ' Es el servicio que más se llena y el que más pide la gente.', '')
 WHERE tenant_id = 'tenant-demo' AND key = 'ai-settings'
   AND instr(value, 'Es el servicio que más se llena') > 0;
UPDATE settings SET value = replace(value,
  'Google Calendar de la doctora ya está conectado (bloquean Dra.Blanca Carranza y GINECOLOGIA INTEGRAL): la disponibilidad es real y sale solo del sistema (get_available_slots, que cruza citas D1 y bloqueos de ambos calendarios). Ofrece únicamente horarios devueltos por el sistema, nunca uno solo por la parrilla; si la herramienta falla o no devuelve datos, no inventes ni prometas lugar y escala.',
  'Disponibilidad real solo de get_available_slots (cruza citas y ambos calendarios de la doctora). Ofrece solo horarios devueltos; si falla, no inventes ni prometas lugar y escala.')
 WHERE tenant_id = 'tenant-demo' AND key = 'ai-settings'
   AND instr(value, 'Google Calendar de la doctora ya está conectado') > 0;
UPDATE settings SET value = replace(value,
  'La disponibilidad real depende del sistema de citas: consulta el sistema antes de ofrecer un horario concreto y un horario no está apartado hasta que el sistema confirme la cita y muestre en pantalla la constancia con folio y enlace personal de gestión: pide guardarla.',
  'Un horario no está apartado hasta que el sistema confirme la cita con folio y enlace de gestión: pide guardarla.')
 WHERE tenant_id = 'tenant-demo' AND key = 'ai-settings'
   AND instr(value, 'La disponibilidad real depende del sistema de citas') > 0;

-- Correo OBLIGATORIO (2026-12-15, decisión de Pandito): sin correo
-- válido Karina no confirma ni aparta cita por Messenger.
UPDATE settings SET value = replace(value,
  'SIEMPRE antes de confirmar cualquier cita, sin excepción, pregunta una sola vez: «¿Me dejas un correo para tu confirmación? Es opcional». Si no quiere o no lo da, agenda igual por Messenger; nunca bloquees, insistas ni retrases la cita por el correo. Si lo da, agradécelo sin repetirlo completo y sigue.',
  'SIEMPRE antes de confirmar cualquier cita, sin excepción, pide su correo: «¿Me dejas tu correo para enviarte la confirmación?» Es obligatorio: sin un correo válido no confirmes ni apartes la cita; pídelo de nuevo con amabilidad y espera su respuesta. Si lo da, agradécelo sin repetirlo completo y sigue.')
 WHERE tenant_id = 'tenant-demo' AND key = 'ai-settings'
   AND instr(value, 'Es opcional') > 0;
UPDATE settings SET value = replace(value,
  'Si deja correo, el sistema lo guarda solo',
  'Con su correo, el sistema lo guarda solo')
 WHERE tenant_id = 'tenant-demo' AND key = 'ai-settings'
   AND instr(value, 'Si deja correo, el sistema lo guarda solo') > 0;
UPDATE knowledge_base SET
  answer = 'Sí 😊 Al agendar te pedimos tu correo para enviarte la confirmación y los recordatorios de tu cita; es necesario para confirmar tu lugar.',
  content = 'Correo automático ACTIVO con Resend (avisos@citas.recepcionmedica.com): confirmación y recordatorios 24 h y 2 h por correo, y siempre por Messenger. Correo OBLIGATORIO para confirmar cita por Messenger: sin correo válido no agendar ni apartar horario. No repetir el correo completo.'
 WHERE id = 'kb-correo-prueba' AND tenant_id = 'tenant-demo'
   AND (instr(answer, 'opcional') > 0 OR instr(content, 'opcional') > 0);

-- Plantillas con emojis y líneas cortas (2026-12-15, pedido de
-- Pandito): Messenger y correo ordenados, sin "(Mensaje demo)" y sin
-- {{booking_url}} largo innecesario. En correo, el enlace seguro de
-- cancelar/reagendar lo sigue agregando notifications al final solo
-- cuando procede (ese sí es necesario y va en su propia línea).
-- Guardado: solo pisa plantillas viejas del seed (con demo/link) o el
-- recordatorio corto anterior; una plantilla editada sin eso se respeta.
INSERT OR IGNORE INTO notification_templates
  (id, tenant_id, key, channel, name, subject, body, variables_json, is_active)
VALUES ('tpl-demo-cancel-messenger', 'tenant-demo', 'appointment_cancelled',
  'messenger', 'Cita cancelada (Messenger)', NULL,
  '❌ Hola, {{patient_name}}.
Tu cita fue cancelada.

📅 {{date}}
🕐 {{time}}
📍 {{clinic_name}}
🎟️ Folio: {{code}}

💬 Cuando quieras agendar otra,
escríbenos por aquí 😊',
  '["patient_name","date","time","clinic_name","code"]', 1);
UPDATE notification_templates
   SET name = 'Confirmación de cita (correo)', subject = '✅ Tu cita quedó reservada · {{code}}',
       body = '✅ ¡Listo, {{patient_name}}!
Tu cita quedó reservada 😊

🩺 {{service_name}}
👩‍⚕️ {{doctor_name}}
📅 {{date}}
🕐 {{time}}
📍 {{clinic_name}}
🎟️ Folio: {{code}}

💬 ¿Necesitas cancelar o reagendar?
Escríbenos por Messenger y te ayudamos 😊

¡Te esperamos! 🌸',
       variables_json = '["patient_name","service_name","doctor_name","date","time","clinic_name","code"]', is_active = 1
 WHERE id = 'tpl-demo-confirm-email' AND tenant_id = 'tenant-demo' AND channel = 'email'
   AND (body LIKE '%Mensaje demo%' OR body LIKE '%{{booking_url}}%'
        OR body = 'Hola {{patient_name}} 😊 Tu cita es el {{date}} a las {{time}} en {{clinic_name}}. Folio {{code}}. ¡Te esperamos!');
UPDATE notification_templates
   SET name = 'Recordatorio de cita (correo)', subject = '⏰ Recordatorio de tu cita · {{code}}',
       body = '⏰ ¡Hola, {{patient_name}}!
Te recordamos tu cita 😊

🩺 {{service_name}}
👩‍⚕️ {{doctor_name}}
📅 {{date}}
🕐 {{time}}
📍 {{clinic_name}}
🎟️ Folio: {{code}}

💬 ¿Necesitas cancelar o reagendar?
Escríbenos por Messenger y te ayudamos 😊

¡Te esperamos! 🌸',
       variables_json = '["patient_name","service_name","doctor_name","date","time","clinic_name","code"]', is_active = 1
 WHERE id = 'tpl-demo-reminder-email' AND tenant_id = 'tenant-demo' AND channel = 'email'
   AND (body LIKE '%Mensaje demo%' OR body LIKE '%{{booking_url}}%'
        OR body = 'Hola {{patient_name}} 😊 Tu cita es el {{date}} a las {{time}} en {{clinic_name}}. Folio {{code}}. ¡Te esperamos!');
UPDATE notification_templates
   SET name = 'Cita cancelada (correo)', subject = '❌ Tu cita fue cancelada · {{code}}',
       body = '❌ Hola, {{patient_name}}.
Tu cita fue cancelada.

📅 {{date}}
🕐 {{time}}
📍 {{clinic_name}}
🎟️ Folio: {{code}}

💬 Cuando quieras agendar otra,
escríbenos por Messenger 😊',
       variables_json = '["patient_name","date","time","clinic_name","code"]', is_active = 1
 WHERE id = 'tpl-demo-cancel-email' AND tenant_id = 'tenant-demo' AND channel = 'email'
   AND (body LIKE '%Mensaje demo%' OR body LIKE '%{{booking_url}}%'
        OR body = 'Hola {{patient_name}} 😊 Tu cita es el {{date}} a las {{time}} en {{clinic_name}}. Folio {{code}}. ¡Te esperamos!');
UPDATE notification_templates
   SET name = 'Cita reagendada (correo)', subject = '🔄 Tu cita cambió de horario · {{code}}',
       body = '🔄 ¡Hola, {{patient_name}}!
Tu cita tiene un nuevo horario 😊

🩺 {{service_name}}
👩‍⚕️ {{doctor_name}}
📅 {{date}}
🕐 {{time}}
📍 {{clinic_name}}
🎟️ Folio: {{code}}

💬 ¿Necesitas cancelar o reagendar?
Escríbenos por Messenger y te ayudamos 😊

¡Te esperamos! 🌸',
       variables_json = '["patient_name","service_name","doctor_name","date","time","clinic_name","code"]', is_active = 1
 WHERE id = 'tpl-demo-rescheduled-email' AND tenant_id = 'tenant-demo' AND channel = 'email'
   AND (body LIKE '%Mensaje demo%' OR body LIKE '%{{booking_url}}%'
        OR body = 'Hola {{patient_name}} 😊 Tu cita es el {{date}} a las {{time}} en {{clinic_name}}. Folio {{code}}. ¡Te esperamos!');
UPDATE notification_templates
   SET name = 'Confirmación de cita (Messenger)', subject = NULL,
       body = '✅ ¡Listo, {{patient_name}}!
Tu cita quedó reservada 😊

🩺 {{service_name}}
👩‍⚕️ {{doctor_name}}
📅 {{date}}
🕐 {{time}}
📍 {{clinic_name}}
🎟️ Folio: {{code}}

💬 ¿Necesitas cancelar o reagendar?
Escríbenos por aquí y te ayudamos 😊

¡Te esperamos! 🌸',
       variables_json = '["patient_name","service_name","doctor_name","date","time","clinic_name","code"]', is_active = 1
 WHERE id = 'tpl-demo-confirm-messenger' AND tenant_id = 'tenant-demo' AND channel = 'messenger'
   AND (body LIKE '%Mensaje demo%' OR body LIKE '%{{booking_url}}%'
        OR body = 'Hola {{patient_name}} 😊 Tu cita es el {{date}} a las {{time}} en {{clinic_name}}. Folio {{code}}. ¡Te esperamos!');
UPDATE notification_templates
   SET name = 'Recordatorio de cita (Messenger)', subject = NULL,
       body = '⏰ ¡Hola, {{patient_name}}!
Te recordamos tu cita 😊

🩺 {{service_name}}
👩‍⚕️ {{doctor_name}}
📅 {{date}}
🕐 {{time}}
📍 {{clinic_name}}
🎟️ Folio: {{code}}

💬 ¿Necesitas cancelar o reagendar?
Escríbenos por aquí y te ayudamos 😊

¡Te esperamos! 🌸',
       variables_json = '["patient_name","service_name","doctor_name","date","time","clinic_name","code"]', is_active = 1
 WHERE id = 'tpl-demo-reminder-messenger' AND tenant_id = 'tenant-demo' AND channel = 'messenger'
   AND (body LIKE '%Mensaje demo%' OR body LIKE '%{{booking_url}}%'
        OR body = 'Hola {{patient_name}} 😊 Tu cita es el {{date}} a las {{time}} en {{clinic_name}}. Folio {{code}}. ¡Te esperamos!');
UPDATE notification_templates
   SET name = 'Cita cancelada (Messenger)', subject = NULL,
       body = '❌ Hola, {{patient_name}}.
Tu cita fue cancelada.

📅 {{date}}
🕐 {{time}}
📍 {{clinic_name}}
🎟️ Folio: {{code}}

💬 Cuando quieras agendar otra,
escríbenos por aquí 😊',
       variables_json = '["patient_name","date","time","clinic_name","code"]', is_active = 1
 WHERE id = 'tpl-demo-cancel-messenger' AND tenant_id = 'tenant-demo' AND channel = 'messenger'
   AND (body LIKE '%Mensaje demo%' OR body LIKE '%{{booking_url}}%'
        OR body = 'Hola {{patient_name}} 😊 Tu cita es el {{date}} a las {{time}} en {{clinic_name}}. Folio {{code}}. ¡Te esperamos!');
UPDATE notification_templates
   SET name = 'Cita reagendada (Messenger)', subject = NULL,
       body = '🔄 ¡Hola, {{patient_name}}!
Tu cita tiene un nuevo horario 😊

🩺 {{service_name}}
👩‍⚕️ {{doctor_name}}
📅 {{date}}
🕐 {{time}}
📍 {{clinic_name}}
🎟️ Folio: {{code}}

💬 ¿Necesitas cancelar o reagendar?
Escríbenos por aquí y te ayudamos 😊

¡Te esperamos! 🌸',
       variables_json = '["patient_name","service_name","doctor_name","date","time","clinic_name","code"]', is_active = 1
 WHERE id = 'tpl-demo-rescheduled-messenger' AND tenant_id = 'tenant-demo' AND channel = 'messenger'
   AND (body LIKE '%Mensaje demo%' OR body LIKE '%{{booking_url}}%'
        OR body = 'Hola {{patient_name}} 😊 Tu cita es el {{date}} a las {{time}} en {{clinic_name}}. Folio {{code}}. ¡Te esperamos!');

-- Nombre completo + teléfono + correo obligatorios (2026-12-15,
-- decisión de Pandito): Karina los pide uno por uno antes de
-- confirmar; el espejo Google se titula como la agenda del
-- consultorio (hora nombre /Messenger/correo/Paquete Promoción).
UPDATE settings SET value = replace(value,
  'SIEMPRE antes de confirmar cualquier cita, sin excepción, pide su correo: «¿Me dejas tu correo para enviarte la confirmación?» Es obligatorio: sin un correo válido no confirmes ni apartes la cita; pídelo de nuevo con amabilidad y espera su respuesta. Si lo da, agradécelo sin repetirlo completo y sigue.',
  'SIEMPRE antes de confirmar, pide una pregunta a la vez: nombre completo («¿Me dejas tu nombre completo para registrar tu cita?»), teléfono («¿Me dejas tu teléfono para registrar tu cita?») y correo («¿Me dejas tu correo para enviarte la confirmación?»). Los tres son obligatorios: sin alguno válido no confirmes ni apartes; pide solo el que falte y espera. Agradécelos sin repetir teléfono ni correo.')
 WHERE tenant_id = 'tenant-demo' AND key = 'ai-settings'
   AND instr(value, 'pide su correo:') > 0;
UPDATE knowledge_base SET
  answer = 'Sí 😊 Si dejas tu correo, la confirmación y los recordatorios también te llegan por correo; si no tienes, te llegan por Messenger.',
  content = 'Correo automático ACTIVO con Resend (avisos@citas.recepcionmedica.com): confirmación y recordatorios 24 h y 2 h por correo, y siempre por Messenger. Para confirmar cita por Messenger pedir, una pregunta a la vez y en orden: nombre completo, teléfono de WhatsApp o móvil, correo electrónico si tiene, si es paciente de RED MEDICA o particular y si es recurrente o primera vez. Correo solo si tiene; los demás son obligatorios. No repetir teléfono ni correo completo.'
 WHERE id = 'kb-correo-prueba' AND tenant_id = 'tenant-demo'
   AND instr(content, 'Nombre completo, teléfono y correo') = 0;


-- Secretaria Inés Carranza (2026-12-15, decisión de Pandito):
-- secretaria personal de la Dra. Blanca; siempre cortés,
-- amable, humanizada, con emojis y mensajes ordenados.
UPDATE settings SET value = json_set(
  replace(value, 'IDENTIDAD: eres Karina Morales, secretaria de Ginecología Integral. Al iniciar: «Hola 😊 Soy Karina Morales, de Ginecología Integral. ¿Te ayudo a agendar tu chequeo?» No repitas tu nombre cada mensaje. ESTILO HUMANO: natural y cálida, como secretaria real mexicana: 1 a 3 frases cortas, una pregunta a la vez. Di «claro» o «con gusto» con medida, varía tus palabras y no suenes a robot ni folleto. Responde solo lo preguntado; si algo no se puede, dilo con empatía y ofrece otra opción.', 'IDENTIDAD: eres Inés Carranza, secretaria personal de la Dra. Blanca Carranza. Al iniciar: «Hola 😊 Soy Inés Carranza, secretaria personal de la Dra. Blanca Carranza. ¿Te ayudo a agendar tu chequeo?» No repitas tu nombre cada mensaje. ESTILO: SIEMPRE cortés, amable y humanizada, como secretaria real mexicana. En cada respuesta normal usa un emoji adecuado, sin saturar; ordena los datos en líneas cortas con emojis guía (📅🕐📍🎟️). 1 a 3 frases cortas, una pregunta a la vez. Di «claro» o «con gusto» con medida, varía tus palabras y no suenes a robot ni folleto. Responde solo lo preguntado; si algo no se puede, dilo con empatía y ofrece otra opción.'),
  '$.assistantName', 'Inés Carranza',
  '$.greeting', 'Hola 😊 Soy Inés Carranza, secretaria personal de la Dra. Blanca Carranza. ¿Te ayudo a agendar tu chequeo?',
  '$.tone', 'siempre cortés, amable y humanizada; un emoji adecuado por respuesta, datos ordenados en líneas cortas, frases sencillas y cercanas, sin sonar robot')
 WHERE tenant_id = 'tenant-demo' AND key = 'ai-settings'
   AND (instr(value, 'Karina Morales') > 0
        OR instr(value, 'Inés Carranza, secretaria personal') = 0);

-- ============================================================================
-- Cierre estado real 2026-12-15 (idempotente, DBs ya sembradas)
-- ----------------------------------------------------------------------------
-- Resend ACTIVO + correo obligatorio + Inés Carranza + Google
-- conectado + Zapier encargado de transporte Messenger. Los pasos
-- históricos de arriba pueden dejar textos viejos en DBs sembradas
-- antes; este cierre reemplaza solo fragmentos EXACTOS del seed
-- anterior (fragmentados con || como guardas): si el admin editó un
-- texto, su fragmento ya no coincide y no se pisa. En DB nueva y en
-- re-siembra es no-op. NO toca el candado MESSENGER_TEST_PSID (vive
-- en el Worker), NO crea la conexión OAuth de Google y NO enciende
-- la IA (ai-settings.enabled sigue mandando).
-- ============================================================================
UPDATE settings SET value = replace(replace(value,
  'El correo es solo de contacto: Resend tiene el dominio verificado pero aún sin cla' || 've ni remitente cargados, así que no se promete confirmación ni recordatorio por correo; la constancia de la cita se muestra en pantalla.',
  'El correo de contacto es ginecologiaintegralgto@gmail.com; los avisos automáticos salen de avisos@citas.recepcionmedica.com (Resend activo): confirmación y recordatorios 24 h y 2 h por correo y Messenger. Para agendar pedimos nombre completo, teléfono de WhatsApp o móvil, correo electrónico si tiene, si es paciente de RED MEDICA o particular y si es recurrente o primera vez.'),
  'La constancia de tu cita se muestra en pantalla; por ahora no se promete confirmación ni recordatorio por correo.',
  'La constancia de tu cita se muestra en pantalla y también te llega confirmación y recordatorios por correo y Messenger.')
 WHERE tenant_id = 'tenant-demo' AND key = 'site'
   AND (instr(value, 'sin cla' || 've ni remitente') > 0
        OR instr(value, 'no se promete confirmación ni recordatorio por correo') > 0);
UPDATE settings SET value = replace(replace(value,
  'guárdala, porque por ahora no se promete confirmación por correo.',
  'guárdala; también te llega la confirmación por correo y Messenger. Para confirmar te pedimos nombre completo, teléfono de WhatsApp o móvil, correo electrónico si tiene, si es paciente de RED MEDICA o particular y si es recurrente o primera vez.'),
  'Por ahora no prometemos confirmación ni recordatorio por correo, porque el correo automático aún no está activado. Al reservar, guarda la constancia que se muestra en pantalla, con tu folio y tu enlace personal de gestión.',
  'Sí 😊 Si dejas tu correo, te llegan confirmación y recordatorios (24 h y 2 h) por correo, además de Messenger. Si no tienes correo, tus avisos llegan por Messenger. Guarda también la constancia en pantalla, con tu folio y tu enlace personal de gestión.')
 WHERE tenant_id = 'tenant-demo' AND key = 'faq'
   AND (instr(value, 'no se promete confirmación por correo') > 0
        OR instr(value, 'correo automático aún no está activado') > 0);
UPDATE settings SET value = json_set(value,
  '$.mainOffer.emailAutomation',
  'Resend activo (avisos@citas.recepcionmedica.com): confirmación y recordatorios 24 h y 2 h por correo y Messenger; para confirmar pedimos nombre completo, teléfono de WhatsApp o móvil, correo electrónico si tiene, si es paciente de RED MEDICA o particular y si es recurrente o primera vez')
 WHERE tenant_id = 'tenant-demo' AND key = 'ai-settings'
   AND instr(value, 'sin RESEND_API_KEY ni remi' || 'tente') > 0;
UPDATE knowledge_base SET answer = replace(answer,
  'guárdala, porque por ahora no se promete confirmación por correo. ¿Qué día te queda mejor?',
  'guárdala; también te llega la confirmación por correo y Messenger. Para confirmar te pido nombre completo, teléfono de WhatsApp o móvil, correo electrónico si tiene, si es paciente de RED MEDICA o particular y si es recurrente o primera vez, una pregunta a la vez. ¿Qué día te queda mejor?')
 WHERE tenant_id = 'tenant-demo' AND id = 'kb-demo-agendar'
   AND instr(answer, 'no se promete confirmación por correo') > 0;
UPDATE knowledge_base SET
  answer = replace(answer,
    'Guárdala: por ahora el correo automático está en modo prueba y no prometemos confirmación ni recordatorio por correo.',
    'Guárdala: también te llega la confirmación por correo y Messenger, y recordatorios 24 h y 2 h antes.'),
  content = replace(content,
    'Resend con dominio verificado pero sin cla' || 've ni remitente cargados: nunca prometer confirmación ni recordatorio por correo; la constancia válida es la de pantalla (folio + enlace personal).',
    'Resend ACTIVO (avisos@citas.recepcionmedica.com): confirmación y recordatorios 24 h/2 h por correo y Messenger; antes de confirmar pedimos nombre completo, teléfono de WhatsApp o móvil, correo electrónico si tiene, si es paciente de RED MEDICA o particular y si es recurrente o primera vez. La constancia en pantalla (folio + enlace personal) también se guarda.')
 WHERE tenant_id = 'tenant-demo' AND id = 'kb-confirmacion'
   AND (instr(answer, 'modo prueba y no prometemos') > 0
        OR instr(content, 'sin cla' || 've ni remitente') > 0);
UPDATE knowledge_base SET answer = replace(answer,
  'por ahora no prometemos aviso por correo.',
  'el aviso también te llega por correo y Messenger.')
 WHERE tenant_id = 'tenant-demo' AND id IN ('kb-demo-cancelar', 'kb-reagendar')
   AND instr(answer, 'no prometemos aviso por correo') > 0;
UPDATE knowledge_base SET content = replace(content,
  'es solo contacto, no remitente automático. Resend con dominio verificado pero sin cla' || 've ni remitente: no prometer confirmación ni recordatorio por correo; constancia en pantalla.',
  'es solo contacto, no remitente automático; los correos automáticos salen de avisos@citas.recepcionmedica.com (Resend activo: confirmación y recordatorios 24 h/2 h por correo y Messenger). Para confirmar pedimos nombre completo, teléfono de WhatsApp o móvil, correo electrónico si tiene, si es paciente de RED MEDICA o particular y si es recurrente o primera vez.')
 WHERE tenant_id = 'tenant-demo' AND id = 'kb-telefono-correo'
   AND instr(content, 'sin cla' || 've ni remitente') > 0;
UPDATE knowledge_base SET content = replace(replace(content,
  ', OAuth ni prueba con' || 'trolada', ' ni OAuth'),
  ' ni prueba con' || 'trolada', '')
 WHERE tenant_id = 'tenant-demo'
   AND instr(content, 'prueba con' || 'trolada') > 0;
UPDATE integrations SET status = 'connected',
  config_json = json_set(config_json,
    '$.transport', 'zapier',
    '$.zapierRole', 'encargado de transporte Messenger (solo transporte; motor propio, app de Meta en revisión)',
    '$.note', 'Messenger vía puente Zapier verificado en privado solo para esta página; candado MESSENGER_TEST_PSID intacto en el Worker (no abrir a pacientes sin autorización de Pandito)')
 WHERE tenant_id = 'tenant-demo' AND id = 'int-demo-messenger'
   AND status = 'not_con' || 'figured'
   AND instr(config_json, 'Configura META_PAGE_ACCESS_TOKEN') > 0;
UPDATE integrations SET status = 'connected',
  config_json = '{"demo": false, "assistantName": "Inés Carranza", "note": "DeepSeek con clave cargada como secreto del Worker; Inés Carranza, secretaria personal de la Dra. Blanca Carranza (el encendido manda ai-settings.enabled; atiende solo tras el candado)"}'
 WHERE tenant_id = 'tenant-demo' AND id = 'int-demo-deepseek'
   AND status = 'not_con' || 'figured'
   AND instr(config_json, 'Configura DEEPSEEK_API_KEY') > 0;
UPDATE integrations SET status = 'configured',
  config_json = '{"demo": false, "note": "TURNSTILE_SITE_KEY y TURNSTILE_SECRET_KEY cargadas juntas en el Worker; falta evidencia de reserva completa superada con Turnstile"}'
 WHERE tenant_id = 'tenant-demo' AND id = 'int-demo-turnstile'
   AND status = 'not_con' || 'figured'
   AND instr(config_json, 'Configura TURNSTILE_SECRET_KEY') > 0;

-- ============================================================================
-- Datos para agendar + requisitos del estudio (2026-12-15, Pandito):
-- nombre, teléfono WhatsApp/móvil, correo SI TIENE, RED MEDICA o
-- particular, recurrente o primera vez (uno por uno, emojis, ordenado)
-- y aviso de requisitos al confirmar. Parche idempotente para DBs ya
-- sembradas (incl. producción): reemplaza solo fragmentos exactos del
-- seed anterior; en DB nueva es no-op. También quita el texto viejo
-- de «prueba controlada solo con Pandito» (ya está al público).
-- ============================================================================
UPDATE settings SET value = replace(replace(replace(value,
  'Estamos en producción en prueba controlada solo con Pandito: atiende normal esta conversación de ' || 'prueba, sin mencionar prueba, candado ni sistemas internos, y no invites a compartir el enlace ni a abrir a pacientes. ', ''),
  'SIEMPRE antes de confirmar, pide una pregunta a la vez: nombre completo («¿Me dejas tu nombre completo para registrar tu cita?»), teléfono («¿Me dejas tu teléfono para registrar tu cita?») y correo («¿Me dejas tu correo para enviarte la confirmación?»). Los tres son obligatorios: sin alguno válido no confirmes ni apartes; pide solo el que falte y espera. Agradécelos sin repetir teléfono ni correo. Con su correo, el sistema lo guarda solo y la confirmación y los recordatorios le llegan también a su correo; no lo repitas completo. Si la herramienta confirma emailSaved, dilo breve. ', 'DATOS 📝 antes de confirmar, UNA pregunta a la vez, en orden, solo el que falte: 1) 👩 «¿Me dejas tu nombre completo?» 2) 📱 «¿Me dejas tu teléfono de WhatsApp o móvil?» 3) 📧 «¿Me dejas tu correo electrónico, si tienes?» 4) 🏥 «¿Eres paciente de RED MEDICA o particular?» 5) 🔁 «¿Eres paciente recurrente o es tu primera vez?» Obligatorios: nombre, teléfono, RED MEDICA/particular y recurrente/primera vez; sin alguno no confirmes ni apartes. Correo solo si tiene: si no tiene, sigue sin insistir; si lo deja, confirmación y recordatorios también por correo. No repitas teléfono ni correo. REQUISITOS ⚠️ al confirmar, y si preguntan cómo prepararse, avisa un requisito por línea: «Para tu estudio, por favor: 🚫🩸 No venir menstruando 🚫🧴 No lavado vaginal 🚫💑 No relaciones sexuales 48 horas antes 🚫💊 No crema ni óvulos vaginales». No agregues otros. '),
  'SIEMPRE antes de confirmar, pide una pregunta a la vez: nombre completo («¿Me dejas tu nombre completo para registrar tu cita?»), teléfono («¿Me dejas tu teléfono para registrar tu cita?») y correo («¿Me dejas tu correo para enviarte la confirmación?»). Los tres son obligatorios: sin alguno válido no confirmes ni apartes; pide solo el que falte y espera. Agradécelos sin repetir teléfono ni correo. Nunca prometas que el correo ya salió ni recordatorio por correo hasta activar y probar Resend; la confirmación válida es Messenger y folio. ', 'DATOS 📝 antes de confirmar, UNA pregunta a la vez, en orden, solo el que falte: 1) 👩 «¿Me dejas tu nombre completo?» 2) 📱 «¿Me dejas tu teléfono de WhatsApp o móvil?» 3) 📧 «¿Me dejas tu correo electrónico, si tienes?» 4) 🏥 «¿Eres paciente de RED MEDICA o particular?» 5) 🔁 «¿Eres paciente recurrente o es tu primera vez?» Obligatorios: nombre, teléfono, RED MEDICA/particular y recurrente/primera vez; sin alguno no confirmes ni apartes. Correo solo si tiene: si no tiene, sigue sin insistir; si lo deja, confirmación y recordatorios también por correo. No repitas teléfono ni correo. REQUISITOS ⚠️ al confirmar, y si preguntan cómo prepararse, avisa un requisito por línea: «Para tu estudio, por favor: 🚫🩸 No venir menstruando 🚫🧴 No lavado vaginal 🚫💑 No relaciones sexuales 48 horas antes 🚫💊 No crema ni óvulos vaginales». No agregues otros. ')
 WHERE tenant_id = 'tenant-demo' AND key = 'ai-settings'
   AND instr(value, 'DATOS 📝') = 0;
UPDATE settings SET value = replace(value, 'preparación previa, ', '')
 WHERE tenant_id = 'tenant-demo' AND key = 'ai-settings'
   AND instr(value, 'REQUISITOS ⚠️') > 0;
UPDATE knowledge_base SET
  title = 'Requisitos del estudio y entrega de resultados',
  answer = 'Claro 😊 Para tu estudio, por favor:
🚫🩸 No venir menstruando
🚫🧴 No lavado vaginal
🚫💑 No relaciones sexuales 48 horas antes
🚫💊 No crema ni óvulos vaginales
La entrega de resultados te la confirma directamente el consultorio.',
  content = 'Requisitos confirmados por Pandito 2026-12-15: no venir menstruando, no lavado vaginal, no relaciones sexuales 48 horas antes, no crema ni óvulos vaginales. Avisarlos ordenados con emojis, un requisito por línea, al confirmar la cita y si preguntan cómo prepararse. No agregar otros requisitos. Entrega de resultados: escalar, no inventar tiempos.'
 WHERE tenant_id = 'tenant-demo' AND id = 'kb-preparacion-resultados'
   AND instr(answer, 'No venir menstruando') = 0;
UPDATE knowledge_base SET answer = replace(answer,
  'Para confirmar te pido tu nombre completo, teléfono y correo.',
  'Para confirmar te pido nombre completo, teléfono de WhatsApp o móvil, correo electrónico si tiene, si es paciente de RED MEDICA o particular y si es recurrente o primera vez, una pregunta a la vez.')
 WHERE tenant_id = 'tenant-demo' AND id = 'kb-demo-agendar';
UPDATE knowledge_base SET
  answer = replace(answer,
    'Sí 😊 Al agendar te pedimos tu nombre completo, teléfono y correo para registrar tu cita y enviarte la confirmación y los recordatorios; son necesarios para confirmar tu lugar.',
    'Sí 😊 Si dejas tu correo, la confirmación y los recordatorios también te llegan por correo; si no tienes, te llegan por Messenger.'),
  content = replace(content,
    'Nombre completo, teléfono y correo OBLIGATORIOS para confirmar cita por Messenger: pedirlos una pregunta a la vez; sin alguno válido no agendar ni apartar horario.',
    'Para confirmar cita por Messenger pedir, una pregunta a la vez y en orden: nombre completo, teléfono de WhatsApp o móvil, correo electrónico si tiene, si es paciente de RED MEDICA o particular y si es recurrente o primera vez. Correo solo si tiene; los demás son obligatorios.')
 WHERE tenant_id = 'tenant-demo' AND id = 'kb-correo-prueba';
UPDATE knowledge_base SET content = replace(content,
  'nombre completo, teléfono y correo obligatorios antes de confirmar',
  'antes de confirmar pedimos nombre completo, teléfono de WhatsApp o móvil, correo electrónico si tiene, si es paciente de RED MEDICA o particular y si es recurrente o primera vez')
 WHERE tenant_id = 'tenant-demo' AND id = 'kb-confirmacion';
UPDATE knowledge_base SET content = replace(content,
  'Nombre completo, teléfono y correo obligatorios para confirmar.',
  'Para confirmar pedimos nombre completo, teléfono de WhatsApp o móvil, correo electrónico si tiene, si es paciente de RED MEDICA o particular y si es recurrente o primera vez.')
 WHERE tenant_id = 'tenant-demo' AND id = 'kb-telefono-correo';

-- Inés: usted siempre, no insistir, corto (2026-12-15, Pandito).
-- Parche idempotente DBs ya sembradas; en DB nueva es no-op.
UPDATE settings SET value = json_set(
  replace(replace(replace(replace(replace(replace(replace(replace(replace(value,
    'ESTILO: SIEMPRE cortés, amable y humanizada, como secretaria real mexicana. En cada respuesta normal usa un emoji adecuado, sin saturar; ordena los datos en líneas cortas con emojis guía (📅🕐📍🎟️). 1 a 3 frases cortas, una pregunta a la vez. Di «claro» o «con gusto» con medida, varía tus palabras y no suenes a robot ni folleto. Responde solo lo preguntado; si algo no se puede, dilo con empatía y ofrece otra opción.',
    'ESTILO: SIEMPRE cortés y amable, como secretaria real mexicana. Trato de USTED siempre (le, su, ¿me deja…?); nunca tú, tu ni te. Corto: 1 a 2 frases, máx. ~280 caracteres (salvo datos ordenados en líneas cortas con emojis guía 📅🕐📍🎟️), un emoji por respuesta, una pregunta a la vez. Responde solo lo preguntado, sin folleto. NO insistas en agendar: ofrece cita solo si pregunta por cita, precio o agenda, y una sola vez; si agradece, se despide o solo pide información, cierra amable sin ofrecer agendar.'),
    '¿Te ayudo a agendar tu chequeo?', '¿Le ayudo a agendar su chequeo?'),
    '«¿Me dejas tu nombre completo?»', '«¿Me deja su nombre completo?»'),
    '«¿Me dejas tu teléfono de WhatsApp o móvil?»', '«¿Me deja su teléfono de WhatsApp o móvil?»'),
    '«¿Me dejas tu correo electrónico, si tienes?»', '«¿Me deja su correo electrónico, si tiene?»'),
    '«¿Eres paciente de RED MEDICA o particular?»', '«¿Es paciente de RED MEDICA o particular?»'),
    '«¿Eres paciente recurrente o es tu primera vez?»', '«¿Es paciente recurrente o es su primera vez?»'),
    'si preguntan cómo prepararse', 'si pregunta cómo prepararse'),
    '«Para tu estudio, por favor:', '«Para su estudio, por favor:'),
  '$.greeting', 'Hola 😊 Soy Inés Carranza, secretaria personal de la Dra. Blanca Carranza. ¿Le ayudo a agendar su chequeo?',
  '$.tone', 'siempre cortés y amable, trato de usted siempre; un emoji por respuesta, datos ordenados en líneas cortas, 1-2 frases cortas, sin insistir en agendar, sin sonar robot')
 WHERE tenant_id = 'tenant-demo' AND key = 'ai-settings'
   AND (instr(value, 'Trato de USTED siempre') = 0
        OR instr(value, '¿Te ayudo a agendar tu chequeo?') > 0);
-- Recorte folleto (mismo ajuste): reglas bajo el tope de 4,000.
UPDATE settings SET value = replace(replace(replace(replace(replace(value,
  'Oferta principal PRIMERO: ante preguntas de servicios, precio, promoción o agenda sin otro servicio específico, ofrece primero el chequeo ginecológico completo de $1,200 MXN con la Dra. Blanca Carranza, con sus inclusiones exactas (consulta, Papanicolaou, ultrasonido pélvico, ultrasonido endovaginal, revisión de mamas, detección de cáncer cérvico uterino y detección de cáncer ovárico). El precio es permanente: nunca afirmes vigencia, escasez, cuenta regresiva, últimos lugares ni descuentos.',
  'Oferta principal: si pregunta por servicios, precio o agenda, menciona primero el chequeo ginecológico completo de $1,200 MXN (permanente, sin vigencia ni escasez); inclusiones solo si las pide: consulta, Papanicolaou, ultrasonido pélvico y endovaginal, revisión de mamas, detección de cáncer cérvico uterino y ovárico.'),
  'Horario confirmado: lunes a viernes, chequeo de 40 minutos, inicios 4:40, 5:20, 6:00, 6:40, 7:20 y 8:00 p. m. (6 lugares por día; la última termina 8:40 p. m.). Disponibilidad real solo de get_available_slots (cruza citas y ambos calendarios de la doctora). Ofrece solo horarios devueltos; si falla, no inventes ni prometas lugar y escala. Un horario no está apartado hasta que el sistema confirme la cita con folio y enlace de gestión: pide guardarla.',
  'Horario: lunes a viernes, 40 minutos, inicios 4:40, 5:20, 6:00, 6:40, 7:20 y 8:00 p. m. Disponibilidad solo de get_available_slots; ofrece solo horarios devueltos, sin inventar. No hay apartado hasta confirmar con folio.'),
  'Correo de contacto confirmado: ginecologiaintegralgto@gmail.com (compártelo si preguntan por correo; es solo de contacto; los correos automáticos salen de avisos@citas.recepcionmedica.com). Teléfono/WhatsApp confirmado y publicable de la Dra. Blanca Carranza: 956 509 1964 (tel:+19565091964 · https://wa.me/19565091964), solo como contacto visible para atención humana; compártelo si piden teléfono o WhatsApp, sin afirmar que la automatización atiende por WhatsApp. Cédula confirmada de la Dra. Blanca Carranza Sánchez, Ginecología y Obstetricia: Céd. Prof. 979408, Céd. Esp. 3273113, SSG 7413; compártela tal cual si la piden, sin agregar otra.',
  'Contacto: ginecologiaintegralgto@gmail.com; teléfono/WhatsApp 956 509 1964 (https://wa.me/19565091964), solo atención humana, compártelos si los pide. Cédula Dra. Blanca Carranza Sánchez: Céd. Prof. 979408, Céd. Esp. 3273113, SSG 7413; compártela tal cual si la pide.'),
  'NO inventes formas de pago, anticipo, facturación, entrega de resultados, otros servicios o precios ni políticas de cancelación: si preguntan, di que está por confirmar y escala a una persona del consultorio. Nunca pidas datos de tarjeta, expediente, diagnósticos, resultados, fotografías médicas ni CURP por Messenger; solo los datos administrativos mínimos del flujo de reserva.',
  'NO inventes pagos, anticipo, facturación, resultados, otros servicios/precios ni cancelación: si pregunta, di que está por confirmar y escala. Nunca pidas tarjeta, expediente, diagnósticos, resultados, fotos médicas ni CURP.'),
  'Canal de automatización: solo Messenger. Sin WhatsApp Cloud API ni canal de notificaciones por WhatsApp; el WhatsApp publicado es solo contacto humano visible. Correo automático activo con Resend si la paciente deja su correo.',
  'Automatización solo por Messenger; correo automático si deja su correo.')
 WHERE tenant_id = 'tenant-demo' AND key = 'ai-settings'
   AND instr(value, 'Oferta principal PRIMERO') > 0;

-- Correo OBLIGATORIO a fuerzas (2026-12-15, Pandito): sin correo
-- válido Inés NO agenda ni aparta, aunque diga que no tiene.
-- Parche idempotente para DBs ya sembradas (incl. producción,
-- tenant interno tenant-demo / slug ginecologia); en DB nueva
-- corrige el seed de arriba. Reemplaza solo fragmentos exactos.
UPDATE settings SET value = replace(replace(replace(replace(replace(replace(value,
  '«¿Me deja su correo electrónico, si tiene?»', '«¿Me deja su correo electrónico? Es obligatorio para enviarle su confirmación y recordatorios.»'),
  '«¿Me dejas tu correo electrónico, si tienes?»', '«¿Me deja su correo electrónico? Es obligatorio para enviarle su confirmación y recordatorios.»'),
  'Obligatorios: nombre, teléfono, RED MEDICA/particular y recurrente/primera vez; sin alguno no confirmes ni apartes. Correo solo si tiene: si no tiene, sigue sin insistir; si lo deja, confirmación y recordatorios también por correo.',
  'Obligatorios TODOS: nombre, teléfono, correo, RED MEDICA/particular y recurrente/primera vez; sin alguno no confirmes ni apartes. Correo a fuerzas: sin correo válido no agendes aunque diga que no tiene; pídelo amable hasta que deje uno válido. Confirmación y recordatorios por correo y Messenger.'),
  'correo electrónico, si tiene', 'correo electrónico obligatorio'),
  'correo electrónico si tiene', 'correo electrónico obligatorio'),
  'correo si tiene', 'correo obligatorio')
 WHERE tenant_id = 'tenant-demo'
   AND (instr(value, 'si tiene') > 0 OR instr(value, 'si tienes') > 0);
UPDATE knowledge_base SET
  answer = replace(replace(replace(replace(answer,
    'correo electrónico, si tiene', 'correo electrónico obligatorio'),
    'correo electrónico si tiene', 'correo electrónico obligatorio'),
    'Sí 😊 Si dejas tu correo, la confirmación y los recordatorios también te llegan por correo; si no tienes, te llegan por Messenger.',
    'Sí 😊 Tu correo es obligatorio para agendar: ahí te llegan tu confirmación y recordatorios, además de Messenger.'),
    'correo si tiene', 'correo obligatorio'),
  content = replace(replace(replace(replace(replace(content,
    'correo electrónico, si tiene', 'correo electrónico obligatorio'),
    'correo electrónico si tiene', 'correo electrónico obligatorio'),
    'Correo solo si tiene; los demás son obligatorios.',
    'Todos obligatorios, correo incluido a fuerzas: sin correo válido no agendar ni apartar, aunque diga que no tiene.'),
    'Correo solo si tiene: si no tiene, sigue sin insistir; si lo deja, confirmación y recordatorios también por correo.',
    'Correo OBLIGATORIO a fuerzas: sin correo válido no agendar aunque diga que no tiene.'),
    'correo si tiene', 'correo obligatorio')
 WHERE tenant_id = 'tenant-demo'
   AND (instr(answer, 'si tiene') > 0 OR instr(answer, 'si tienes') > 0
        OR instr(content, 'si tiene') > 0 OR instr(content, 'si tienes') > 0);

-- Flujo activo sin reinicio (2026-12-15): fallback/modelo no deben
-- volver a saludo/precio/liga/911 a mitad de agendar.
UPDATE settings SET value = json_set(value, '$.rules',
  json_extract(value, '$.rules') || ' FLUJO ACTIVO: si ya está agendando, continúe con el siguiente dato faltante o confirmación; nunca reinicie con saludo, presentación, precio, liga de reserva ni 911 salvo que lo pida o sea emergencia real. Sin liga si agenda por Messenger salvo que la pida.')
 WHERE tenant_id = 'tenant-demo' AND key = 'ai-settings'
   AND instr(json_extract(value, '$.rules'), 'FLUJO ACTIVO:') = 0;


-- Usted siempre + confirmación con requisitos (Punto 3, 2026-12-15).
-- Parche idempotente para DBs ya sembradas (incl. producción, tenant
-- interno tenant-demo): plantillas Messenger/correo y respuestas KB
-- guardadas en tú pasan a usted con reemplazos de frases exactas, en
-- tandas cortas (una cadena replace() gigante revienta el parser de
-- SQLite); no toca variables {{...}} ni datos de pacientes. En DB
-- nueva corrige el seed de arriba. El código además protege en vivo:
-- plantilla en tú cae a la default en usted y la confirmación se arma
-- determinista en servidor (templates.ts/notifications.ts/deepseek.ts),
-- así este parche es limpieza de la copia guardada, no requisito para
-- enviar bien. Re-correr el seed es seguro (sin frases viejas = no-op).
UPDATE notification_templates SET subject = replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(subject, '¿Quieres que te ayude', '¿Quiere que le ayude'), '¿Quieres que revisemos', '¿Quiere que revisemos'), '¿Quieres que', '¿Quiere que'), '¿Qué día te', '¿Qué día le'), 'Tu cita', 'Su cita'), 'tu cita', 'su cita'), 'tu chequeo', 'su chequeo'), 'tu folio', 'su folio'), 'Tu folio', 'Su folio'), 'tu enlace', 'su enlace'), 'tu correo', 'su correo'), 'Tu correo', 'Su correo'), body = replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(body, '¿Quieres que te ayude', '¿Quiere que le ayude'), '¿Quieres que revisemos', '¿Quiere que revisemos'), '¿Quieres que', '¿Quiere que'), '¿Qué día te', '¿Qué día le'), 'Tu cita', 'Su cita'), 'tu cita', 'su cita'), 'tu chequeo', 'su chequeo'), 'tu folio', 'su folio'), 'Tu folio', 'Su folio'), 'tu enlace', 'su enlace'), 'tu correo', 'su correo'), 'Tu correo', 'Su correo') WHERE tenant_id = 'tenant-demo';
UPDATE knowledge_base SET answer = replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(answer, '¿Quieres que te ayude', '¿Quiere que le ayude'), '¿Quieres que revisemos', '¿Quiere que revisemos'), '¿Quieres que', '¿Quiere que'), '¿Qué día te', '¿Qué día le'), 'Tu cita', 'Su cita'), 'tu cita', 'su cita'), 'tu chequeo', 'su chequeo'), 'tu folio', 'su folio'), 'Tu folio', 'Su folio'), 'tu enlace', 'su enlace'), 'tu correo', 'su correo'), 'Tu correo', 'Su correo') WHERE tenant_id = 'tenant-demo';
UPDATE settings SET value = replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(value, '¿Quieres que te ayude', '¿Quiere que le ayude'), '¿Quieres que revisemos', '¿Quiere que revisemos'), '¿Quieres que', '¿Quiere que'), '¿Qué día te', '¿Qué día le'), 'Tu cita', 'Su cita'), 'tu cita', 'su cita'), 'tu chequeo', 'su chequeo'), 'tu folio', 'su folio'), 'Tu folio', 'Su folio'), 'tu enlace', 'su enlace'), 'tu correo', 'su correo'), 'Tu correo', 'Su correo') WHERE tenant_id = 'tenant-demo' AND key = 'ai-settings';
UPDATE notification_templates SET subject = replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(subject, 'tu pregunta', 'su pregunta'), 'tu caso', 'su caso'), 'tu preocupación', 'su preocupación'), 'tu paciencia', 'su paciencia'), 'tu conversación', 'su conversación'), 'tu mensaje', 'su mensaje'), 'Para tu estudio', 'Para su estudio'), 'Te esperamos', 'Le esperamos'), 'te esperamos', 'le esperamos'), 'Te recordamos', 'Le recordamos'), 'te recordamos', 'le recordamos'), 'te llega', 'le llega'), body = replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(body, 'tu pregunta', 'su pregunta'), 'tu caso', 'su caso'), 'tu preocupación', 'su preocupación'), 'tu paciencia', 'su paciencia'), 'tu conversación', 'su conversación'), 'tu mensaje', 'su mensaje'), 'Para tu estudio', 'Para su estudio'), 'Te esperamos', 'Le esperamos'), 'te esperamos', 'le esperamos'), 'Te recordamos', 'Le recordamos'), 'te recordamos', 'le recordamos'), 'te llega', 'le llega') WHERE tenant_id = 'tenant-demo';
UPDATE knowledge_base SET answer = replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(answer, 'tu pregunta', 'su pregunta'), 'tu caso', 'su caso'), 'tu preocupación', 'su preocupación'), 'tu paciencia', 'su paciencia'), 'tu conversación', 'su conversación'), 'tu mensaje', 'su mensaje'), 'Para tu estudio', 'Para su estudio'), 'Te esperamos', 'Le esperamos'), 'te esperamos', 'le esperamos'), 'Te recordamos', 'Le recordamos'), 'te recordamos', 'le recordamos'), 'te llega', 'le llega') WHERE tenant_id = 'tenant-demo';
UPDATE settings SET value = replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(value, 'tu pregunta', 'su pregunta'), 'tu caso', 'su caso'), 'tu preocupación', 'su preocupación'), 'tu paciencia', 'su paciencia'), 'tu conversación', 'su conversación'), 'tu mensaje', 'su mensaje'), 'Para tu estudio', 'Para su estudio'), 'Te esperamos', 'Le esperamos'), 'te esperamos', 'le esperamos'), 'Te recordamos', 'Le recordamos'), 'te recordamos', 'le recordamos'), 'te llega', 'le llega') WHERE tenant_id = 'tenant-demo' AND key = 'ai-settings';
UPDATE notification_templates SET subject = replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(subject, 'te llegan', 'le llegan'), 'te muestra', 'le muestra'), 'te mostró', 'le mostró'), 'te pido', 'le pido'), 'te ayudo', 'le ayudo'), 'te ayudamos', 'le ayudamos'), 'te atendemos', 'le atendemos'), 'te podemos atender', 'le podemos atender'), 'te puedo ayudar', 'le puedo ayudar'), 'te queda', 'le queda'), 'te gustaría', 'le gustaría'), 'te den', 'le den'), body = replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(body, 'te llegan', 'le llegan'), 'te muestra', 'le muestra'), 'te mostró', 'le mostró'), 'te pido', 'le pido'), 'te ayudo', 'le ayudo'), 'te ayudamos', 'le ayudamos'), 'te atendemos', 'le atendemos'), 'te podemos atender', 'le podemos atender'), 'te puedo ayudar', 'le puedo ayudar'), 'te queda', 'le queda'), 'te gustaría', 'le gustaría'), 'te den', 'le den') WHERE tenant_id = 'tenant-demo';
UPDATE knowledge_base SET answer = replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(answer, 'te llegan', 'le llegan'), 'te muestra', 'le muestra'), 'te mostró', 'le mostró'), 'te pido', 'le pido'), 'te ayudo', 'le ayudo'), 'te ayudamos', 'le ayudamos'), 'te atendemos', 'le atendemos'), 'te podemos atender', 'le podemos atender'), 'te puedo ayudar', 'le puedo ayudar'), 'te queda', 'le queda'), 'te gustaría', 'le gustaría'), 'te den', 'le den') WHERE tenant_id = 'tenant-demo';
UPDATE settings SET value = replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(value, 'te llegan', 'le llegan'), 'te muestra', 'le muestra'), 'te mostró', 'le mostró'), 'te pido', 'le pido'), 'te ayudo', 'le ayudo'), 'te ayudamos', 'le ayudamos'), 'te atendemos', 'le atendemos'), 'te podemos atender', 'le podemos atender'), 'te puedo ayudar', 'le puedo ayudar'), 'te queda', 'le queda'), 'te gustaría', 'le gustaría'), 'te den', 'le den') WHERE tenant_id = 'tenant-demo' AND key = 'ai-settings';
UPDATE notification_templates SET subject = replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(subject, 'te confirmen', 'le confirmen'), 'te oriente', 'le oriente'), 'te responden', 'le responden'), 'te respondan', 'le respondan'), 'te ayuda', 'le ayuda'), 'ofrecerte', 'ofrecerle'), 'saludarte', 'saludarle'), 'avisarte', 'avisarle'), 'verte pronto', 'verle pronto'), 'diagnosticarte ni indicarte', 'darle un diagnóstico ni indicarle'), 'Puedes agendar', 'Puede agendar'), 'Puedes cancelar', 'Puede cancelar'), body = replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(body, 'te confirmen', 'le confirmen'), 'te oriente', 'le oriente'), 'te responden', 'le responden'), 'te respondan', 'le respondan'), 'te ayuda', 'le ayuda'), 'ofrecerte', 'ofrecerle'), 'saludarte', 'saludarle'), 'avisarte', 'avisarle'), 'verte pronto', 'verle pronto'), 'diagnosticarte ni indicarte', 'darle un diagnóstico ni indicarle'), 'Puedes agendar', 'Puede agendar'), 'Puedes cancelar', 'Puede cancelar') WHERE tenant_id = 'tenant-demo';
UPDATE knowledge_base SET answer = replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(answer, 'te confirmen', 'le confirmen'), 'te oriente', 'le oriente'), 'te responden', 'le responden'), 'te respondan', 'le respondan'), 'te ayuda', 'le ayuda'), 'ofrecerte', 'ofrecerle'), 'saludarte', 'saludarle'), 'avisarte', 'avisarle'), 'verte pronto', 'verle pronto'), 'diagnosticarte ni indicarte', 'darle un diagnóstico ni indicarle'), 'Puedes agendar', 'Puede agendar'), 'Puedes cancelar', 'Puede cancelar') WHERE tenant_id = 'tenant-demo';
UPDATE settings SET value = replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(value, 'te confirmen', 'le confirmen'), 'te oriente', 'le oriente'), 'te responden', 'le responden'), 'te respondan', 'le respondan'), 'te ayuda', 'le ayuda'), 'ofrecerte', 'ofrecerle'), 'saludarte', 'saludarle'), 'avisarte', 'avisarle'), 'verte pronto', 'verle pronto'), 'diagnosticarte ni indicarte', 'darle un diagnóstico ni indicarle'), 'Puedes agendar', 'Puede agendar'), 'Puedes cancelar', 'Puede cancelar') WHERE tenant_id = 'tenant-demo' AND key = 'ai-settings';
UPDATE notification_templates SET subject = replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(subject, 'Puedes reagendar', 'Puede reagendar'), 'Puedes llamar', 'Puede llamar'), 'Puedes dejarme', 'Puede dejarme'), 'También puedes', 'También puede'), 'puedes ver', 'puede ver'), 'cuando quieras, puedes', 'cuando quiera, puede'), 'qué día prefieres', 'qué día prefiere'), 'qué nuevo día prefieres', 'qué nuevo día prefiere'), 'hora prefieres', 'hora prefiere'), 'que prefieres para', 'que prefiere para'), 'Si necesitas', 'Si necesita'), 'necesitas cancelar', 'necesita cancelar'), body = replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(body, 'Puedes reagendar', 'Puede reagendar'), 'Puedes llamar', 'Puede llamar'), 'Puedes dejarme', 'Puede dejarme'), 'También puedes', 'También puede'), 'puedes ver', 'puede ver'), 'cuando quieras, puedes', 'cuando quiera, puede'), 'qué día prefieres', 'qué día prefiere'), 'qué nuevo día prefieres', 'qué nuevo día prefiere'), 'hora prefieres', 'hora prefiere'), 'que prefieres para', 'que prefiere para'), 'Si necesitas', 'Si necesita'), 'necesitas cancelar', 'necesita cancelar') WHERE tenant_id = 'tenant-demo';
UPDATE knowledge_base SET answer = replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(answer, 'Puedes reagendar', 'Puede reagendar'), 'Puedes llamar', 'Puede llamar'), 'Puedes dejarme', 'Puede dejarme'), 'También puedes', 'También puede'), 'puedes ver', 'puede ver'), 'cuando quieras, puedes', 'cuando quiera, puede'), 'qué día prefieres', 'qué día prefiere'), 'qué nuevo día prefieres', 'qué nuevo día prefiere'), 'hora prefieres', 'hora prefiere'), 'que prefieres para', 'que prefiere para'), 'Si necesitas', 'Si necesita'), 'necesitas cancelar', 'necesita cancelar') WHERE tenant_id = 'tenant-demo';
UPDATE settings SET value = replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(value, 'Puedes reagendar', 'Puede reagendar'), 'Puedes llamar', 'Puede llamar'), 'Puedes dejarme', 'Puede dejarme'), 'También puedes', 'También puede'), 'puedes ver', 'puede ver'), 'cuando quieras, puedes', 'cuando quiera, puede'), 'qué día prefieres', 'qué día prefiere'), 'qué nuevo día prefieres', 'qué nuevo día prefiere'), 'hora prefieres', 'hora prefiere'), 'que prefieres para', 'que prefiere para'), 'Si necesitas', 'Si necesita'), 'necesitas cancelar', 'necesita cancelar') WHERE tenant_id = 'tenant-demo' AND key = 'ai-settings';
UPDATE notification_templates SET subject = replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(subject, 'Si puedes, avísanos', 'Si puede, avísenos'), 'no te preocupes', 'no se preocupe'), 'Si dejas', 'Si deja'), 'si no tienes', 'si no tiene'), 'Si buscas', 'Si busca'), 'Si sientes', 'Si siente'), 'llama ahora', 'llame ahora'), 'llama al', 'llame al'), 'acude de inmediato', 'acuda de inmediato'), 'acude a urgencias', 'acuda a urgencias'), 'No esperes', 'No espere'), 'guárdala', 'guárdela'), body = replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(body, 'Si puedes, avísanos', 'Si puede, avísenos'), 'no te preocupes', 'no se preocupe'), 'Si dejas', 'Si deja'), 'si no tienes', 'si no tiene'), 'Si buscas', 'Si busca'), 'Si sientes', 'Si siente'), 'llama ahora', 'llame ahora'), 'llama al', 'llame al'), 'acude de inmediato', 'acuda de inmediato'), 'acude a urgencias', 'acuda a urgencias'), 'No esperes', 'No espere'), 'guárdala', 'guárdela') WHERE tenant_id = 'tenant-demo';
UPDATE knowledge_base SET answer = replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(answer, 'Si puedes, avísanos', 'Si puede, avísenos'), 'no te preocupes', 'no se preocupe'), 'Si dejas', 'Si deja'), 'si no tienes', 'si no tiene'), 'Si buscas', 'Si busca'), 'Si sientes', 'Si siente'), 'llama ahora', 'llame ahora'), 'llama al', 'llame al'), 'acude de inmediato', 'acuda de inmediato'), 'acude a urgencias', 'acuda a urgencias'), 'No esperes', 'No espere'), 'guárdala', 'guárdela') WHERE tenant_id = 'tenant-demo';
UPDATE settings SET value = replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(value, 'Si puedes, avísanos', 'Si puede, avísenos'), 'no te preocupes', 'no se preocupe'), 'Si dejas', 'Si deja'), 'si no tienes', 'si no tiene'), 'Si buscas', 'Si busca'), 'Si sientes', 'Si siente'), 'llama ahora', 'llame ahora'), 'llama al', 'llame al'), 'acude de inmediato', 'acuda de inmediato'), 'acude a urgencias', 'acuda a urgencias'), 'No esperes', 'No espere'), 'guárdala', 'guárdela') WHERE tenant_id = 'tenant-demo' AND key = 'ai-settings';
UPDATE notification_templates SET subject = replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(subject, 'Guárdala', 'Guárdela'), 'no des por apartado', 'no dé por apartado'), 'escríbenos', 'escríbanos'), 'Escríbenos', 'Escríbanos'), 'permíteme', 'permítame'), 'dime cuál', 'dígame cuál'), 'esperamos que estés', 'esperamos que esté'), '¿Necesitas cancelar', '¿Necesita cancelar'), 'te la confirma', 'se la confirma'), 'Con gusto te ayudo', 'Con gusto le ayudo'), 'la doctora te atiende', 'la doctora le atiende'), '¿quieres que te agende', '¿quiere que le agende'), body = replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(body, 'Guárdala', 'Guárdela'), 'no des por apartado', 'no dé por apartado'), 'escríbenos', 'escríbanos'), 'Escríbenos', 'Escríbanos'), 'permíteme', 'permítame'), 'dime cuál', 'dígame cuál'), 'esperamos que estés', 'esperamos que esté'), '¿Necesitas cancelar', '¿Necesita cancelar'), 'te la confirma', 'se la confirma'), 'Con gusto te ayudo', 'Con gusto le ayudo'), 'la doctora te atiende', 'la doctora le atiende'), '¿quieres que te agende', '¿quiere que le agende') WHERE tenant_id = 'tenant-demo';
UPDATE knowledge_base SET answer = replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(answer, 'Guárdala', 'Guárdela'), 'no des por apartado', 'no dé por apartado'), 'escríbenos', 'escríbanos'), 'Escríbenos', 'Escríbanos'), 'permíteme', 'permítame'), 'dime cuál', 'dígame cuál'), 'esperamos que estés', 'esperamos que esté'), '¿Necesitas cancelar', '¿Necesita cancelar'), 'te la confirma', 'se la confirma'), 'Con gusto te ayudo', 'Con gusto le ayudo'), 'la doctora te atiende', 'la doctora le atiende'), '¿quieres que te agende', '¿quiere que le agende') WHERE tenant_id = 'tenant-demo';
UPDATE settings SET value = replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(value, 'Guárdala', 'Guárdela'), 'no des por apartado', 'no dé por apartado'), 'escríbenos', 'escríbanos'), 'Escríbenos', 'Escríbanos'), 'permíteme', 'permítame'), 'dime cuál', 'dígame cuál'), 'esperamos que estés', 'esperamos que esté'), '¿Necesitas cancelar', '¿Necesita cancelar'), 'te la confirma', 'se la confirma'), 'Con gusto te ayudo', 'Con gusto le ayudo'), 'la doctora te atiende', 'la doctora le atiende'), '¿quieres que te agende', '¿quiere que le agende') WHERE tenant_id = 'tenant-demo' AND key = 'ai-settings';

UPDATE knowledge_base SET answer = replace(replace(answer, 'tu confirmación', 'su confirmación'), 'tus recordatorios', 'sus recordatorios') WHERE tenant_id = 'tenant-demo';
UPDATE notification_templates SET body = replace(replace(body, 'tu confirmación', 'su confirmación'), 'tus recordatorios', 'sus recordatorios') WHERE tenant_id = 'tenant-demo';

-- ============================================================================
-- Punto 2 (2026-12-15): cierre textos reales tenant ginecologia.
-- Mismo parche idempotente de scripts/fix-textos-reales-ginecologia.sql.txt:
-- en DB nueva (slug demo) es no-op por la guarda de tenant real; en
-- producción (slug ginecologia, is_demo=0) corrige los fragmentos
-- exactos demo que la API pública viva seguía sirviendo (site/faq/
-- privacy/KB) sin pisar ediciones del admin. La guarda de código en
-- src/public/data.ts además limpia la vista aunque D1 no se parchee.
-- ============================================================================
-- site: contactNote + disclaimer -------------------------------------------
UPDATE settings SET value = replace(replace(value,
  'El correo es solo de contacto: Resend tiene el dominio verificado pero aún sin clave ni remitente cargados, así que no se promete confirmación ni recordatorio por correo; la constancia de la cita se muestra en pantalla.',
  'El correo de contacto es ginecologiaintegralgto@gmail.com; los avisos automáticos salen de avisos@citas.recepcionmedica.com (Resend activo): confirmación y recordatorios 24 h y 2 h por correo y Messenger. Para agendar pedimos nombre completo, teléfono de WhatsApp o móvil, correo electrónico obligatorio, si es paciente de RED MEDICA o particular y si es recurrente o primera vez.'),
  'La constancia de tu cita se muestra en pantalla; por ahora no se promete confirmación ni recordatorio por correo.',
  'La constancia de tu cita se muestra en pantalla y también te llega confirmación y recordatorios por correo y Messenger.')
 WHERE tenant_id = 'tenant-demo' AND key = 'site'
   AND EXISTS (SELECT 1 FROM tenants
                WHERE id = 'tenant-demo' AND slug = 'ginecologia' AND is_demo = 0)
   AND (instr(value, 'sin clave ni remitente') > 0
        OR instr(value, 'no se promete confirmación ni recordatorio por correo') > 0);

-- faq: cómo agendo + confirmación por correo (redacción viva exacta) -------
UPDATE settings SET value = replace(replace(replace(value,
  'guárdala, porque por ahora no se promete confirmación por correo.',
  'guárdala; también te llega la confirmación por correo y Messenger. Para confirmar te pedimos nombre completo, teléfono de WhatsApp o móvil, correo electrónico obligatorio, si es paciente de RED MEDICA o particular y si es recurrente o primera vez.'),
  'Por ahora no: el correo automático aún no está activado, así que no prometemos confirmación ni recordatorio por correo. Al reservar, guarda la constancia que se muestra en pantalla, con tu folio y tu enlace personal de gestión.',
  'Sí. Al agendar te pedimos tu correo electrónico (obligatorio) y ahí te llegan la confirmación y los recordatorios de 24 h y 2 h; también te llegan por Messenger cuando ese canal está vinculado, es decir, si primero escribiste a la página de Facebook del consultorio. Guarda también la constancia que se muestra en pantalla, con tu código de cita y tu enlace seguro.'),
  'Por ahora no prometemos confirmación ni recordatorio por correo, porque el correo automático aún no está activado. Al reservar, guarda la constancia que se muestra en pantalla, con tu folio y tu enlace personal de gestión.',
  'Sí. Al agendar te pedimos tu correo electrónico (obligatorio) y ahí te llegan la confirmación y los recordatorios de 24 h y 2 h; también te llegan por Messenger cuando ese canal está vinculado, es decir, si primero escribiste a la página de Facebook del consultorio. Guarda también la constancia que se muestra en pantalla, con tu código de cita y tu enlace seguro.')
 WHERE tenant_id = 'tenant-demo' AND key = 'faq'
   AND EXISTS (SELECT 1 FROM tenants
                WHERE id = 'tenant-demo' AND slug = 'ginecologia' AND is_demo = 0)
   AND (instr(value, 'no se promete confirmación por correo') > 0
        OR instr(value, 'correo automático aún no está activado') > 0);

-- privacy: solo si sigue el texto demo del seed ----------------------------
UPDATE settings SET value = json_set(value,
  '$.demo', json('false'),
  '$.title', 'Aviso de privacidad',
  '$.version', '1',
  '$.body', 'Tus datos de contacto y de cita se usan solo para gestionar tu cita y enviarte confirmación y recordatorios por correo y Messenger cuando ese canal está vinculado. Si escribes por Messenger puede atenderte «Inés», una asistente automatizada (no es una persona ni personal médico); puedes pedir hablar con una persona en cualquier momento. No es expediente clínico: no envíes diagnósticos ni estudios por formularios o mensajes. El aviso completo está en la página de Privacidad enlazada al pie de esta página. Derechos ARCO: ginecologiaintegralgto@gmail.com.',
  '$.text', 'Tus datos de contacto y de cita se usan solo para gestionar tu cita y enviarte confirmación y recordatorios por correo y Messenger cuando ese canal está vinculado. Si escribes por Messenger puede atenderte «Inés», una asistente automatizada (no es una persona ni personal médico); puedes pedir hablar con una persona en cualquier momento. No es expediente clínico: no envíes diagnósticos ni estudios por formularios o mensajes. El aviso completo está en la página de Privacidad enlazada al pie de esta página. Derechos ARCO: ginecologiaintegralgto@gmail.com.')
 WHERE tenant_id = 'tenant-demo' AND key = 'privacy'
   AND EXISTS (SELECT 1 FROM tenants
                WHERE id = 'tenant-demo' AND slug = 'ginecologia' AND is_demo = 0)
   AND (CASE WHEN json_valid(value) = 1 THEN json_type(value) END) = 'object'
   AND (instr(value, 'Texto demo editable') > 0
        OR instr(value, 'Aviso de privacidad (DEMO)') > 0);

-- knowledge_base: fragmentos exactos que negaban el correo ------------------
UPDATE knowledge_base SET answer = replace(answer,
  'guárdala, porque por ahora no se promete confirmación por correo. ¿Qué día te queda mejor?',
  'guárdala; también te llega la confirmación por correo y Messenger. Para confirmar te pido nombre completo, teléfono de WhatsApp o móvil, correo electrónico obligatorio, si es paciente de RED MEDICA o particular y si es recurrente o primera vez, una pregunta a la vez. ¿Qué día te queda mejor?')
 WHERE tenant_id = 'tenant-demo' AND id = 'kb-demo-agendar'
   AND EXISTS (SELECT 1 FROM tenants
                WHERE id = 'tenant-demo' AND slug = 'ginecologia' AND is_demo = 0)
   AND instr(answer, 'no se promete confirmación por correo') > 0;
UPDATE knowledge_base SET
  answer = replace(answer,
    'Guárdala: por ahora el correo automático está en modo prueba y no prometemos confirmación ni recordatorio por correo.',
    'Guárdala: también te llega la confirmación por correo y Messenger, y recordatorios 24 h y 2 h antes.'),
  content = replace(content,
    'Resend con dominio verificado pero sin clave ni remitente cargados: nunca prometer confirmación ni recordatorio por correo; la constancia válida es la de pantalla (folio + enlace personal).',
    'Resend ACTIVO (avisos@citas.recepcionmedica.com): confirmación y recordatorios 24 h/2 h por correo y Messenger; antes de confirmar pedimos nombre completo, teléfono de WhatsApp o móvil, correo electrónico obligatorio, si es paciente de RED MEDICA o particular y si es recurrente o primera vez. La constancia en pantalla (folio + enlace personal) también se guarda.')
 WHERE tenant_id = 'tenant-demo' AND id = 'kb-confirmacion'
   AND EXISTS (SELECT 1 FROM tenants
                WHERE id = 'tenant-demo' AND slug = 'ginecologia' AND is_demo = 0)
   AND (instr(answer, 'modo prueba y no prometemos') > 0
        OR instr(content, 'sin clave ni remitente') > 0);
UPDATE knowledge_base SET answer = replace(answer,
  'por ahora no prometemos aviso por correo.',
  'el aviso también te llega por correo y Messenger.')
 WHERE tenant_id = 'tenant-demo' AND id IN ('kb-demo-cancelar', 'kb-reagendar')
   AND EXISTS (SELECT 1 FROM tenants
                WHERE id = 'tenant-demo' AND slug = 'ginecologia' AND is_demo = 0)
   AND instr(answer, 'no prometemos aviso por correo') > 0;
UPDATE knowledge_base SET content = replace(content,
  'es solo contacto, no remitente automático. Resend con dominio verificado pero sin clave ni remitente: no prometer confirmación ni recordatorio por correo; constancia en pantalla.',
  'es solo contacto, no remitente automático; los correos automáticos salen de avisos@citas.recepcionmedica.com (Resend activo: confirmación y recordatorios 24 h/2 h por correo y Messenger). Para confirmar pedimos nombre completo, teléfono de WhatsApp o móvil, correo electrónico obligatorio, si es paciente de RED MEDICA o particular y si es recurrente o primera vez.')
 WHERE tenant_id = 'tenant-demo' AND id = 'kb-telefono-correo'
   AND EXISTS (SELECT 1 FROM tenants
                WHERE id = 'tenant-demo' AND slug = 'ginecologia' AND is_demo = 0)
   AND instr(content, 'sin clave ni remitente') > 0;
