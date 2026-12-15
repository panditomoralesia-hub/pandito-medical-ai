// Recepcion Medica — flip demo -> production SOLO por PATCH de settings.
// Uso: pasar TODO este archivo como `code` a cloudflare execute.
// No despliega código/assets, no toca D1/R2/dominios/cron y no lee ni
// devuelve valores de secretos: todo binding no-plain_text se hereda con
// { type: "inherit", version_id: "latest" }.
//
// Puertas externas que este script NO puede probar y deben estar confirmadas
// antes de ejecutarlo: admin real con login probado, ADMIN_SETUP_TOKEN ya
// borrado, cola vieja accionable 0/0/0, ai-settings.enabled=false durante el
// flip, ambos Zaps publicados y Pandito presente aprobando la tarjeta.
async () => {
  const SCRIPT = "pandito-medical-ai";
  const BASE = `/accounts/${accountId}/workers/scripts/${SCRIPT}`;
  const OVERRIDES = {
    APP_ENV: "production",
    DEMO_MODE: "false",
    APP_BASE_URL: "https://app.recepcionmedica.com",
  };
  const REQUIRED_SECRETS = [
    "SESSION_SECRET",
    "DEEPSEEK_API_KEY",
    "META_PAGE_ACCESS_TOKEN",
    "META_VERIFY_TOKEN",
    "META_APP_SECRET",
    "ZAPIER_BRIDGE_SECRET",
    "ZAPIER_OUTBOUND_WEBHOOK_URL",
    "MESSENGER_TEST_PSID",
    "TURNSTILE_SECRET_KEY",
    "GOOGLE_CLIENT_ID",
    "GOOGLE_CLIENT_SECRET",
    "GOOGLE_REDIRECT_URI",
    "TOKEN_ENCRYPTION_KEY",
  ];
  const COPY_FIELDS = [
    "compatibility_date",
    "compatibility_flags",
    "observability",
    "limits",
    "placement",
    "tags",
    "tail_consumers",
    "usage_model",
    "logpush",
    "cache_options",
  ];

  const fail = (msg) => {
    throw new Error(`flip abortado sin escribir: ${msg}`);
  };
  const getSettings = async () =>
    (await cloudflare.request({ method: "GET", path: `${BASE}/settings` })).result;
  const getSchedules = async () =>
    (await cloudflare.request({ method: "GET", path: `${BASE}/schedules` })).result;

  const plainMap = (settings) => {
    const map = new Map();
    for (const b of settings.bindings || []) {
      if (b.type === "plain_text") map.set(b.name, b.text);
    }
    return map;
  };
  const bindingShape = (settings) =>
    (settings.bindings || []).map((b) => `${b.name}:${b.type}`).sort();
  const fingerprint = (settings, schedules) =>
    JSON.stringify({
      bindings: (settings.bindings || [])
        .map((b) => [b.name, b.type, b.type === "plain_text" ? b.text : null])
        .sort(),
      copy: COPY_FIELDS.map((f) => [f, settings[f] ?? null]),
      schedules: (schedules?.schedules || schedules || []).map((s) => s.cron || s).sort(),
    });

  const validate = (settings, schedules, phase) => {
    if (!settings || !Array.isArray(settings.bindings)) fail(`${phase}: settings sin bindings`);
    const names = settings.bindings.map((b) => b.name);
    if (new Set(names).size !== names.length) fail(`${phase}: bindings duplicados`);
    const byName = new Map(settings.bindings.map((b) => [b.name, b]));

    const db = byName.get("DB");
    if (!db || db.type !== "d1" || db.database_id !== "3773463c-0969-4e66-8d8c-13d1cd2dba64")
      fail(`${phase}: binding DB no es la D1 esperada`);
    const media = byName.get("MEDIA");
    if (!media || media.type !== "r2_bucket" || media.bucket_name !== "pandito-medical-ai-media")
      fail(`${phase}: binding MEDIA no es el R2 esperado`);
    const assets = byName.get("ASSETS");
    if (!assets || assets.type !== "assets") fail(`${phase}: falta binding ASSETS`);

    const plain = plainMap(settings);
    if (plain.get("TIMEZONE") !== "America/Mexico_City") fail(`${phase}: TIMEZONE inesperada`);
    if (plain.get("META_PAGE_ID") !== "1121622451045438") fail(`${phase}: META_PAGE_ID inesperada`);
    if (!plain.get("TURNSTILE_SITE_KEY")) fail(`${phase}: falta TURNSTILE_SITE_KEY plain_text`);

    for (const name of REQUIRED_SECRETS) {
      const b = byName.get(name);
      if (!b) fail(`${phase}: falta secreto ${name}`);
      if (b.type !== "secret_text" && b.type !== "secret_key")
        fail(`${phase}: ${name} no es secreto (tipo ${b.type})`);
    }
    if (byName.has("ADMIN_SETUP_TOKEN"))
      fail(`${phase}: ADMIN_SETUP_TOKEN sigue presente; borrarlo tras crear/probar admin`);

    const crons = (schedules?.schedules || schedules || []).map((s) => s.cron || s).sort();
    if (crons.length !== 1 || crons[0] !== "*/15 * * * *")
      fail(`${phase}: schedules inesperados ${JSON.stringify(crons)}`);
    return { byName, plain, crons };
  };

  const summary = (settings, schedules, extra = {}) => {
    const plain = plainMap(settings);
    return {
      ok: true,
      script: SCRIPT,
      appEnv: plain.get("APP_ENV") || null,
      demoMode: plain.get("DEMO_MODE") || null,
      appBaseUrl: plain.get("APP_BASE_URL") || null,
      bindingCount: (settings.bindings || []).length,
      secretNames: (settings.bindings || [])
        .filter((b) => b.type === "secret_text" || b.type === "secret_key")
        .map((b) => b.name)
        .sort(),
      schedules: (schedules?.schedules || schedules || []).map((s) => s.cron || s).sort(),
      ...extra,
    };
  };

  const before = await getSettings();
  const schedulesBefore = await getSchedules();
  const { plain } = validate(before, schedulesBefore, "antes");
  const env = plain.get("APP_ENV");
  const demo = plain.get("DEMO_MODE");
  if (env === "production" && demo === "false") {
    if (plain.get("APP_BASE_URL") !== OVERRIDES.APP_BASE_URL)
      fail("ya production pero APP_BASE_URL inesperada");
    return summary(before, schedulesBefore, { alreadyProduction: true, patched: false });
  }
  if (!(env === "demo" && demo === "true"))
    fail(`estado contradictorio APP_ENV=${env} DEMO_MODE=${demo}`);

  const bindings = before.bindings.map((b) =>
    b.type === "plain_text"
      ? { name: b.name, type: "plain_text", text: OVERRIDES[b.name] ?? b.text }
      : { name: b.name, type: "inherit", version_id: "latest" }
  );
  // APP_BASE_URL debe existir como plain_text para poder fijarla; si no
  // existiera, añadirla explícita en vez de perderla.
  if (!bindings.some((b) => b.name === "APP_BASE_URL"))
    bindings.push({ name: "APP_BASE_URL", type: "plain_text", text: OVERRIDES.APP_BASE_URL });

  const settingsBody = { bindings };
  for (const field of COPY_FIELDS) {
    if (before[field] !== undefined) settingsBody[field] = before[field];
  }
  settingsBody.annotations = {
    ...(before.annotations?.["workers/tag"]
      ? { "workers/tag": before.annotations["workers/tag"] }
      : {}),
    "workers/message": "Recepcion Medica production flip (test-only)",
  };

  // Releer justo antes de escribir: si algo cambió (deploy concurrente,
  // secreto nuevo, schedule distinto), abortar y revalidar desde cero.
  const reread = await getSettings();
  const schedulesReread = await getSchedules();
  validate(reread, schedulesReread, "relectura");
  if (fingerprint(before, schedulesBefore) !== fingerprint(reread, schedulesReread))
    fail("settings cambiaron entre lectura y PATCH; revalidar");

  const form = new FormData();
  form.append(
    "settings",
    new Blob([JSON.stringify(settingsBody)], { type: "application/json" })
  );

  let patchError = null;
  try {
    await cloudflare.request({ method: "PATCH", path: `${BASE}/settings`, body: form });
  } catch (err) {
    // Resultado desconocido: NO reintentar a ciegas. Releer y reportar.
    patchError = String(err?.message || err);
  }

  const after = await getSettings();
  const schedulesAfter = await getSchedules();
  const { plain: plainAfter } = validate(after, schedulesAfter, "después");
  const shapeBefore = bindingShape(before);
  const shapeAfter = bindingShape(after);
  const sameShape = JSON.stringify(shapeBefore) === JSON.stringify(shapeAfter);
  const flipped =
    plainAfter.get("APP_ENV") === "production" &&
    plainAfter.get("DEMO_MODE") === "false" &&
    plainAfter.get("APP_BASE_URL") === OVERRIDES.APP_BASE_URL;

  if (patchError) {
    return summary(after, schedulesAfter, {
      ok: false,
      patched: flipped,
      unknownOutcome: true,
      patchError,
      sameBindingShape: sameShape,
      note: "No reintentar sin revisar settings/health: el PATCH pudo aplicar.",
    });
  }
  if (!flipped || !sameShape) {
    return summary(after, schedulesAfter, {
      ok: false,
      patched: true,
      flipped,
      sameBindingShape: sameShape,
      note: "PATCH respondió pero la verificación posterior no cuadra; revisar antes de encender IA.",
    });
  }
  return summary(after, schedulesAfter, { patched: true, flipped: true, sameBindingShape: true });
}
