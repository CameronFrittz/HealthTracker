// Storage + actions for the HealthTracker API and MCP server.
// Storage is a Cloudflare D1 database bound to this Pages project as `DB`.
import {computeStats, diffStats} from './stats.js';

export const DEFAULT_TARGETS = {cal: 1450, eatback: 0.75, protein: 130, water: 96, sleep: 7.5, goal: 162, goal_date: '2026-11-26'};
export const MEALS = ['breakfast', 'lunch', 'dinner', 'snack', 'drink', 'supplement'];
const DAY_NUM = ['weight_lb', 'water_oz', 'miles', 'exercise_cal', 'sleep_hr', 'stretch', 'stretch_min'];
const DAY_TEXT = ['exercise', 'note'];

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
  // Columns added after launch.
  for (const sql of [`ALTER TABLE foods ADD COLUMN meal TEXT`, `ALTER TABLE days ADD COLUMN note TEXT`,
    `ALTER TABLE days ADD COLUMN stretch INTEGER`, `ALTER TABLE days ADD COLUMN stretch_min REAL`, `ALTER TABLE foods ADD COLUMN water_oz REAL`]) {
    try { await db.prepare(sql).run(); } catch { /* already there */ }
  }
  ready = true;
}

export const today = () => new Intl.DateTimeFormat('en-CA', {timeZone: 'America/Los_Angeles'}).format(new Date());
const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
const meal = (m) => {
  if (m == null || m === '') return null;
  const v = String(m).toLowerCase().trim();
  if (!MEALS.includes(v)) throw new Error(`meal must be one of ${MEALS.join(', ')}`);
  return v;
};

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

export async function getTargets(db) {
  const row = await db.prepare(`SELECT value FROM meta WHERE key = 'targets'`).first();
  return {...DEFAULT_TARGETS, ...(row ? JSON.parse(row.value) : {})};
}

async function rows(db) {
  const foods = (await db.prepare(`SELECT id, date, item, calories, protein_g, meal, water_oz FROM foods ORDER BY date, id`).all()).results;
  const days = (await db.prepare(`SELECT * FROM days ORDER BY date`).all()).results;
  return {foods, days};
}

export async function stats(db) {
  const [{foods, days}, targets] = await Promise.all([rows(db), getTargets(db)]);
  return {foods, days, targets, today: today(), stats: computeStats(foods, days, targets, today())};
}

export const allData = stats;

// Runs a write and reports what it unlocked.
async function withProgress(db, fn) {
  const before = (await stats(db)).stats;
  const out = await fn();
  const after = (await stats(db)).stats;
  return {...out, progress: {...diffStats(before, after), level: after.level, xp: after.xp,
    streaks: after.streaks, lost_lb: after.progress?.lost_lb, to_go_lb: after.progress?.to_go_lb}};
}

// ---- actions behind the MCP tools ----

// A drink's ounces also count toward that day's water total.
async function bumpWater(db, date, delta) {
  if (!delta) return;
  await db.prepare(`INSERT INTO days (date, water_oz) VALUES (?, ?)
      ON CONFLICT(date) DO UPDATE SET water_oz = MAX(0, COALESCE(water_oz, 0) + excluded.water_oz)`).bind(date, Math.max(0, delta)).run();
  if (delta < 0) await db.prepare(`UPDATE days SET water_oz = MAX(0, COALESCE(water_oz, 0) + ?) WHERE date = ?`).bind(delta, date).run();
}

async function insertFood(db, a) {
  const date = isDate(a.date) ? a.date : today();
  if (!a.item) throw new Error('item is required');
  const water = num(a.water_oz);
  const r = await db.prepare(`INSERT INTO foods (date, item, calories, protein_g, meal, water_oz) VALUES (?, ?, ?, ?, ?, ?) RETURNING id`)
    .bind(date, String(a.item), num(a.calories) ?? 0, num(a.protein_g) ?? 0, meal(a.meal), water).first();
  if (water) await bumpWater(db, date, water);
  return {id: r.id, date, item: a.item, calories: num(a.calories) ?? 0, protein_g: num(a.protein_g) ?? 0, meal: meal(a.meal), water_oz: water};
}

export const logFood = (db, a) => withProgress(db, async () => {
  const logged = await insertFood(db, a);
  return {logged, day: await daySummary(db, logged.date)};
});

