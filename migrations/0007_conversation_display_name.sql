-- Nombre de perfil de Messenger por conversación (2026-12-17):
-- la bandeja del panel mostraba «Contacto» en todo hilo sin ficha de
-- paciente (solo se enlaza patient_id al agendar), aunque Zernio sí
-- manda sender.name / participantName en el webhook. Se guarda aquí
-- SOLO para mostrar; nunca es identidad para agendar (eso sigue
-- exigiendo nombre completo validado en ficha/intake).
ALTER TABLE conversations ADD COLUMN display_name TEXT;
