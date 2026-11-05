// Storage + actions for the HealthTracker API and MCP server.
// Storage is a Cloudflare D1 database bound to this Pages project as `DB`.
import {computeStats, diffStats, currentGoal, goalProgress, phaseFor, targetsOf, budgetFor, DEFAULT_DAILY, METRICS} from './stats.js';

export const MEALS = ['breakfast', 'lunch', 'dinner', 'snack', 'drink', 'supplement'];
export const GOAL_STATUS = ['planned', 'active', 'completed', 'missed', 'abandoned'];
const DAY_NUM = ['weight_lb', 'body_fat', 'water_oz', 'miles', 'exercise_cal', 'sleep_hr', 'stretch', 'stretch_min', 'lift', 'lift_min'];
const DAY_TEXT = ['exercise', 'note'];

// The first goal, created from the original single-goal settings when the goals table is new.
const FIRST_GOAL = {name: 'Thanksgiving Cut', reward: 'iPad Pro', reward_icon: '📱', deadline_label: 'Thanksgiving', metric: 'weight',
  start_date: '2026-11-03', end_date: '2026-11-26', target_value: 162, status: 'active'};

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
    db.prepare(`CREATE TABLE IF NOT EXISTS goals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL, reward TEXT, reward_icon TEXT, deadline_label TEXT,
      metric TEXT NOT NULL DEFAULT 'weight', start_date TEXT NOT NULL, end_date TEXT NOT NULL,
      start_value REAL, target_value REAL, targets TEXT, status TEXT NOT NULL DEFAULT 'planned',
      completed_on TEXT, notes TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')))`),
  ]);
  // Columns added after launch.
  for (const sql of [`ALTER TABLE foods ADD COLUMN meal TEXT`, `ALTER TABLE days ADD COLUMN note TEXT`,
    `ALTER TABLE days ADD COLUMN stretch INTEGER`, `ALTER TABLE days ADD COLUMN stretch_min REAL`, `ALTER TABLE foods ADD COLUMN water_oz REAL`,
    `ALTER TABLE days ADD COLUMN body_fat REAL`, `ALTER TABLE days ADD COLUMN lift INTEGER`, `ALTER TABLE days ADD COLUMN lift_min REAL`,
    `ALTER TABLE goals ADD COLUMN phases TEXT`]) {
    try { await db.prepare(sql).run(); } catch { /* already there */ }
  }
  // Move the original single goal (and any targets set for it) into the goals table.
  const n = await db.prepare(`SELECT COUNT(*) AS n FROM goals`).first();
  if (!n.n) {
    const old = await db.prepare(`SELECT value FROM meta WHERE key = 'targets'`).first();
    const o = old ? JSON.parse(old.value) : {};
    const t = {...DEFAULT_DAILY};
    for (const k of Object.keys(DEFAULT_DAILY)) if (o[k] !== undefined) t[k] = o[k];
    const g = {...FIRST_GOAL, target_value: o.goal ?? FIRST_GOAL.target_value, end_date: o.goal_date ?? FIRST_GOAL.end_date};
    await db.prepare(`INSERT INTO goals (name, reward, reward_icon, deadline_label, metric, start_date, end_date, target_value, targets, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(g.name, g.reward, g.reward_icon, g.deadline_label, g.metric, g.start_date, g.end_date, g.target_value, JSON.stringify(t), g.status).run();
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

const parseGoal = (g) => ({...g, targets: {...DEFAULT_DAILY, ...(g.targets ? JSON.parse(g.targets) : {})}, phases: g.phases ? JSON.parse(g.phases) : []});
async function loadGoals(db) {
  return (await db.prepare(`SELECT * FROM goals ORDER BY start_date, id`).all()).results.map(parseGoal);
}

// Daily targets of the current goal, in the flat shape the page and tools use.
export async function getTargets(db) {
  const g = currentGoal(await loadGoals(db), today());
  return {...targetsOf(g, today()), goal: g?.target_value ?? null, goal_date: g?.end_date ?? null};
}

async function rows(db) {
  const foods = (await db.prepare(`SELECT id, date, item, calories, protein_g, meal, water_oz FROM foods ORDER BY date, id`).all()).results;
  const days = (await db.prepare(`SELECT * FROM days ORDER BY date`).all()).results;
  return {foods, days};
}

export async function stats(db) {
  const [{foods, days}, goals] = await Promise.all([rows(db), loadGoals(db)]);
  const t = today();
  const s = computeStats(foods, days, goals, t);
  const goal = s.goals.find((g) => g.id === s.current_goal_id) || null;
  const targets = {...s.today_targets, goal: goal?.target_value ?? null, goal_date: goal?.end_date ?? null};
  return {foods, days, goals: s.goals, goal, targets, today: t, stats: s};
}

export const allData = stats;

const goalBrief = (g) => g && {id: g.id, name: g.name, reward: g.reward, end_date: g.end_date, ...g.progress};

// Runs a write and reports what it unlocked.
async function withProgress(db, fn) {
  const before = (await stats(db)).stats;
  const out = await fn();
  const all = await stats(db), after = all.stats;
  return {...out, progress: {...diffStats(before, after), level: after.level, xp: after.xp, streaks: after.streaks, goal: goalBrief(all.goal)}};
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
  const add = (field, by, round = 1) => { if (by !== undefined) next[field] = Math.round(((num(cur[field]) ?? 0) + Number(by)) * round) / round; };
  add('water_oz', a.add_water_oz); add('miles', a.add_miles, 100); add('exercise_cal', a.add_exercise_cal);
  add('stretch', a.add_stretch); add('stretch_min', a.add_stretch_min); add('lift', a.add_lift); add('lift_min', a.add_lift_min);
  if (a.append_exercise) next.exercise = next.exercise ? `${next.exercise}; ${a.append_exercise}` : String(a.append_exercise);
  for (const f of a.clear || []) if ([...DAY_NUM, ...DAY_TEXT].includes(f)) next[f] = null;
  const cols = ['weight_lb', 'body_fat', 'water_oz', 'exercise', 'miles', 'exercise_cal', 'sleep_hr', 'note', 'stretch', 'stretch_min', 'lift', 'lift_min'];
  await db.prepare(`INSERT INTO days (date, ${cols.join(', ')}) VALUES (?${', ?'.repeat(cols.length)})
      ON CONFLICT(date) DO UPDATE SET ${cols.map((c) => `${c} = excluded.${c}`).join(', ')}`)
    .bind(date, ...cols.map((c) => next[c] ?? null)).run();
  return {day: await daySummary(db, date)};
});

// ---- goals ----

function goalFields(a, base = {}) {
  const g = {...base};
  for (const k of ['name', 'reward', 'reward_icon', 'deadline_label', 'notes']) if (a[k] !== undefined) g[k] = a[k] === '' ? null : String(a[k]);
  if (a.metric !== undefined) { if (!METRICS[a.metric]) throw new Error(`metric must be one of ${Object.keys(METRICS).join(', ')}`); g.metric = a.metric; }
  for (const k of ['start_date', 'end_date']) if (a[k] !== undefined) { if (!isDate(a[k])) throw new Error(`${k} must be YYYY-MM-DD`); g[k] = a[k]; }
  if (a.target_value !== undefined) g.target_value = num(a.target_value);
  if (a.start_value !== undefined) g.start_value = num(a.start_value);
  if (a.status !== undefined) { if (!GOAL_STATUS.includes(a.status)) throw new Error(`status must be one of ${GOAL_STATUS.join(', ')}`); g.status = a.status; }
  const t = {...DEFAULT_DAILY, ...(base.targets || {})};
  if (a.daily_calories !== undefined) t.cal = Number(a.daily_calories);
  if (a.eatback_pct !== undefined) t.eatback = Number(a.eatback_pct) / 100;
  if (a.protein_g !== undefined) t.protein = Number(a.protein_g);
  if (a.water_oz !== undefined) t.water = Number(a.water_oz);
  if (a.sleep_hr !== undefined) t.sleep = Number(a.sleep_hr);
  if (a.workouts_per_week !== undefined) t.workouts = Number(a.workouts_per_week);
  if (a.rest_day_calories !== undefined) t.cal = Number(a.rest_day_calories);
  if (a.workout_day_calories !== undefined) t.workout_cal = a.workout_day_calories === null ? null : Number(a.workout_day_calories);
  if (a.phases !== undefined) {
    if (!Array.isArray(a.phases)) throw new Error('phases must be a list');
    g.phases = a.phases.map((p, i) => {
      if (!p.name || !isDate(p.start_date) || !isDate(p.end_date)) throw new Error(`phase ${i + 1} needs name, start_date and end_date`);
      if (p.end_date < p.start_date) throw new Error(`phase "${p.name}" ends before it starts`);
      return {name: String(p.name), start_date: p.start_date, end_date: p.end_date, rest_cal: num(p.rest_day_calories ?? p.rest_cal),
        workout_cal: num(p.workout_day_calories ?? p.workout_cal), protein: num(p.protein_g ?? p.protein), notes: p.notes ? String(p.notes) : null};
    }).sort((x, y) => x.start_date.localeCompare(y.start_date));
  }
  g.targets = t;
  return g;
}

async function saveGoal(db, g) {
  const vals = [g.name, g.reward ?? null, g.reward_icon ?? null, g.deadline_label ?? null, g.metric || 'weight', g.start_date, g.end_date,
    g.start_value ?? null, g.target_value ?? null, JSON.stringify(g.targets), g.status || 'planned', g.completed_on ?? null, g.notes ?? null,
    JSON.stringify(g.phases || [])];
  if (g.id) {
    await db.prepare(`UPDATE goals SET name = ?, reward = ?, reward_icon = ?, deadline_label = ?, metric = ?, start_date = ?, end_date = ?,
        start_value = ?, target_value = ?, targets = ?, status = ?, completed_on = ?, notes = ?, phases = ? WHERE id = ?`).bind(...vals, g.id).run();
    return g.id;
  }
  const r = await db.prepare(`INSERT INTO goals (name, reward, reward_icon, deadline_label, metric, start_date, end_date, start_value, target_value,
      targets, status, completed_on, notes, phases) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`).bind(...vals).first();
  return r.id;
}

export async function getGoals(db) {
  const all = await stats(db);
  return {current_goal_id: all.stats.current_goal_id, goals: all.goals.map((g) => ({...g}))};
}

export const createGoal = (db, a) => withProgress(db, async () => {
  if (!a.name || !a.end_date) throw new Error('name and end_date are required');
  const cur = await getTargets(db);
  const base = {targets: Object.fromEntries(Object.keys(DEFAULT_DAILY).map((k) => [k, cur[k]]))};
  const g = goalFields({start_date: today(), status: a.start_date && a.start_date > today() ? 'planned' : 'active', ...a}, base);
  if (g.end_date < g.start_date) throw new Error('end_date is before start_date');
  if (g.status === 'active') await db.prepare(`UPDATE goals SET status = 'completed', completed_on = ? WHERE status = 'active' AND end_date < ?`).bind(today(), g.start_date).run();
  const id = await saveGoal(db, g);
  return {created: (await getGoals(db)).goals.find((x) => x.id === id)};
});

export const updateGoal = (db, a) => withProgress(db, async () => {
  const goals = await loadGoals(db);
  const cur = a.id ? goals.find((g) => g.id === a.id) : currentGoal(goals, today());
  if (!cur) throw new Error(`No goal with id ${a.id}`);
  const g = goalFields(a, cur);
  if (['completed', 'missed', 'abandoned'].includes(g.status) && !GOAL_STATUS.slice(2).includes(cur.status)) g.completed_on = g.completed_on || today();
  await saveGoal(db, g);
  return {updated: (await getGoals(db)).goals.find((x) => x.id === g.id)};
});

// Removes a goal. Logged days and foods are never touched; only the quest itself goes.
export const deleteGoal = (db, a) => withProgress(db, async () => {
  const g = (await loadGoals(db)).find((x) => x.id === a.id);
  if (!g) throw new Error(`No goal with id ${a.id}`);
  await db.prepare(`DELETE FROM goals WHERE id = ?`).bind(a.id).run();
  return {deleted: {id: g.id, name: g.name, status: g.status}};
});

// Daily targets of a goal (the current one unless goal_id is given).
export async function setTargets(db, a) {
  const goals = await loadGoals(db);
  const g = a.goal_id ? goals.find((x) => x.id === a.goal_id) : currentGoal(goals, today());
  if (!g) throw new Error('No goal to set targets on');
  const next = goalFields({daily_calories: a.cal, eatback_pct: a.eatback_pct, protein_g: a.protein, water_oz: a.water, sleep_hr: a.sleep,
    target_value: a.goal, end_date: a.goal_date}, g);
  for (const k of Object.keys(next)) if (next[k] === undefined) delete next[k];
  if (a.goal === undefined) next.target_value = g.target_value;
  if (!isDate(a.goal_date)) next.end_date = g.end_date;
  await saveGoal(db, next);
  return {goal: next.name, targets: next.targets, target_value: next.target_value, end_date: next.end_date};
}

// ---- reads ----

export async function daySummary(db, date) {
  date = isDate(date) ? date : today();
  const all = await stats(db);
  const foods = all.foods.filter((f) => f.date === date).map(({date: _, ...f}) => f);
  const d = all.days.find((r) => r.date === date) || {};
  const s = all.stats.days.find((r) => r.date === date) || {};
  const T = s.targets || all.targets;
  const calories = foods.reduce((n, f) => n + (f.calories || 0), 0);
  const protein = foods.reduce((n, f) => n + (f.protein_g || 0), 0);
  const budget = s.budget ?? budgetFor(T, d);
  return {
    date, foods,
    totals: {calories, protein_g: protein, water_oz: d.water_oz ?? 0, sleep_hr: d.sleep_hr ?? null, weight_lb: d.weight_lb ?? null, body_fat: d.body_fat ?? null,
      miles: d.miles ?? 0, exercise_cal: d.exercise_cal ?? 0, exercise: d.exercise ?? null, note: d.note ?? null,
      stretch_sessions: d.stretch ?? 0, stretch_min: d.stretch_min ?? null, lift_sessions: d.lift ?? 0, lift_min: d.lift_min ?? null,
      water_from_drinks_logged: foods.reduce((n, f) => n + (f.water_oz || 0), 0), took_vitamin: foods.some((f) => f.meal === 'supplement')},
    targets: {calorie_budget: budget, rest_day_calories: T.cal, workout_day_calories: T.workout_cal, phase: T.phase, protein_g: T.protein, water_oz: T.water, sleep_hr: T.sleep},
    remaining: {calories: budget - calories, protein_g: Math.max(0, T.protein - protein), water_oz: Math.max(0, T.water - (d.water_oz || 0))},
    score: s.score ?? null, rank: s.rank ?? null, targets_hit: s.hit ?? null, day_xp: s.xp ?? 0,
    bonus_calories_from_exercise: budget - T.cal,
    week: (() => { const w = all.stats.weeks.find((x) => x.week_start === s.week); return w ? {week_start: w.week_start, workouts: w.workouts, target: w.target, hit: w.hit, bonus_calories: w.bonus_cal} : null; })(),
  };
}

export async function history(db, a = {}) {
  const all = await stats(db);
  const from = isDate(a.from) ? a.from : '0000-00-00', to = isDate(a.to) ? a.to : '9999-99-99';
  const days = all.stats.days.filter((d) => d.date >= from && d.date <= to)
    .map(({date, calories, protein_g, water_oz, sleep_hr, weight_lb, body_fat, miles, exercise_cal, stretch, lift, vitamin, budget, score, rank, hits}) =>
      ({date, calories, protein_g, water_oz, sleep_hr, weight_lb, body_fat, miles, exercise_cal, stretch_sessions: stretch, lift_sessions: lift,
        took_vitamin: vitamin > 0, budget, score, rank, targets_hit: hits}));
  return {days, goal: goalBrief(all.goal), totals: all.stats.totals};
}

export async function progress(db) {
  const all = await stats(db), s = all.stats;
  return {
    level: s.level, xp: s.xp, xp_into_level: s.xp_into, xp_for_next_level: s.xp_for_next,
    streaks: s.streaks, best_streaks: s.best_streaks, last_7_days: s.last7, totals: s.totals,
    this_week: (({days, ...w}) => w)(s.this_week), weekly_workout_streak: s.streaks.weekly_workouts, today_targets: s.today_targets,
    current_goal: goalBrief(all.goal),
    other_goals: all.goals.filter((g) => g.id !== all.goal?.id).map((g) => ({id: g.id, name: g.name, status: g.status, start_date: g.start_date, end_date: g.end_date, reached: g.progress.reached})),
    unlocked: s.achievements.filter((a) => a.unlocked).map((a) => `${a.icon} ${a.name}`),
    next_up: s.achievements.filter((a) => !a.unlocked).sort((x, y) => y.progress / y.goal - x.progress / x.goal).slice(0, 4)
      .map((a) => `${a.icon} ${a.name}: ${a.desc} (${Math.round(a.progress * 100) / 100}/${a.goal})`),
  };
}

export {goalProgress};