export const logFoods = (db, a) => withProgress(db, async () => {
  if (!Array.isArray(a.items) || !a.items.length) throw new Error('items must be a non-empty list');
  const logged = [];
  for (const it of a.items) logged.push(await insertFood(db, {date: a.date, meal: a.meal, ...it}));
  const dates = [...new Set(logged.map((l) => l.date))];
  return {logged, days: await Promise.all(dates.map((d) => daySummary(db, d)))};
});

export const editFood = (db, a) => withProgress(db, async () => {
  const cur = await db.prepare(`SELECT * FROM foods WHERE id = ?`).bind(a.id).first();
  if (!cur) throw new Error(`No food entry with id ${a.id}`);
  const next = {
    date: isDate(a.date) ? a.date : cur.date,
    item: a.item ?? cur.item,
    calories: a.calories !== undefined ? num(a.calories) : cur.calories,
    protein_g: a.protein_g !== undefined ? num(a.protein_g) : cur.protein_g,
    meal: a.meal !== undefined ? meal(a.meal) : cur.meal,
    water_oz: a.water_oz !== undefined ? num(a.water_oz) : cur.water_oz,
  };
  await db.prepare(`UPDATE foods SET date = ?, item = ?, calories = ?, protein_g = ?, meal = ?, water_oz = ? WHERE id = ?`)
    .bind(next.date, next.item, next.calories ?? 0, next.protein_g ?? 0, next.meal, next.water_oz, a.id).run();
  if (a.adjust_day_water !== false) {
    if (next.date === cur.date) await bumpWater(db, cur.date, (next.water_oz || 0) - (cur.water_oz || 0));
    else { await bumpWater(db, cur.date, -(cur.water_oz || 0)); await bumpWater(db, next.date, next.water_oz || 0); }
  }
  return {updated: {id: a.id, ...next}, day: await daySummary(db, next.date)};
});

export const deleteFood = (db, a) => withProgress(db, async () => {
  const cur = await db.prepare(`SELECT * FROM foods WHERE id = ?`).bind(a.id).first();
  if (!cur) throw new Error(`No food entry with id ${a.id}`);
  await db.prepare(`DELETE FROM foods WHERE id = ?`).bind(a.id).run();
  if (cur.water_oz) await bumpWater(db, cur.date, -cur.water_oz);
  return {deleted: cur, day: await daySummary(db, cur.date)};
});

export const updateDay = (db, a) => withProgress(db, async () => {
  const date = isDate(a.date) ? a.date : today();
  const cur = (await db.prepare(`SELECT * FROM days WHERE date = ?`).bind(date).first()) || {date};
  const next = {...cur};
  for (const f of DAY_NUM) if (a[f] !== undefined) next[f] = num(a[f]);
  for (const f of DAY_TEXT) if (a[f] !== undefined) next[f] = a[f] === '' ? null : String(a[f]);
  if (a.add_water_oz !== undefined) next.water_oz = (num(cur.water_oz) ?? 0) + Number(a.add_water_oz);
  if (a.add_miles !== undefined) next.miles = Math.round(((num(cur.miles) ?? 0) + Number(a.add_miles)) * 100) / 100;
  if (a.add_exercise_cal !== undefined) next.exercise_cal = (num(cur.exercise_cal) ?? 0) + Number(a.add_exercise_cal);
  if (a.add_stretch !== undefined) next.stretch = (num(cur.stretch) ?? 0) + Number(a.add_stretch);
  if (a.add_stretch_min !== undefined) next.stretch_min = (num(cur.stretch_min) ?? 0) + Number(a.add_stretch_min);
  if (a.append_exercise) next.exercise = next.exercise ? `${next.exercise}; ${a.append_exercise}` : String(a.append_exercise);
  for (const f of a.clear || []) if ([...DAY_NUM, ...DAY_TEXT].includes(f)) next[f] = null;
  await db.prepare(`INSERT INTO days (date, weight_lb, water_oz, exercise, miles, exercise_cal, sleep_hr, note, stretch, stretch_min)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(date) DO UPDATE SET weight_lb = excluded.weight_lb, water_oz = excluded.water_oz, exercise = excluded.exercise,
        miles = excluded.miles, exercise_cal = excluded.exercise_cal, sleep_hr = excluded.sleep_hr, note = excluded.note,
        stretch = excluded.stretch, stretch_min = excluded.stretch_min`)
    .bind(date, next.weight_lb ?? null, next.water_oz ?? null, next.exercise ?? null, next.miles ?? null,
      next.exercise_cal ?? null, next.sleep_hr ?? null, next.note ?? null, next.stretch ?? null, next.stretch_min ?? null).run();
  return {day: await daySummary(db, date)};
});

