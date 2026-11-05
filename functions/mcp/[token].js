// Remote MCP server (Streamable HTTP, stateless JSON responses) at /mcp/<token>.
// The secret token in the URL is what authorizes writes.
import {ensureSchema, checkToken, logFood, editFood, deleteFood, updateDay, daySummary, history, today, TARGETS} from '../../lib/store.js';

const DATE = {type: 'string', description: 'YYYY-MM-DD. Defaults to today in Los Angeles time.'};
const TOOLS = [
  {
    name: 'log_food',
    description: 'Log one food or drink Cameron ate. Estimate calories and protein if he did not give them. Returns the day\'s updated totals and what is left.',
    inputSchema: {type: 'object', properties: {
      item: {type: 'string', description: 'What it was, e.g. "Trader Joe\'s paneer tikka masala"'},
      calories: {type: 'number'}, protein_g: {type: 'number'}, date: DATE}, required: ['item', 'calories']},
  },
  {
    name: 'edit_food',
    description: 'Correct a food entry by id (ids come from get_day). Only the fields given change.',
    inputSchema: {type: 'object', properties: {id: {type: 'integer'}, item: {type: 'string'}, calories: {type: 'number'}, protein_g: {type: 'number'}, date: DATE}, required: ['id']},
  },
  {
    name: 'delete_food',
    description: 'Remove a food entry by id (ids come from get_day).',
    inputSchema: {type: 'object', properties: {id: {type: 'integer'}}, required: ['id']},
  },
  {
    name: 'update_day',
    description: 'Set or add to the day-level numbers: weight (weighed after afternoon exercise), water, exercise, sleep. Sleep belongs to the day he woke up. Use add_* fields to add to what is already logged, plain fields to overwrite.',
    inputSchema: {type: 'object', properties: {
      date: DATE,
      weight_lb: {type: 'number'},
      water_oz: {type: 'number', description: 'Total fluid ounces for the day (coffee and sparkling water count).'},
      add_water_oz: {type: 'number', description: 'Ounces to add to the day\'s water.'},
      exercise: {type: 'string', description: 'Short description, e.g. "Ran 2 mi (treadmill)"'},
      miles: {type: 'number'}, add_miles: {type: 'number'},
      exercise_cal: {type: 'number', description: 'Calories burned. 75% is added to the day\'s calorie budget.'},
      add_exercise_cal: {type: 'number'},
      sleep_hr: {type: 'number', description: 'Hours slept the night before, e.g. 7.75'},
    }},
  },
  {
    name: 'get_day',
    description: 'Everything logged for one day (with food ids), totals, targets and what is left.',
    inputSchema: {type: 'object', properties: {date: DATE}},
  },
  {
    name: 'get_history',
    description: 'Per-day totals over a date range plus weight progress toward the Thanksgiving goal.',
    inputSchema: {type: 'object', properties: {from: DATE, to: DATE}},
  },
];

const HANDLERS = {log_food: logFood, edit_food: editFood, delete_food: deleteFood, update_day: updateDay,
  get_day: (db, a) => daySummary(db, a.date), get_history: history};

const INSTRUCTIONS = `Cameron's Thanksgiving cut tracker (live page: https://healthtracker-a6k.pages.dev). ` +
  `Goal: ${TARGETS.goal} lb by ${TARGETS.goalDate} to earn an iPad Pro. Daily targets: ${TARGETS.cal} cal plus 75% of exercise calories, ` +
  `${TARGETS.protein} g protein, ${TARGETS.water} oz water, ${TARGETS.sleep} h sleep. When he tells you what he ate, drank, ran, slept or weighed, ` +
  `log it with these tools, then tell him where the day stands. Call get_day first when correcting an entry, to get its id. Today is ${'${today}'}.`;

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
        serverInfo: {name: 'healthtracker', version: '1.0.0'},
        instructions: INSTRUCTIONS.replace('${today}', today()),
      });
    case 'ping': return rpcResult(id, {});
    case 'tools/list': return rpcResult(id, {tools: TOOLS});
    case 'tools/call': {
      const fn = HANDLERS[params.name];
      if (!fn) return rpcError(id, -32602, `Unknown tool ${params.name}`);
      try {
        const out = await fn(db, params.arguments || {});
        return rpcResult(id, {content: [{type: 'text', text: JSON.stringify(out, null, 1)}], structuredContent: out});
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
