// The game layer: per-day scores and ranks, XP and levels, streaks, achievements, and goal progress.
// Pure functions over the raw rows, shared by /api/data (the page) and the MCP tools.
// XP, streaks and achievements are lifetime; each goal (a "main quest") has its own dates, target and daily targets.

export const addDays = (iso, n) => {
  const d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

export const DEFAULT_DAILY = {cal: 1450, workout_cal: null, eatback: 0.75, protein: 130, water: 96, sleep: 7.5, workouts: 3};

// A goal can be split into phases, each with its own rest-day and workout-day calories (and optionally protein).
export const phaseFor = (g, date) => (g?.phases || []).find((p) => p.start_date <= date && date <= p.end_date) || null;
export function targetsOf(g, date) {
  const t = {...DEFAULT_DAILY, ...(g?.targets || {})};
  const p = phaseFor(g, date);
  if (!p) return {...t, phase: null};
  return {...t, cal: p.rest_cal ?? t.cal, workout_cal: p.workout_cal ?? t.workout_cal, protein: p.protein ?? t.protein, phase: p.name};
}
// Calorie budget: the workout-day number on workout days when one is set, otherwise rest calories plus a share of what was burned.
export const budgetFor = (T, d) => Math.round(T.workout_cal != null ? ((d.miles || 0) > 0 || (d.lift || 0) > 0 || (d.exercise_cal || 0) > 0 ? T.workout_cal : T.cal)
  : T.cal + T.eatback * (d.exercise_cal || 0));

// Weeks run Monday to Sunday.
export const weekOf = (iso) => { const d = new Date(iso + 'T12:00:00Z'); return addDays(iso, -((d.getUTCDay() + 6) % 7)); };
export const isWorkout = (d) => (d.miles || 0) > 0 || (d.lift || 0) > 0 || (d.exercise_cal || 0) > 0;
export const METRICS = {weight: {field: 'weight_lb', unit: 'lb', label: 'Weight'}, body_fat: {field: 'body_fat', unit: '%', label: 'Body fat'}};

export const rankFor = (score, perfect, logged) =>
  !logged ? null : perfect ? 'S' : score >= 85 ? 'A' : score >= 70 ? 'B' : score >= 50 ? 'C' : 'D';

// The goal shown on the page: the active one, else the next planned one, else the most recent.
export function currentGoal(goals, today) {
  const active = goals.filter((g) => g.status === 'active').sort((a, b) => b.start_date.localeCompare(a.start_date));
  if (active.length) return active.find((g) => g.start_date <= today) || active.at(-1);
  const planned = goals.filter((g) => g.status === 'planned').sort((a, b) => a.start_date.localeCompare(b.start_date));
  if (planned.length) return planned[0];
  return [...goals].sort((a, b) => b.end_date.localeCompare(a.end_date))[0] || null;
}

// Achievements: `val(c)` reads the running counters after each day; the first day it reaches `goal` is the unlock day.
const ACH = [
  {id: 'first_bite', icon: '🍽️', name: 'First Bite', desc: 'Log your first food', xp: 50, goal: 1, val: (c) => c.foods},
  {id: 'fifty_logs', icon: '📒', name: 'Data Nerd', desc: 'Log 50 foods and drinks', xp: 200, goal: 50, val: (c) => c.foods},
  {id: 'two_fifty_logs', icon: '🗂️', name: 'Archivist', desc: 'Log 250 foods and drinks', xp: 400, goal: 250, val: (c) => c.foods},
  {id: 'hydro', icon: '💧', name: 'Hydro Homie', desc: 'Hit your water target', xp: 75, goal: 1, val: (c) => c.waterDays},
  {id: 'aquaman', icon: '🌊', name: 'Aquaman', desc: 'Hit water on 5 days', xp: 150, goal: 5, val: (c) => c.waterDays},
  {id: 'protein', icon: '💪', name: 'Protein Beast', desc: 'Hit your protein target', xp: 75, goal: 1, val: (c) => c.proteinDays},
  {id: 'swole', icon: '🦍', name: 'Swole Patrol', desc: 'Hit protein on 5 days', xp: 150, goal: 5, val: (c) => c.proteinDays},
  {id: 'disciplined', icon: '🎯', name: 'Disciplined', desc: '3 days in a row under budget', xp: 100, goal: 3, val: (c) => c.bestBudgetRun},
  {id: 'locked_in', icon: '🔒', name: 'Locked In', desc: '7 days in a row under budget', xp: 250, goal: 7, val: (c) => c.bestBudgetRun},
  {id: 'well_rested', icon: '😴', name: 'Well Rested', desc: 'Sleep target on 5 nights', xp: 100, goal: 5, val: (c) => c.sleepDays},
  {id: 'clean_run', icon: '⭐', name: 'Clean Run', desc: 'Hit all 4 targets in one day', xp: 200, goal: 1, val: (c) => c.perfectDays},
  {id: 'hat_trick', icon: '👑', name: 'Hat Trick', desc: '3 perfect days', xp: 300, goal: 3, val: (c) => c.perfectDays},
  {id: 'bendy', icon: '🧘', name: 'Bendy', desc: 'Do your first stretch or yoga session', xp: 50, goal: 1, val: (c) => c.stretches},
  {id: 'flow_state', icon: '🌀', name: 'Flow State', desc: 'Stretch 3 days in a row', xp: 100, goal: 3, val: (c) => c.bestStretchRun},
  {id: 'zen_mode', icon: '🪷', name: 'Zen Mode', desc: '10 stretch or yoga sessions', xp: 200, goal: 10, val: (c) => c.stretches},
  {id: 'pick_things_up', icon: '🏋️', name: 'Pick Things Up', desc: 'Log your first lifting session', xp: 50, goal: 1, val: (c) => c.lifts},
  {id: 'gym_rat', icon: '🐀', name: 'Gym Rat', desc: '10 lifting sessions', xp: 200, goal: 10, val: (c) => c.lifts},
  {id: 'iron_temple', icon: '🏛️', name: 'Iron Temple', desc: '50 lifting sessions', xp: 500, goal: 50, val: (c) => c.lifts},
  {id: 'daily_dose', icon: '💊', name: 'Daily Dose', desc: 'Take your multivitamin 3 days in a row', xp: 75, goal: 3, val: (c) => c.bestVitRun},
  {id: 'fully_supplemented', icon: '🧬', name: 'Fully Supplemented', desc: 'Take your multivitamin 7 days in a row', xp: 150, goal: 7, val: (c) => c.bestVitRun},
  {id: 'three_peat', icon: '📅', name: 'Three-Peat', desc: 'Hit your weekly workout target', xp: 100, goal: 1, val: (c) => c.weeksHit},
  {id: 'overachiever', icon: '🚄', name: 'Overachiever', desc: 'Work out 5 times in one week', xp: 150, goal: 5, val: (c) => c.bestWeekCount},
  {id: 'consistent', icon: '🧱', name: 'Consistent', desc: 'Hit your workout target 4 weeks in a row', xp: 300, goal: 4, val: (c) => c.bestWeekRun},
  {id: 'machine', icon: '🤖', name: 'The Machine', desc: 'Hit your workout target 12 weeks in a row', xp: 700, goal: 12, val: (c) => c.bestWeekRun},
  {id: 'off_couch', icon: '👟', name: 'Off the Couch', desc: 'Log your first run', xp: 50, goal: 1, val: (c) => c.runs},
  {id: 'ten_down', icon: '🏃', name: 'Ten Down', desc: 'Run 10 total miles', xp: 150, goal: 10, val: (c) => c.miles},
  {id: 'marathon', icon: '🏅', name: 'Marathoner (Slowly)', desc: 'Run 26.2 total miles', xp: 300, goal: 26.2, val: (c) => c.miles},
  {id: 'hundred_miles', icon: '🛣️', name: 'Century', desc: 'Run 100 total miles', xp: 600, goal: 100, val: (c) => c.miles},
  {id: 'week_warrior', icon: '🔥', name: 'Week Warrior', desc: 'Log food 7 days straight', xp: 150, goal: 7, val: (c) => c.bestLogRun},
  {id: 'unbreakable', icon: '⚡', name: 'Unbreakable', desc: 'Log food 14 days straight', xp: 300, goal: 14, val: (c) => c.bestLogRun},
  {id: 'monk_mode', icon: '🗿', name: 'Monk Mode', desc: 'Log food 30 days straight', xp: 600, goal: 30, val: (c) => c.bestLogRun},
  {id: 'scale_regular', icon: '⚖️', name: 'Scale Regular', desc: 'Weigh in 7 times', xp: 100, goal: 7, val: (c) => c.weighins},
  {id: 'quarter_way', icon: '📉', name: 'Quarter Way', desc: 'Get 25% of the way to a goal', xp: 150, goal: 0.25, val: (c) => c.bestPct},
  {id: 'halfway', icon: '🔻', name: 'Halfway There', desc: 'Get 50% of the way to a goal', xp: 200, goal: 0.5, val: (c) => c.bestPct},
  {id: 'final_stretch', icon: '🚀', name: 'Final Stretch', desc: 'Get 75% of the way to a goal', xp: 250, goal: 0.75, val: (c) => c.bestPct},
  {id: 'mission_complete', icon: '🏆', name: 'Mission Complete', desc: 'Reach a goal’s target', xp: 1000, goal: 1, val: (c) => c.goalsReached},
  {id: 'double_tap', icon: '🎖️', name: 'Double Tap', desc: 'Reach two goals', xp: 1000, goal: 2, val: (c) => c.goalsReached},
];

function levelFor(xp) {
  let level = 1, need = 400, floor = 0;
  while (xp >= floor + need) { floor += need; level += 1; need = 400 + 100 * (level - 1); }
  return {level, xp_into: xp - floor, xp_for_next: need};
}

const blank = (date) => ({date, foods: 0, calories: 0, protein_g: 0, water_oz: null, weight_lb: null, body_fat: null, miles: null, exercise_cal: null,
  sleep_hr: null, stretch: 0, lift: 0, vitamin: 0});

// How far a goal has come, from its starting value toward its target, using readings up to `upTo`.
export function goalProgress(g, list, today) {
  const m = METRICS[g.metric] || METRICS.weight;
  const upTo = g.end_date < today ? g.end_date : today;
  const inRange = list.filter((d) => d[m.field] != null && d.date >= g.start_date && d.date <= upTo);
  const before = list.filter((d) => d[m.field] != null && d.date < g.start_date).at(-1);
  const start = g.start_value ?? inRange[0]?.[m.field] ?? before?.[m.field] ?? null;
  const current = inRange.at(-1)?.[m.field] ?? (start != null ? start : null);
  const target = g.target_value;
  const daysLeft = Math.max(0, Math.round((Date.parse(g.end_date) - Date.parse(today)) / 864e5));
  const totalDays = Math.max(1, Math.round((Date.parse(g.end_date) - Date.parse(g.start_date)) / 864e5));
  const daysIn = Math.min(totalDays, Math.max(0, Math.round((Date.parse(today) - Date.parse(g.start_date)) / 864e5)));
  const out = {metric: g.metric || 'weight', unit: m.unit, start, current, target, days_left: daysLeft, total_days: totalDays, days_in: daysIn,
    readings: inRange.length, change: null, to_go: null, pct: 0, reached: false, direction: null, needed_per_week: null, trend: null};
  if (start == null || target == null) return out;
  const dir = target < start ? -1 : 1;
  out.direction = dir < 0 ? 'down' : 'up';
  out.change = Math.round((current - start) * 10) / 10;
  out.reached = dir < 0 ? current <= target : current >= target;
  out.to_go = out.reached ? 0 : Math.round(Math.abs(target - current) * 10) / 10;
  out.pct = start === target ? 1 : Math.max(0, Math.min(1, (current - start) / (target - start)));
  out.needed_per_week = !out.reached && daysLeft ? Math.round((out.to_go / daysLeft) * 7 * 10) / 10 : null;
  if (inRange.length >= 2) {
    const x0 = Date.parse(inRange[0].date), n = inRange.length;
    const xs = inRange.map((d) => (Date.parse(d.date) - x0) / 864e5), ys = inRange.map((d) => d[m.field]);
    const mx = xs.reduce((a, b) => a + b) / n, my = ys.reduce((a, b) => a + b) / n;
    const den = xs.reduce((s, x) => s + (x - mx) ** 2, 0);
    if (den > 0) {
      const slope = xs.reduce((s, x, i) => s + (x - mx) * (ys[i] - my), 0) / den;
      out.trend = {per_week: Math.round(slope * 7 * 10) / 10};
      if (Math.sign(slope) === dir && !out.reached) {
        const at = my + slope * ((Date.parse(today) - x0) / 864e5 - mx);
        out.trend.projected_date = addDays(today, Math.max(0, Math.ceil((target - at) / slope)));
      }
    }
  }
  return out;
}

export function computeStats(foods, days, goals, today) {
  const cur = currentGoal(goals, today);
  const goalOn = (date) => goals.filter((x) => x.start_date <= date && date <= x.end_date && x.status !== 'abandoned').sort((a, b) => b.start_date.localeCompare(a.start_date))[0] || cur;
  const targetsFor = (date) => targetsOf(goalOn(date), date);

  const byDate = new Map();
  const get = (d) => { if (!byDate.has(d)) byDate.set(d, blank(d)); return byDate.get(d); };
  for (const f of foods) { const g = get(f.date); g.foods += 1; g.calories += f.calories || 0; g.protein_g += f.protein_g || 0; if (f.meal === 'supplement') g.vitamin += 1; }
  for (const d of days) {
    const g = get(d.date);
    for (const k of ['water_oz', 'weight_lb', 'body_fat', 'miles', 'exercise_cal', 'sleep_hr', 'stretch', 'lift']) if (d[k] != null) g[k] = d[k];
  }
  const keys = [...byDate.keys()].sort();
  const goalOut = (list) => goals.map((g) => ({...g, progress: goalProgress(g, list, today)}));
  if (!keys.length) {
    return {days: [], xp: 0, ...levelFor(0), streaks: {}, best_streaks: {}, last7: {}, totals: {},
      achievements: ACH.map(({val, ...a}) => ({...a, unlocked: false, progress: 0})), goals: goalOut([]), current_goal_id: cur?.id ?? null,
      today_targets: targetsOf(cur, today), weeks: [], this_week: {week_start: weekOf(today), workouts: 0, target: 3, hit: false, bonus_cal: 0, days: []}};
  }

  const end = keys.at(-1) > today ? keys.at(-1) : today;
  const list = [];
  for (let d = keys[0]; d <= end; d = addDays(d, 1)) list.push(byDate.get(d) || blank(d));

  const c = {foods: 0, waterDays: 0, proteinDays: 0, sleepDays: 0, perfectDays: 0, runs: 0, miles: 0, weighins: 0, stretches: 0, lifts: 0,
    stretchRun: 0, bestStretchRun: 0, vitRun: 0, bestVitRun: 0, budgetRun: 0, bestBudgetRun: 0, logRun: 0, bestLogRun: 0, bestPct: 0, goalsReached: 0,
    weeksHit: 0, weekRun: 0, bestWeekRun: 0, bestWeekCount: 0};
  const weekCount = {}, weekHit = new Set();
  const reachedGoals = new Set();
  const unlockedOn = {};
  let xp = 0;

  for (let i = 0; i < list.length; i++) {
    const day = list[i], T = targetsFor(day.date);
    const budget = budgetFor(T, day);
    const logged = day.foods > 0 || day.water_oz != null || day.weight_lb != null || day.body_fat != null || day.sleep_hr != null ||
      day.miles != null || day.stretch > 0 || day.lift > 0;
    const hit = {
      calories: day.calories > 0 && day.calories <= budget,
      protein: day.protein_g >= T.protein,
      water: (day.water_oz || 0) >= T.water,
      sleep: (day.sleep_hr || 0) >= T.sleep,
    };
    const calScore = day.calories <= 0 ? 0 : day.calories <= budget ? 1 : Math.max(0, 1 - (day.calories - budget) / 500);
    const score = Math.round(100 * (0.3 * calScore + 0.3 * Math.min(1, day.protein_g / T.protein) +
      0.2 * Math.min(1, (day.water_oz || 0) / T.water) + 0.2 * Math.min(1, (day.sleep_hr || 0) / T.sleep)));
    const hits = Object.values(hit).filter(Boolean).length;
    const perfect = hits === 4;
    const dayXp = Math.min(100, day.foods * 10) + 50 * hits + (perfect ? 100 : 0) + (day.weight_lb != null ? 25 : 0) +
      Math.round((day.miles || 0) * 20) + 20 * Math.min(2, day.stretch || 0) + 30 * Math.min(2, day.lift || 0) + (day.vitamin > 0 ? 10 : 0);

    // Weekly workouts: +150 XP the day the target is hit, +50 for each workout after it.
    const wk = weekOf(day.date), workout = isWorkout(day);
    let weekXp = 0;
    if (workout) {
      weekCount[wk] = (weekCount[wk] || 0) + 1;
      const n = weekCount[wk], target = T.workouts || 3;
      c.bestWeekCount = Math.max(c.bestWeekCount, n);
      if (n === target) {
        weekXp = 150; weekHit.add(wk); c.weeksHit += 1;
        c.weekRun = weekHit.has(addDays(wk, -7)) ? c.weekRun + 1 : 1;
        c.bestWeekRun = Math.max(c.bestWeekRun, c.weekRun);
      } else if (n > target) weekXp = 50;
    }
    const bonusCal = budget - T.cal;
    Object.assign(day, {budget, bonus_cal: bonusCal, targets: T, logged, hit, hits, perfect, workout, week: wk, score: logged ? score : null,
      rank: rankFor(score, perfect, logged), xp: dayXp + weekXp});
    xp += dayXp + weekXp;

    c.foods += day.foods;
    if (hit.water) c.waterDays += 1;
    if (hit.protein) c.proteinDays += 1;
    if (hit.sleep) c.sleepDays += 1;
    if (perfect) c.perfectDays += 1;
    if ((day.miles || 0) > 0) { c.runs += 1; c.miles += day.miles; }
    c.stretches += day.stretch || 0;
    c.lifts += day.lift || 0;
    if (day.weight_lb != null) c.weighins += 1;
    // A day that is still in progress (today) doesn't break a run until it's over.
    const isToday = day.date === today;
    const run = (k, ok) => { if (ok) c[k] += 1; else if (!isToday) c[k] = 0; };
    run('budgetRun', hit.calories); run('logRun', day.foods > 0); run('stretchRun', day.stretch > 0); run('vitRun', day.vitamin > 0);
    c.bestBudgetRun = Math.max(c.bestBudgetRun, c.budgetRun);
    c.bestLogRun = Math.max(c.bestLogRun, c.logRun);
    c.bestStretchRun = Math.max(c.bestStretchRun, c.stretchRun);
    c.bestVitRun = Math.max(c.bestVitRun, c.vitRun);
    // Goal milestones, measured with readings up to this day.
    for (const g of goals) {
      if (g.start_date > day.date || g.status === 'abandoned') continue;
      const p = goalProgress(g, list.slice(0, i + 1), day.date);
      c.bestPct = Math.max(c.bestPct, p.pct);
      if (p.reached && !reachedGoals.has(g.id)) { reachedGoals.add(g.id); c.goalsReached = reachedGoals.size; }
    }

    for (const a of ACH) if (!unlockedOn[a.id] && a.val(c) >= a.goal) unlockedOn[a.id] = day.date;
  }

  const achievements = ACH.map(({val, ...a}) => ({...a, unlocked: !!unlockedOn[a.id], unlocked_on: unlockedOn[a.id] || null, progress: Math.min(val(c), a.goal)}));
  xp += achievements.filter((a) => a.unlocked).reduce((s, a) => s + a.xp, 0);

  // Current streaks end today, or yesterday if today hasn't hit it yet.
  const streak = (fn) => {
    let i = list.findIndex((d) => d.date === today);
    if (i < 0) i = list.length - 1;
    if (!fn(list[i])) i -= 1;
    let n = 0;
    while (i >= 0 && fn(list[i])) { n += 1; i -= 1; }
    return n;
  };
  const best = (fn) => { let b = 0, r = 0; for (const d of list) { r = fn(d) ? r + 1 : 0; b = Math.max(b, r); } return b; };
  const metrics = {
    logging: (d) => d.foods > 0, budget: (d) => d.hit.calories, protein: (d) => d.hit.protein,
    water: (d) => d.hit.water, sleep: (d) => d.hit.sleep, weigh_in: (d) => d.weight_lb != null,
    stretch: (d) => d.stretch > 0, lift: (d) => d.lift > 0, run: (d) => (d.miles || 0) > 0, vitamin: (d) => d.vitamin > 0, workout: (d) => d.workout,
  };
  const streaks = {}, best_streaks = {};
  for (const [k, fn] of Object.entries(metrics)) { streaks[k] = streak(fn); best_streaks[k] = best(fn); }
  // Week-by-week workout tally; the current week's streak counts once it's hit, otherwise it runs to last week.
  const weeks = [...new Set(list.map((d) => d.week))].map((w) => {
    const ds = list.filter((d) => d.week === w), target = ds[0].targets.workouts || 3, n = ds.filter((d) => d.workout).length;
    return {week_start: w, workouts: n, target, hit: n >= target, bonus_cal: ds.reduce((s, d) => s + (d.bonus_cal || 0), 0),
      days: ds.map((d) => ({date: d.date, workout: d.workout}))};
  });
  const thisWeek = weekOf(today);
  let wi = weeks.findIndex((w) => w.week_start === thisWeek);
  if (wi < 0) wi = weeks.length - 1;
  if (!weeks[wi]?.hit) wi -= 1;
  let weekStreak = 0;
  for (let k = wi; k >= 0 && weeks[k].hit && (k === wi || weeks[k].week_start === addDays(weeks[k + 1].week_start, -7)); k--) weekStreak += 1;
  const week = list.filter((d) => d.date > addDays(today, -7) && d.date <= today);
  const last7 = Object.fromEntries(Object.entries(metrics).map(([k, fn]) => [k, week.filter(fn).length]));

  return {
    days: list,
    xp, ...levelFor(xp),
    streaks: {...streaks, weekly_workouts: weekStreak}, best_streaks: {...best_streaks, weekly_workouts: c.bestWeekRun}, last7,
    weeks, this_week: weeks.find((w) => w.week_start === thisWeek) || {week_start: thisWeek, workouts: 0, target: (cur?.targets?.workouts) || 3, hit: false, bonus_cal: 0, days: []},
    totals: {foods: c.foods, miles: Math.round(c.miles * 10) / 10, burned: list.reduce((s, d) => s + (d.exercise_cal || 0), 0),
      perfect_days: c.perfectDays, days_logged: list.filter((d) => d.logged).length, weigh_ins: c.weighins,
      runs: c.runs, stretch_sessions: c.stretches, lift_sessions: c.lifts, goals_reached: c.goalsReached},
    achievements,
    goals: goalOut(list),
    current_goal_id: cur?.id ?? null,
    today_targets: targetsFor(today),
  };
}

// What changed between two stat snapshots, for the MCP tools to celebrate.
export function diffStats(before, after) {
  const was = new Set(before.achievements.filter((a) => a.unlocked).map((a) => a.id));
  const reachedBefore = new Set(before.goals.filter((g) => g.progress.reached).map((g) => g.id));
  return {
    newly_unlocked: after.achievements.filter((a) => a.unlocked && !was.has(a.id)).map((a) => `${a.icon} ${a.name} (+${a.xp} XP)`),
    goal_reached: after.goals.filter((g) => g.progress.reached && !reachedBefore.has(g.id)).map((g) => `${g.name}: reward unlocked (${g.reward})`),
    xp_gained: after.xp - before.xp,
    level_up: after.level > before.level ? after.level : null,
  };
}
