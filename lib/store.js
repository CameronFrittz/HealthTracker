// Shared storage + logic for the HealthTracker API and MCP server.
// Storage is a Cloudflare D1 database bound to this Pages project as `DB`.

export const TARGETS = {cal: 1450, eatback: 0.75, protein: 130, water: 96, sleep: 7.5, goal: 162, goalDate: '2026-11-26'};
const DAY_FIELDS = ['weight_lb', 'water_oz', 'exercise', 'miles', 'exercise_cal', 'sleep_hr'];

let ready = false;
export async function ensureSchema(db) {
  if (ready) return;
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS foods (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      date TEXT NOT NULL, item TEXT NOT NULL,
      calories REAL NOT NULL DEFAULT 0, protein_g REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')))`),
    db.prepare(`CREATE INDEX IF NOT EXISTS foods_date ON foods(date)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS days (
      date TEXT PRIMARY KEY, weight_lb REAL, water_oz REAL, exercise TEXT,
      miles REAL, exercise_cal REAL, sleep_hr REAL)`),
    db.prepare(`CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)`),
  ]);
  ready = true;
}

export const today = () => new Intl.DateTimeFormat('en-CA', {timeZone: 'America/Los_Angeles'}).format(new Date());
const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));

export async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// A token matches either the MCP_TOKEN secret set in Cloudflare, or the hash stored by /api/setup.
export async function checkToken(db, token, secret) {
  if (!token) return false;
  if (secret && token.length === secret.length) {
    const [x, y] = [new TextEncoder().encode(token), new TextEncoder().encode(secret)];
    let diff = 0; for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
    if (diff === 0) return true;
  }
  const row = await db.prepare(`SELECT value FROM meta WHERE key = 'token_hash'`).first();
  if (!row) return false;
  return row.value === (await sha256(token));
}

export async function allData(db) {
  const foods = (await db.prepare(`SELECT id, date, item, calories, protein_g FROM foods ORDER BY date, id`).all()).results;
  const days = (await db.prepare(`SELECT * FROM days ORDER BY date`).all()).results;
  return {foods, days, targets: TARGETS};
}

// ---- actions shared by MCP tools ----

export async function logFood(db, a) {
  const date = isDate(a.date) ? a.date : today();
  if (!a.item) throw new Error('item is required');
  const r = await db.prepare(`INSERT INTO foods (date, item, calories, protein_g) VALUES (?, ?, ?, ?) RETURNING id`)
    .bind(date, String(a.item), num(a.calories) ?? 0, num(a.protein_g) ?? 0).first();
  return {logged: {id: r.id, date, item: a.item, calories: num(a.calories) ?? 0, protein_g: num(a.protein_g) ?? 0}, day: await daySummary(db, date)};
}

export async function editFood(db, a) {
  const cur = await db.prepare(`SELECT * FROM foods WHERE id = ?`).bind(a.id).first();
  if (!cur) throw new Error(`No food entry with id ${a.id}`);
  const next = {
    date: isDate(a.date) ? a.date : cur.date,
    item: a.item ?? cur.item,
    calories: a.calories !== undefined ? num(a.calories) : cur.calories,
    protein_g: a.protein_g !== undefined ? num(a.protein_g) : cur.protein_g,
  };
  await db.prepare(`UPDATE foods SET date = ?, item = ?, calories = ?, protein_g = ? WHERE id = ?`)
    .bind(next.date, next.item, next.calories ?? 0, next.protein_g ?? 0, a.id).run();
  return {updated: {id: a.id, ...next}, day: await daySummary(db, next.date)};
}

export async function deleteFood(db, a) {
  const cur = await db.prepare(`SELECT * FROM foods WHERE id = ?`).bind(a.id).first();
  if (!cur) throw new Error(`No food entry with id ${a.id}`);
  await db.prepare(`DELETE FROM foods WHERE id = ?`).bind(a.id).run();
  return {deleted: cur, day: await daySummary(db, cur.date)};
}

