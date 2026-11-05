// Remote MCP server (Streamable HTTP, stateless JSON responses) at /mcp/<token>.
// The secret token in the URL is what authorizes writes.
import {ensureSchema, checkToken, logFood, logFoods, editFood, deleteFood, updateDay, daySummary, history, progress,
  setTargets, getGoals, createGoal, updateGoal, deleteGoal, stats, today, MEALS, GOAL_STATUS} from '../../lib/store.js';

const DATE = {type: 'string', description: 'YYYY-MM-DD. Defaults to today in Los Angeles time.'};
const MEAL = {type: 'string', enum: MEALS, description: 'Which meal it belongs to. Pick the obvious one from context or the time of day. Use "supplement" for vitamins; that is how the days he took his multivitamin are tracked.'};
const FOOD = {
  item: {type: 'string', description: 'What it was, specific enough to recognise later, e.g. "Trader Joe\'s paneer tikka masala"'},
  calories: {type: 'number', description: 'Estimate from labels or typical values when he does not give a number.'},
  protein_g: {type: 'number'},
  water_oz: {type: 'number', description: 'For drinks: fluid ounces ("an Owala" = his 24 oz bottle). Added to the day\'s water total automatically (coffee, soda and sparkling water count). Do not also call update_day for the same ounces.'},
  meal: MEAL,
};

const GOAL_PROPS = {
  name: {type: 'string', description: 'e.g. "Africa Shred"'},
  reward: {type: 'string', description: 'What he gets for hitting it, e.g. "iPad Pro"'},
  reward_icon: {type: 'string', description: 'One emoji for the reward'},
  deadline_label: {type: 'string', description: 'What the end date is, shown as "days until <label>", e.g. "Africa"'},
  metric: {type: 'string', enum: ['weight', 'body_fat'], description: 'What the target measures: weight in lb, or body fat %'},
  start_date: DATE, end_date: {type: 'string', description: 'YYYY-MM-DD deadline'},
  target_value: {type: 'number', description: 'Target weight (lb) or body fat (%)'},
  start_value: {type: 'number', description: 'Starting value; defaults to the first reading in the goal\'s dates'},
  daily_calories: {type: 'number'}, eatback_pct: {type: 'number'}, protein_g: {type: 'number'}, water_oz: {type: 'number'}, sleep_hr: {type: 'number'},
  workouts_per_week: {type: 'integer', description: 'Minimum workouts a week (runs, lifting, any logged exercise); default 3'},
  rest_day_calories: {type: 'number', description: 'Calorie budget on days without a workout'},
  workout_day_calories: {type: 'number', description: 'Calorie budget on workout days (replaces eating back a share of exercise calories)'},
  phases: {type: 'array', description: 'Phases of the goal, each with its own calories. Replaces the whole list.', items: {type: 'object', properties: {
    name: {type: 'string'}, start_date: DATE, end_date: DATE, rest_day_calories: {type: 'number'}, workout_day_calories: {type: 'number'},
    protein_g: {type: 'number'}, notes: {type: 'string'}}, required: ['name', 'start_date', 'end_date']}},
  notes: {type: 'string'},
};

