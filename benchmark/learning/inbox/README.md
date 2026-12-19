# Inbox del ciclo de aprendizaje

La revisión diaria de Inés deja aquí las candidatas del día en
`YYYY-MM-DD.json`: un arreglo JSON de registros SOLO con códigos
(categoría, severidad, banderas de contexto y códigos de acción de
`../types.ts`). **Jamás** texto crudo, nombres, teléfonos, correos,
folios ni PSID: la guarda de anonimización rechaza lo contaminado.

Procesar el día (desde la raíz del repo):

```bash
npm run learning:daily -- --date YYYY-MM-DD
```

La ingesta clasifica cada candidata (aceptada / duplicada /
pendiente de variaciones / rechazada), agrega las aceptadas al
registro, corre el examen permanente, escribe la bitácora en
`../daily-log/YYYY-MM-DD.md` y mueve el archivo a `processed/`.
Ver `docs/CICLO-APRENDIZAJE-INES.md`, sección 2.