export async function updateDay(db, a) {
  const date = isDate(a.date) ? a.date : today();
  const cur = (await db.prepare(`SELECT * FROM days WHERE date = ?`).bind(date).first()) || {date};
  const next = {...cur};
  for (const f of DAY_FIELDS) if (a[f] !== undefined) next[f] = f === 'exercise' ? (a[f] ?? null) : num(a[f]);
  if (a.add_water_oz !== undefined) next.water_oz = (num(cur.water_oz) ?? 0) + Number(a.add_water_oz);
  if (a.add_miles !== undefined) next.miles = (num(cur.miles) ?? 0) + Number(a.add_miles);
  if (a.add_exercise_cal !== undefined) next.exercise_cal = (num(cur.exercise_cal) ?? 0) + Number(a.add_exercise_cal);
  await db.prepare(`INSERT INTO days (date, weight_lb, water_oz, exercise, miles, exercise_cal, sleep_hr)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(date) DO UPDATE SET weight_lb = excluded.weight_lb, water_oz = excluded.water_oz, exercise = excluded.exercise,
        miles = excluded.miles, exercise_cal = excluded.exercise_cal, sleep_hr = excluded.sleep_hr`)
    .bind(date, next.weight_lb ?? null, next.water_oz ?? null, next.exercise ?? null, next.miles ?? null, next.exercise_cal ?? null, next.sleep_hr ?? null).run();
  return {day: await daySummary(db, date)};
}

export async function daySummary(db, date) {
  date = isDate(date) ? date : today();
  const foods = (await db.prepare(`SELECT id, item, calories, protein_g FROM foods WHERE date = ? ORDER BY id`).bind(date).all()).results;
  const d = (await db.prepare(`SELECT * FROM days WHERE date = ?`).bind(date).first()) || {};
  const calories = foods.reduce((s, f) => s + (f.calories || 0), 0);
  const protein = foods.reduce((s, f) => s + (f.protein_g || 0), 0);
  const budget = Math.round(TARGETS.cal + TARGETS.eatback * (d.exercise_cal || 0));
  return {
    date, foods,
    totals: {calories, protein_g: protein, water_oz: d.water_oz ?? 0, sleep_hr: d.sleep_hr ?? null,
      weight_lb: d.weight_lb ?? null, miles: d.miles ?? 0, exercise_cal: d.exercise_cal ?? 0, exercise: d.exercise ?? null},
    targets: {calorie_budget: budget, protein_g: TARGETS.protein, water_oz: TARGETS.water, sleep_hr: TARGETS.sleep},
    remaining: {calories: budget - calories, protein_g: Math.max(0, TARGETS.protein - protein), water_oz: Math.max(0, TARGETS.water - (d.water_oz || 0))},
  };
}

export async function history(db, a = {}) {
  const from = isDate(a.from) ? a.from : '0000-00-00', to = isDate(a.to) ? a.to : '9999-99-99';
  const rows = (await db.prepare(`
    SELECT d.date, COALESCE(f.cal, 0) AS calories, COALESCE(f.pro, 0) AS protein_g,
      dy.weight_lb, dy.water_oz, dy.miles, dy.exercise_cal, dy.sleep_hr
    FROM (SELECT date FROM foods UNION SELECT date FROM days) d
    LEFT JOIN (SELECT date, SUM(calories) cal, SUM(protein_g) pro FROM foods GROUP BY date) f ON f.date = d.date
    LEFT JOIN days dy ON dy.date = d.date
    WHERE d.date BETWEEN ? AND ? ORDER BY d.date`).bind(from, to).all()).results;
  const weights = rows.filter((r) => r.weight_lb != null);
  const start = weights[0]?.weight_lb ?? null, current = weights.at(-1)?.weight_lb ?? null;
  return {days: rows, progress: {start_weight: start, current_weight: current,
    lost_lb: start != null ? Math.round((start - current) * 10) / 10 : null,
    to_go_lb: current != null ? Math.max(0, Math.round((current - TARGETS.goal) * 10) / 10) : null,
    goal_lb: TARGETS.goal, goal_date: TARGETS.goalDate}};
}