const TOOLS = [
  {name: 'log_food', description: 'Log one food or drink. Returns the day\'s totals, what is left, and anything it unlocked (achievements, XP, level-ups) to celebrate.',
    inputSchema: {type: 'object', properties: {...FOOD, date: DATE}, required: ['item', 'calories']}},
  {name: 'log_foods', description: 'Log several foods or drinks at once, e.g. every part of a meal. Prefer this over repeated log_food calls.',
    inputSchema: {type: 'object', properties: {
      items: {type: 'array', items: {type: 'object', properties: FOOD, required: ['item', 'calories']}},
      meal: {...MEAL, description: 'Default meal for items that do not set their own.'}, date: DATE}, required: ['items']}},
  {name: 'edit_food', description: 'Correct a food entry by id (ids come from get_day). Only the fields given change.',
    inputSchema: {type: 'object', properties: {id: {type: 'integer'}, ...FOOD, date: DATE}, required: ['id']}},
  {name: 'delete_food', description: 'Remove a food entry by id (ids come from get_day).',
    inputSchema: {type: 'object', properties: {id: {type: 'integer'}}, required: ['id']}},
  {name: 'update_day', description: 'Set or add to the day-level numbers: weight (he weighs in after afternoon exercise), body fat, water, runs, lifting and stretching/yoga sessions, sleep and a note. ' +
    'Sleep belongs to the day he woke up. Coffee, soda and sparkling water count toward water. add_* fields add to what is logged; plain fields overwrite; clear removes fields.',
    inputSchema: {type: 'object', properties: {
      date: DATE,
      weight_lb: {type: 'number'},
      water_oz: {type: 'number', description: 'Total fluid ounces for the day.'},
      add_water_oz: {type: 'number', description: 'Ounces to add, e.g. 12 for a can, 8 for a cup of coffee.'},
      exercise: {type: 'string', description: 'Replaces the description, e.g. "Ran 2 mi (treadmill)"'},
      append_exercise: {type: 'string', description: 'Adds a second workout to the description.'},
      miles: {type: 'number'}, add_miles: {type: 'number'},
      exercise_cal: {type: 'number', description: 'Calories burned. 75% is added to the day\'s calorie budget.'},
      add_exercise_cal: {type: 'number'},
      sleep_hr: {type: 'number', description: 'Hours slept the night before, e.g. 7.75 for 12:30 to 8:15'},
      body_fat: {type: 'number', description: 'Body fat %, if he measures it (scale or calipers).'},
      lift: {type: 'integer', description: 'Strength / lifting sessions that day (1 = did one, 0 = none).'},
      add_lift: {type: 'integer', description: 'Lifting sessions to add, usually 1.'},
      lift_min: {type: 'number', description: 'Minutes lifting, if he says.'}, add_lift_min: {type: 'number'},
      stretch: {type: 'integer', description: 'Stretching / yoga / mobility sessions that day (1 = did one, 0 = none).'},
      add_stretch: {type: 'integer', description: 'Sessions to add, usually 1.'},
      stretch_min: {type: 'number', description: 'Minutes of stretching / yoga, if he says.'}, add_stretch_min: {type: 'number'},
      note: {type: 'string', description: 'A short note for the day, shown on the site (how he felt, what happened).'},
      clear: {type: 'array', items: {type: 'string', enum: ['weight_lb', 'body_fat', 'water_oz', 'miles', 'exercise_cal', 'sleep_hr', 'stretch', 'stretch_min', 'lift', 'lift_min', 'exercise', 'note']}},
    }}},
  {name: 'get_day', description: 'Everything logged for one day (with food ids and meals), totals, targets, what is left, the day\'s score (0-100), rank (S/A/B/C/D) and XP.',
    inputSchema: {type: 'object', properties: {date: DATE}}},
  {name: 'get_history', description: 'Per-day totals, scores and ranks over a date range, plus weight progress and the projected goal date.',
    inputSchema: {type: 'object', properties: {from: DATE, to: DATE}}},
  {name: 'get_progress', description: 'Level, XP, current and best streaks, how many of the last 7 days each habit happened (runs, stretching, weigh-ins, targets), unlocked achievements and the closest ones to unlock. Use it to hype him up or suggest what to go for next.',
    inputSchema: {type: 'object', properties: {}}},
  {name: 'get_goals', description: 'Every goal (main quest, also called a health quest): past, current and planned, with dates, reward, daily targets, status and progress.',
    inputSchema: {type: 'object', properties: {}}},
  {name: 'create_goal', description: 'Start or plan a new goal, e.g. the next cut after the current one. Ask Cameron for anything he has not decided ' +
    '(target, dates, reward) before creating. A goal starting in the future is "planned" and becomes current when the earlier goal is done.',
    inputSchema: {type: 'object', properties: GOAL_PROPS, required: ['name', 'end_date']}},
  {name: 'update_goal', description: 'Change a goal (the current one unless id is given): rename, move dates, change the target, reward or daily targets, ' +
    'or set status (completed when he reaches it or the date passes, missed, abandoned, active to start a planned one).',
    inputSchema: {type: 'object', properties: {id: {type: 'integer'}, ...GOAL_PROPS, status: {type: 'string', enum: GOAL_STATUS}}}},
  {name: 'delete_goal', description: 'Delete a goal (quest) by id. Logged food and days are kept. Only when Cameron asks; to end a goal normally use update_goal with a status instead.',
    inputSchema: {type: 'object', properties: {id: {type: 'integer'}}, required: ['id']}},
  {name: 'set_targets', description: 'Change a daily target or the goal weight/date on the current goal (or goal_id). Only when Cameron asks to.',
    inputSchema: {type: 'object', properties: {goal_id: {type: 'integer'},
      cal: {type: 'number', description: 'Base daily calories'}, eatback_pct: {type: 'number', description: 'Percent of exercise calories added to the budget'},
      protein: {type: 'number', description: 'grams'}, water: {type: 'number', description: 'oz'}, sleep: {type: 'number', description: 'hours'},
      goal: {type: 'number', description: 'Goal weight, lb'}, goal_date: DATE}}},
];

