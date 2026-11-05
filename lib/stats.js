// The game layer: per-day scores and ranks, XP and levels, streaks, achievements.
// Pure functions over the raw rows, shared by /api/data (the page) and the MCP tools.

const addDays = (iso, n) => {
  const d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

export const rankFor = (score, perfect, logged) =>
  !logged ? null : perfect ? 'S' : score >= 85 ? 'A' : score >= 70 ? 'B' : score >= 50 ? 'C' : 'D';

// Achievements: `test(c)` reads the running counters after each day; the first day it passes is the unlock day.
const ACH = [
  {id: 'first_bite', icon: '🍽️', name: 'First Bite', desc: 'Log your first food', xp: 50, goal: 1, val: (c) => c.foods},
  {id: 'fifty_logs', icon: '📒', name: 'Data Nerd', desc: 'Log 50 foods and drinks', xp: 200, goal: 50, val: (c) => c.foods},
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
  {id: 'daily_dose', icon: '💊', name: 'Daily Dose', desc: 'Take your multivitamin 3 days in a row', xp: 75, goal: 3, val: (c) => c.bestVitRun},
  {id: 'fully_supplemented', icon: '🧬', name: 'Fully Supplemented', desc: 'Take your multivitamin 7 days in a row', xp: 150, goal: 7, val: (c) => c.bestVitRun},
  {id: 'off_couch', icon: '👟', name: 'Off the Couch', desc: 'Log your first run', xp: 50, goal: 1, val: (c) => c.runs},
  {id: 'ten_down', icon: '🏃', name: 'Ten Down', desc: 'Run 10 total miles', xp: 150, goal: 10, val: (c) => c.miles},
  {id: 'marathon', icon: '🏅', name: 'Marathoner (Slowly)', desc: 'Run 26.2 total miles', xp: 300, goal: 26.2, val: (c) => c.miles},
  {id: 'week_warrior', icon: '🔥', name: 'Week Warrior', desc: 'Log food 7 days straight', xp: 150, goal: 7, val: (c) => c.bestLogRun},
  {id: 'unbreakable', icon: '⚡', name: 'Unbreakable', desc: 'Log food 14 days straight', xp: 300, goal: 14, val: (c) => c.bestLogRun},
  {id: 'scale_regular', icon: '⚖️', name: 'Scale Regular', desc: 'Weigh in 7 times', xp: 100, goal: 7, val: (c) => c.weighins},
  {id: 'down_1', icon: '📉', name: 'First Pound', desc: 'Down 1 lb', xp: 150, goal: 1, val: (c) => c.lost},
  {id: 'down_2', icon: '🔻', name: 'Halfway There', desc: 'Down 2 lb', xp: 200, goal: 2, val: (c) => c.lost},
  {id: 'down_3', icon: '🚀', name: 'One To Go', desc: 'Down 3 lb', xp: 250, goal: 3, val: (c) => c.lost},
  {id: 'ipad', icon: '📱', name: 'iPad Unlocked', desc: 'Reach goal weight', xp: 1000, goal: 1, val: (c, T) => (c.current != null && c.current <= T.goal ? 1 : 0)},
];

function levelFor(xp) {
  let level = 1, need = 400, floor = 0;
  while (xp >= floor + need) { floor += need; level += 1; need = 400 + 100 * (level - 1); }
  return {level, xp_into: xp - floor, xp_for_next: need};
}

export function computeStats(foods, days, T, today) {
  const byDate = new Map();
  const get = (d) => {
    if (!byDate.has(d)) byDate.set(d, {date: d, foods: 0, calories: 0, protein_g: 0, water_oz: null, weight_lb: null, miles: null, exercise_cal: null, sleep_hr: null, stretch: 0, vitamin: 0});
    return byDate.get(d);
  };
  for (const f of foods) { const g = get(f.date); g.foods += 1; g.calories += f.calories || 0; g.protein_g += f.protein_g || 0; if (f.meal === 'supplement') g.vitamin += 1; }
  for (const d of days) {
    const g = get(d.date);
    for (const k of ['water_oz', 'weight_lb', 'miles', 'exercise_cal', 'sleep_hr', 'stretch']) if (d[k] != null) g[k] = d[k];
  }
  const keys = [...byDate.keys()].sort();
  const empty = {days: [], xp: 0, ...levelFor(0), streaks: {}, best_streaks: {}, totals: {}, achievements: ACH.map(({val, ...a}) => ({...a, unlocked: false, progress: 0})), progress: null};
  if (!keys.length) return empty;

  const end = keys.at(-1) > today ? keys.at(-1) : today;
  const list = [];
  for (let d = keys[0]; d <= end; d = addDays(d, 1)) list.push(byDate.get(d) || {date: d, foods: 0, calories: 0, protein_g: 0, water_oz: null, weight_lb: null, miles: null, exercise_cal: null, sleep_hr: null, stretch: 0, vitamin: 0});

  const c = {foods: 0, waterDays: 0, proteinDays: 0, sleepDays: 0, perfectDays: 0, runs: 0, miles: 0, weighins: 0, stretches: 0, stretchRun: 0, bestStretchRun: 0, vitRun: 0, bestVitRun: 0,
    budgetRun: 0, bestBudgetRun: 0, logRun: 0, bestLogRun: 0, lost: 0, start: null, current: null};
  const unlockedOn = {};
  let xp = 0;

  for (const day of list) {
    const budget = Math.round(T.cal + T.eatback * (day.exercise_cal || 0));
    const logged = day.foods > 0 || day.water_oz != null || day.weight_lb != null || day.sleep_hr != null || day.miles != null || day.stretch > 0;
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
    const dayXp = Math.min(100, day.foods * 10) + 50 * hits + (perfect ? 100 : 0) + (day.weight_lb != null ? 25 : 0) + Math.round((day.miles || 0) * 20) + 20 * Math.min(2, day.stretch || 0) + (day.vitamin > 0 ? 10 : 0);

    Object.assign(day, {budget, logged, hit, hits, perfect, score: logged ? score : null, rank: rankFor(score, perfect, logged), xp: dayXp});
    xp += dayXp;

    c.foods += day.foods;
    if (hit.water) c.waterDays += 1;
    if (hit.protein) c.proteinDays += 1;
    if (hit.sleep) c.sleepDays += 1;
    if (perfect) c.perfectDays += 1;
    if ((day.miles || 0) > 0) { c.runs += 1; c.miles += day.miles; }
    c.stretches += day.stretch || 0;
    if (day.weight_lb != null) {
      c.weighins += 1;
      if (c.start == null) c.start = day.weight_lb;
      c.current = day.weight_lb;
      c.lost = Math.max(c.lost, c.start - c.current);
    }
    // A day that is still in progress (today) doesn't break a run until it's over.
    const isToday = day.date === today;
    if (hit.calories) c.budgetRun += 1; else if (!isToday) c.budgetRun = 0;
    if (day.foods > 0) c.logRun += 1; else if (!isToday) c.logRun = 0;
    c.bestBudgetRun = Math.max(c.bestBudgetRun, c.budgetRun);
    c.bestLogRun = Math.max(c.bestLogRun, c.logRun);
    if (day.stretch > 0) c.stretchRun += 1; else if (!isToday) c.stretchRun = 0;
    c.bestStretchRun = Math.max(c.bestStretchRun, c.stretchRun);
    if (day.vitamin > 0) c.vitRun += 1; else if (!isToday) c.vitRun = 0;
    c.bestVitRun = Math.max(c.bestVitRun, c.vitRun);

    for (const a of ACH) if (!unlockedOn[a.id] && a.val(c, T) >= a.goal) unlockedOn[a.id] = day.date;
  }

  const achievements = ACH.map(({val, ...a}) => {
    const v = val(c, T);
    return {...a, unlocked: !!unlockedOn[a.id], unlocked_on: unlockedOn[a.id] || null, progress: Math.min(v, a.goal)};
  });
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
    stretch: (d) => d.stretch > 0, run: (d) => (d.miles || 0) > 0, vitamin: (d) => d.vitamin > 0,
  };
  const streaks = {}, best_streaks = {};
  for (const [k, fn] of Object.entries(metrics)) { streaks[k] = streak(fn); best_streaks[k] = best(fn); }
  // How often each habit happened in the last 7 days (today included).
  const week = list.filter((d) => d.date > addDays(today, -7) && d.date <= today);
  const last7 = Object.fromEntries(Object.entries(metrics).map(([k, fn]) => [k, week.filter(fn).length]));

  const daysLeft = Math.max(0, Math.round((Date.parse(T.goal_date) - Date.parse(today)) / 864e5));
  const toGo = c.current != null ? Math.max(0, c.current - T.goal) : null;
  const weights = list.filter((d) => d.weight_lb != null);
  let trend = null;
  if (weights.length >= 2) {
    const x0 = Date.parse(weights[0].date), n = weights.length;
    const xs = weights.map((d) => (Date.parse(d.date) - x0) / 864e5), ys = weights.map((d) => d.weight_lb);
    const mx = xs.reduce((a, b) => a + b) / n, my = ys.reduce((a, b) => a + b) / n;
    const den = xs.reduce((s, x) => s + (x - mx) ** 2, 0);
    if (den > 0) {
      const slope = xs.reduce((s, x, i) => s + (x - mx) * (ys[i] - my), 0) / den;
      trend = {lb_per_week: Math.round(slope * 7 * 10) / 10};
      if (slope < 0) {
        const at = my + slope * ((Date.parse(today) - x0) / 864e5 - mx);
        trend.projected_goal_date = addDays(today, Math.ceil((at - T.goal) / -slope));
      }
    }
  }

  return {
    days: list,
    xp, ...levelFor(xp),
    streaks, best_streaks, last7,
    totals: {foods: c.foods, miles: Math.round(c.miles * 10) / 10, burned: list.reduce((s, d) => s + (d.exercise_cal || 0), 0),
      perfect_days: c.perfectDays, days_logged: list.filter((d) => d.logged).length, weigh_ins: c.weighins,
      runs: c.runs, stretch_sessions: c.stretches},
    achievements,
    progress: {start_weight: c.start, current_weight: c.current, goal_weight: T.goal, goal_date: T.goal_date,
      lost_lb: c.start != null ? Math.round((c.start - c.current) * 10) / 10 : 0,
      to_go_lb: toGo != null ? Math.round(toGo * 10) / 10 : null,
      pct: c.start != null && c.start > T.goal ? Math.max(0, Math.min(1, (c.start - c.current) / (c.start - T.goal))) : 0,
      days_left: daysLeft, needed_lb_per_week: toGo != null && daysLeft ? Math.round((toGo / daysLeft) * 7 * 10) / 10 : null, trend},
  };
}

// What changed between two stat snapshots, for the MCP tools to celebrate.
export function diffStats(before, after) {
  const was = new Set(before.achievements.filter((a) => a.unlocked).map((a) => a.id));
  return {
    newly_unlocked: after.achievements.filter((a) => a.unlocked && !was.has(a.id)).map((a) => `${a.icon} ${a.name} (+${a.xp} XP)`),
    xp_gained: after.xp - before.xp,
    level_up: after.level > before.level ? after.level : null,
  };
}