export async function setTargets(db, a) {
  const cur = await getTargets(db);
  const next = {...cur};
  for (const k of ['cal', 'protein', 'water', 'sleep', 'goal']) if (a[k] !== undefined) next[k] = Number(a[k]);
  if (a.eatback_pct !== undefined) next.eatback = Number(a.eatback_pct) / 100;
  if (isDate(a.goal_date)) next.goal_date = a.goal_date;
  const changed = Object.fromEntries(Object.entries(next).filter(([k]) => DEFAULT_TARGETS[k] !== undefined && next[k] !== DEFAULT_TARGETS[k]));
  await db.prepare(`INSERT INTO meta (key, value) VALUES ('targets', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
    .bind(JSON.stringify(changed)).run();
  return {targets: next};
}

export async function daySummary(db, date) {
  date = isDate(date) ? date : today();
  const all = await stats(db);
  const foods = all.foods.filter((f) => f.date === date).map(({date: _, ...f}) => f);
  const d = all.days.find((r) => r.date === date) || {};
  const s = all.stats.days.find((r) => r.date === date) || {};
  const T = all.targets;
  const calories = foods.reduce((n, f) => n + (f.calories || 0), 0);
  const protein = foods.reduce((n, f) => n + (f.protein_g || 0), 0);
  const budget = Math.round(T.cal + T.eatback * (d.exercise_cal || 0));
  return {
    date, foods,
    totals: {calories, protein_g: protein, water_oz: d.water_oz ?? 0, sleep_hr: d.sleep_hr ?? null, weight_lb: d.weight_lb ?? null,
      miles: d.miles ?? 0, exercise_cal: d.exercise_cal ?? 0, exercise: d.exercise ?? null, note: d.note ?? null,
      stretch_sessions: d.stretch ?? 0, stretch_min: d.stretch_min ?? null,
      water_from_drinks_logged: foods.reduce((n, f) => n + (f.water_oz || 0), 0), took_vitamin: foods.some((f) => f.meal === 'supplement')},
    targets: {calorie_budget: budget, protein_g: T.protein, water_oz: T.water, sleep_hr: T.sleep},
    remaining: {calories: budget - calories, protein_g: Math.max(0, T.protein - protein), water_oz: Math.max(0, T.water - (d.water_oz || 0))},
    score: s.score ?? null, rank: s.rank ?? null, targets_hit: s.hit ?? null, day_xp: s.xp ?? 0,
  };
}

export async function history(db, a = {}) {
  const all = await stats(db);
  const from = isDate(a.from) ? a.from : '0000-00-00', to = isDate(a.to) ? a.to : '9999-99-99';
  const days = all.stats.days.filter((d) => d.date >= from && d.date <= to)
    .map(({date, calories, protein_g, water_oz, sleep_hr, weight_lb, miles, exercise_cal, stretch, budget, score, rank, hits}) =>
      ({date, calories, protein_g, water_oz, sleep_hr, weight_lb, miles, exercise_cal, stretch_sessions: stretch, budget, score, rank, targets_hit: hits}));
  return {days, progress: all.stats.progress, totals: all.stats.totals};
}

export async function progress(db) {
  const {stats: s} = await stats(db);
  return {
    level: s.level, xp: s.xp, xp_into_level: s.xp_into, xp_for_next_level: s.xp_for_next,
    streaks: s.streaks, best_streaks: s.best_streaks, last_7_days: s.last7, totals: s.totals, weight: s.progress,
    unlocked: s.achievements.filter((a) => a.unlocked).map((a) => `${a.icon} ${a.name}`),
    next_up: s.achievements.filter((a) => !a.unlocked).sort((x, y) => y.progress / y.goal - x.progress / x.goal).slice(0, 4)
      .map((a) => `${a.icon} ${a.name}: ${a.desc} (${Math.round(a.progress * 10) / 10}/${a.goal})`),
  };
}