const HANDLERS = {log_food: logFood, log_foods: logFoods, edit_food: editFood, delete_food: deleteFood, update_day: updateDay,
  get_day: (db, a) => daySummary(db, a.date), get_history: history, get_progress: progress, set_targets: setTargets,
  get_goals: getGoals, create_goal: createGoal, update_goal: updateGoal, delete_goal: deleteGoal};

async function instructions(db) {
  const {goal: g, targets: T} = await stats(db);
  const unit = g?.metric === 'body_fat' ? '% body fat' : 'lb';
  const quest = g ? `Current goal: "${g.name}", ${g.target_value} ${unit} by ${g.end_date}${g.reward ? `, which earns him ${g.reward}` : ''}. ` : 'No goal is set. ';
  return `CamQuest, Cameron's health tracker, live at https://healthtracker-a6k.pages.dev. ${quest}` +
    (T.phase ? `Current phase: ${T.phase}. ` : '') +
    (T.workout_cal != null ? `Calorie budget: ${T.cal} on rest days, ${T.workout_cal} on workout days. ` : `Calorie budget: ${T.cal} plus ${Math.round(T.eatback * 100)}% of exercise calories. `) +
    `Daily targets: ${T.protein} g protein, ${T.water} oz water, ${T.sleep} h sleep. ` +
    `Weekly quest: at least ${T.workouts || 3} workouts Monday to Sunday (runs, lifting or any exercise with calories burned; stretching alone does not count). ` +
    `More is great: a workout day gets the bigger budget, so always log the workout (miles, lift, or exercise_cal; estimate about 100 cal per mile run, about 200 for an hour of lifting). ` +
    `Whenever he says what he ate, drank, ran, lifted, stretched or did yoga, slept or weighed, log it right away (estimate calories and protein if needed, and set the meal). ` +
    `Log drinks as foods with water_oz so they show in the fuel log; use update_day add_water_oz only for water he can't itemise. ` +
    `He drinks from a 24 oz Owala bottle: "an Owala" means log "Owala (water)", 0 cal, 24 oz, meal drink. A cup of coffee is 8 oz; a can is 12 oz. ` +
    `His daily multivitamin is 2 gummies: log it as "Multivitamin gummies (2)", about 15 cal, meal "supplement". ` +
    `Then say briefly where the day stands. If a response lists newly_unlocked achievements, goal_reached or a level_up, celebrate it. ` +
    `XP, streaks and achievements carry across goals; use create_goal for the next goal and update_goal to finish one. ` +
    `Call get_day first when correcting an entry, to get its id. Today is ${today()} (America/Los_Angeles).`;
}

const rpcResult = (id, result) => ({jsonrpc: '2.0', id, result});
const rpcError = (id, code, message) => ({jsonrpc: '2.0', id, error: {code, message}});

async function handle(db, msg) {
  const {id, method, params = {}} = msg;
  if (id === undefined || id === null) return null; // notification
  switch (method) {
    case 'initialize':
      return rpcResult(id, {
        protocolVersion: params.protocolVersion || '2025-06-18',
        capabilities: {tools: {}},
        serverInfo: {name: 'camquest', version: '3.0.0'},
        instructions: await instructions(db),
      });
    case 'ping': return rpcResult(id, {});
    case 'tools/list': return rpcResult(id, {tools: TOOLS});
    case 'tools/call': {
      const fn = HANDLERS[params.name];
      if (!fn) return rpcError(id, -32602, `Unknown tool ${params.name}`);
      try {
        const out = await fn(db, params.arguments || {});
        return rpcResult(id, {content: [{type: 'text', text: JSON.stringify(out)}], structuredContent: out});
      } catch (e) {
        return rpcResult(id, {content: [{type: 'text', text: String(e.message || e)}], isError: true});
      }
    }
    default: return rpcError(id, -32601, `Method not found: ${method}`);
  }
}

export async function onRequest({request, env, params}) {
  if (request.method === 'GET') return new Response('This MCP endpoint takes POST requests.', {status: 405, headers: {allow: 'POST'}});
  if (request.method === 'DELETE') return new Response(null, {status: 204});
  if (request.method !== 'POST') return new Response(null, {status: 405});
  await ensureSchema(env.DB);
  if (!(await checkToken(env.DB, params.token, env.MCP_TOKEN))) return Response.json(rpcError(null, -32001, 'Unauthorized'), {status: 401});
  let body;
  try { body = await request.json(); } catch { return Response.json(rpcError(null, -32700, 'Parse error'), {status: 400}); }
  const msgs = Array.isArray(body) ? body : [body];
  const out = (await Promise.all(msgs.map((m) => handle(env.DB, m)))).filter(Boolean);
  if (!out.length) return new Response(null, {status: 202});
  return Response.json(Array.isArray(body) ? out : out[0]);
}
