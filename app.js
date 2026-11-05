// CamQuest: renders /api/data (raw logs + the stats engine's output) and celebrates progress.
(() => {
  const C = {cal: '#ff6b3d', pro: '#5b8cff', water: '#22d3c5', sleep: '#f5c542', move: '#c084fc', good: '#4ade80', bad: '#ff5f6d', line: '#262634', line2: '#33334a', muted: '#9b99a8'};
  const MEAL_ORDER = ['breakfast', 'lunch', 'dinner', 'snack', 'drink', 'supplement', null];
  const MEAL_NAME = {breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snacks', drink: 'Drinks & water', supplement: 'Supplements', null: 'Other'};
  const f0 = d3.format(',.0f'), f1 = d3.format(',.1f');
  const utc = (s) => new Date(s + 'T12:00:00Z');
  const fmtLong = d3.utcFormat('%A, %b %-d'), fmtShort = d3.utcFormat('%b %-d'), fmtDow = d3.utcFormat('%a');
  const addDays = (iso, n) => { const d = utc(iso); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const hm = (h) => { const t = Math.round(h * 60); return `${Math.floor(t / 60)}h ${String(t % 60).padStart(2, '0')}m`; };
  const $ = (id) => document.getElementById(id);
  const el = (tag, props = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class') n.className = v; else if (k === 'style') n.style.cssText = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v);
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) n.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    return n;
  };
  const store = {
    get: (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
    set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } },
  };
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  let data = null, selected = null, firstRender = true;
  const counted = new Set();

  // ---------- number animation ----------
  function countTo(node, to, {dec = 0, key, prefix = '', suffix = ''} = {}) {
    if (to == null || Number.isNaN(to)) { node.textContent = '—'; return; }
    const fmt = dec ? d3.format(`,.${dec}f`) : f0;
    const k = key || node.id;
    const from = counted.has(k) ? Number(node.dataset.v || to) : (dec ? to : 0);
    node.dataset.v = to;
    if (reduced || from === to) { node.textContent = prefix + fmt(to) + suffix; counted.add(k); return; }
    counted.add(k);
    const t0 = performance.now(), dur = 900;
    const step = (t) => {
      const p = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - p, 3);
      node.textContent = prefix + fmt(from + (to - from) * e) + suffix;
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  // ---------- confetti + toasts ----------
  const canvas = $('confetti'), ctx = canvas.getContext('2d');
  let parts = [], raf = 0;
  function confetti(n = 160) {
    if (reduced) return;
    const W = (canvas.width = innerWidth * devicePixelRatio), H = (canvas.height = innerHeight * devicePixelRatio);
    const colors = ['#ff6b3d', '#ff3d8b', '#a855f7', '#5b8cff', '#22d3c5', '#ffd34d', '#4ade80'];
    for (let i = 0; i < n; i++) {
      parts.push({x: W * (0.2 + Math.random() * 0.6), y: H * 0.35, vx: (Math.random() - 0.5) * 22 * devicePixelRatio, vy: (-Math.random() * 18 - 6) * devicePixelRatio,
        s: (4 + Math.random() * 6) * devicePixelRatio, r: Math.random() * 6, vr: (Math.random() - 0.5) * 0.3, c: colors[i % colors.length], life: 0});
    }
    if (!raf) raf = requestAnimationFrame(tick);
  }
  function tick() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    parts = parts.filter((p) => p.y < canvas.height + 40 && p.life < 400);
    for (const p of parts) {
      p.life += 1; p.vy += 0.45 * devicePixelRatio; p.vx *= 0.985; p.x += p.vx; p.y += p.vy; p.r += p.vr;
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r); ctx.fillStyle = p.c; ctx.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2); ctx.restore();
    }
    raf = parts.length ? requestAnimationFrame(tick) : 0;
    if (!raf) ctx.clearRect(0, 0, canvas.width, canvas.height);
  }
  function toast(icon, kicker, msg, delay = 0) {
    setTimeout(() => {
      const t = el('div', {class: 'toast'}, el('div', {class: 't-ico'}, icon), el('div', {}, el('div', {class: 't-kicker'}, kicker), el('div', {class: 't-msg'}, msg)));
      $('toasts').append(t);
      setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 400); }, 4200);
    }, delay);
  }

  // ---------- load + celebrate ----------
  async function load() {
    try {
      const res = await fetch('/api/data', {cache: 'no-store'});
      if (!res.ok) throw new Error(res.status);
      const next = await res.json();
      const changed = !data || JSON.stringify(next) !== JSON.stringify(data);
      data = next;
      if (!selected) selected = /^#\d{4}-\d{2}-\d{2}$/.test(location.hash) ? location.hash.slice(1) : data.today;
      if (changed) { render(); celebrate(); }
      $('updated').textContent = `Updated ${d3.timeFormat('%-I:%M %p')(new Date())}.`;
    } catch (e) {
      console.error(e);
      if (!data) $('day-date').textContent = 'Couldn’t load data';
    }
  }

  function celebrate() {
    const s = data.stats;
    const seen = store.get('ht_seen');
    const unlocked = s.achievements.filter((a) => a.unlocked);
    const fresh = seen ? unlocked.filter((a) => !seen.includes(a.id)) : unlocked;
    let delay = 600;
    for (const a of fresh) { toast(a.icon, 'Achievement unlocked', `${a.name} · +${a.xp} XP`, delay); delay += 900; }
    const lastLevel = store.get('ht_level');
    if (lastLevel != null && s.level > lastLevel) { toast('⬆️', 'Level up', `You hit level ${s.level}`, delay); delay += 900; }
    const perfect = s.days.filter((d) => d.perfect).map((d) => d.date);
    const seenPerfect = store.get('ht_perfect') || [];
    const newPerfect = perfect.filter((d) => !seenPerfect.includes(d));
    if (newPerfect.length) toast('⭐', 'S rank', `Perfect day on ${fmtShort(utc(newPerfect.at(-1)))}`, delay);
    if (fresh.length || newPerfect.length || (lastLevel != null && s.level > lastLevel)) setTimeout(() => confetti(), 500);
    for (const a of fresh) document.querySelector(`[data-ach="${a.id}"]`)?.classList.add('fresh');
    store.set('ht_seen', unlocked.map((a) => a.id));
    store.set('ht_level', s.level);
    store.set('ht_perfect', perfect);
  }

  // ---------- render ----------
  function render() {
    renderHud(); renderHero(); renderDay(); renderStreaks(); renderCalendar(); renderRoadmap(); renderQuestLog(); renderAchievements(); renderCharts();
    firstRender = false;
  }

  function renderHud() {
    const s = data.stats;
    countTo($('hud-streak'), s.streaks?.logging ?? 0);
    $('hud-level').textContent = s.level;
    $('hud-xp').textContent = `${f0(s.xp_for_next - s.xp_into)} XP to ${s.level + 1}`;
    requestAnimationFrame(() => { $('hud-xpfill').style.width = `${(100 * s.xp_into) / s.xp_for_next}%`; });
  }

  function goalUnit(g) { return g?.metric === 'body_fat' ? '%' : 'lb'; }
  const isBossDay = (d) => data.goals.some((g) => g.end_date === d && g.status !== 'abandoned');

  function renderHero() {
    const g = data.goal;
    if (!g) { $('quest-title').textContent = 'No goal yet. Tell Claude what you’re going for.'; return; }
    const p = g.progress, u = goalUnit(g);
    const fmtV = (v) => (v == null ? '—' : u === '%' ? `${f1(v)}%` : f1(v));
    document.title = `CamQuest · ${g.name}`;
    $('quest-name').textContent = `Main quest · ${g.name}${g.status === 'planned' ? ' (starts ' + fmtShort(utc(g.start_date)) + ')' : ''}`;
    const verb = p.direction === 'up' ? 'Gain' : g.metric === 'body_fat' ? 'Cut' : 'Drop';
    const amount = p.start != null && g.target_value != null ? `${f1(Math.abs(g.target_value - p.start)).replace(/\.0$/, '')} ${u === '%' ? 'points of body fat' : 'lb'}` : null;
    const title = $('quest-title');
    title.replaceChildren(amount ? `${verb} ${amount} by ${g.deadline_label || fmtShort(utc(g.end_date))}.` : `${g.name}.`, el('br'),
      el('span', {class: 'grad'}, g.reward ? (p.reached ? `${g.reward} unlocked.` : `Earn the ${g.reward}.`) : 'Make it count.'));
    countTo($('days-left'), p.days_left);
    $('countdown-label').replaceChildren(`day${p.days_left === 1 ? '' : 's'} until`, el('br'), g.deadline_label || fmtShort(utc(g.end_date)));
    $('w-start').textContent = fmtV(p.start);
    $('w-now').textContent = fmtV(p.current);
    $('w-goal').textContent = g.target_value != null ? (u === '%' ? `${f1(g.target_value)}%` : f0(g.target_value)) : '—';
    const pace = $('pace');
    pace.replaceChildren();
    if (p.start == null) pace.append(g.metric === 'body_fat' ? 'Log a body fat reading to start the clock.' : 'Log a weigh-in to start the clock.');
    else if (p.reached) pace.append(el('b', {style: `color:${C.good}`}, 'Target hit.'), ` ${g.reward ? `Go get the ${g.reward}.` : 'Nice work.'}`);
    else {
      const moved = Math.abs(p.current - p.start) * (Math.sign(p.current - p.start) === (p.direction === 'up' ? 1 : -1) ? 1 : -1);
      pace.append(el('b', {}, f1(Math.max(0, moved))), ` of ${f1(Math.abs(p.target - p.start))} ${u} done, `, el('b', {}, f1(p.to_go)), ' to go. ');
      if (p.needed_per_week != null) pace.append('Pace needed: ', el('b', {}, `${f1(p.needed_per_week)} ${u}/week`), '. ');
      if (p.trend?.projected_date) {
        const ahead = p.trend.projected_date <= g.end_date;
        pace.append('At your current trend you hit it on ', el('b', {style: `color:${ahead ? C.good : C.bad}`}, fmtShort(utc(p.trend.projected_date))), ahead ? '. Ahead of schedule.' : '. Push a little harder.');
      } else pace.append('A few more readings and I’ll project your finish date.');
    }
    drawReward($('ipad'), g);
  }

  function drawReward(node, g) {
    const p = g.progress, pct = p.pct || 0;
    const W = 300, H = 400, bz = 16, sw = W - 2 * bz, sh = H - 2 * bz;
    const svg = d3.create('svg').attr('viewBox', `0 0 ${W} ${H}`).attr('width', '100%');
    const defs = svg.append('defs');
    const gr = defs.append('linearGradient').attr('id', 'ipadfill').attr('x1', 0).attr('y1', 1).attr('x2', 0.4).attr('y2', 0);
    [['0', '#ff6b3d'], ['.5', '#ff3d8b'], ['1', '#a855f7']].forEach(([o, c]) => gr.append('stop').attr('offset', o).attr('stop-color', c));
    defs.append('clipPath').attr('id', 'ipadclip').append('rect').attr('x', bz).attr('y', bz).attr('width', sw).attr('height', sh).attr('rx', 14);
    defs.append('filter').attr('id', 'glow').attr('x', '-30%').attr('y', '-30%').attr('width', '160%').attr('height', '160%').append('feGaussianBlur').attr('stdDeviation', 18);
    svg.append('rect').attr('x', 20).attr('y', 30).attr('width', W - 40).attr('height', H - 50).attr('rx', 30).attr('fill', '#ff3d8b').attr('opacity', 0.25 + 0.35 * pct).attr('filter', 'url(#glow)');
    svg.append('rect').attr('width', W).attr('height', H).attr('rx', 30).attr('fill', '#22222e').attr('stroke', '#3a3a4e').attr('stroke-width', 2);
    svg.append('rect').attr('x', bz).attr('y', bz).attr('width', sw).attr('height', sh).attr('rx', 14).attr('fill', '#07070b');
    const h = sh * pct;
    const r = svg.append('g').attr('clip-path', 'url(#ipadclip)').append('rect').attr('x', bz).attr('width', sw).attr('fill', 'url(#ipadfill)');
    if (reduced || !firstRender) r.attr('y', bz + sh - h).attr('height', h);
    else r.attr('y', bz + sh).attr('height', 0).transition().delay(300).duration(1400).ease(d3.easeCubicOut).attr('y', bz + sh - h).attr('height', h);
    // One tick per whole unit of the goal (per pound, or per point of body fat), up to 8.
    const span = p.start != null && p.target != null ? Math.abs(p.target - p.start) : 4;
    const steps = Math.max(1, Math.min(8, Math.round(span)));
    const u = goalUnit(g);
    for (let i = 1; i < steps; i++) {
      const y = bz + sh - (sh * i) / steps;
      svg.append('line').attr('x1', bz + 12).attr('x2', bz + 30).attr('y1', y).attr('y2', y).attr('stroke', '#ffffff').attr('opacity', 0.25);
      svg.append('text').attr('x', bz + 36).attr('y', y + 4).text(`${f1((span * i) / steps).replace(/\.0$/, '')} ${u}`).attr('fill', '#ffffff').attr('opacity', 0.45).attr('font-size', 12).attr('font-family', 'Inter');
    }
    svg.append('circle').attr('cx', W / 2).attr('cy', 8).attr('r', 2.5).attr('fill', '#55556a');
    const done = pct >= 1;
    const ly = bz + sh * (steps >= 3 ? 1.5 / steps : 0.42);
    svg.append('text').attr('x', W / 2).attr('y', ly - 52).attr('text-anchor', 'middle').text(g.reward_icon || '🎁').attr('font-size', 34);
    svg.append('text').attr('x', W / 2).attr('y', ly + 8).attr('text-anchor', 'middle').text(done ? '🔓' : `${Math.round(pct * 100)}%`)
      .attr('font-family', 'Unbounded').attr('font-weight', 800).attr('font-size', done ? 72 : 58).attr('fill', '#fff');
    svg.append('text').attr('x', W / 2).attr('y', ly + 34).attr('text-anchor', 'middle').text(done ? 'GO GET IT' : 'UNLOCKED')
      .attr('font-family', 'Unbounded').attr('font-size', 13).attr('letter-spacing', '.2em').attr('fill', '#fff').attr('opacity', 0.75);
    if (g.reward) svg.append('text').attr('x', W / 2).attr('y', H - bz - 16).attr('text-anchor', 'middle').text(g.reward.toUpperCase())
      .attr('font-family', 'Unbounded').attr('font-size', 11).attr('letter-spacing', '.18em').attr('fill', '#fff').attr('opacity', pct > 0.08 ? 0.9 : 0.4);
    node.replaceChildren(svg.node());
  }

  // ----- targets for any date (goal, then phase) -----
  const workedOut = (d) => (d.miles || 0) > 0 || (d.lift || 0) > 0 || (d.exercise_cal || 0) > 0;
  const phaseOf = (g, d) => (g?.phases || []).find((p) => p.start_date <= d && d <= p.end_date) || null;
  const goalOn = (d) => data.goals.filter((g) => g.start_date <= d && d <= g.end_date && g.status !== 'abandoned').sort((a, b) => b.start_date.localeCompare(a.start_date))[0] || data.goal;
  function targetsOn(d) {
    const g = goalOn(d), t = {...(g?.targets || {})}, p = phaseOf(g, d);
    if (p) { t.cal = p.rest_cal ?? t.cal; t.workout_cal = p.workout_cal ?? t.workout_cal; t.protein = p.protein ?? t.protein; }
    t.phase = p?.name || null;
    return t;
  }

  // ----- day view -----
  const lastDay = () => d3.max([data.today, ...data.goals.filter((g) => g.status !== 'abandoned').map((g) => g.end_date)]);
  function dayRow(date) { return data.stats.days.find((d) => d.date === date); }
  function rawDay(date) { return data.days.find((d) => d.date === date) || {}; }

  function select(date, scroll) {
    selected = date;
    history.replaceState(null, '', date === data.today ? location.pathname : `#${date}`);
    if (date.slice(0, 7) !== calMonth) calMonth = date.slice(0, 7);
    renderDay(); renderCalendar();
    if (scroll) $('day').scrollIntoView({behavior: reduced ? 'auto' : 'smooth', block: 'start'});
  }

  function renderDay() {
    const s = dayRow(selected), raw = rawDay(selected), T = {...data.targets, ...(s?.targets || targetsOn(selected))};
    const first = data.stats.days[0]?.date || data.today;
    const isToday = selected === data.today, isFuture = selected > data.today, isBoss = isBossDay(selected);
    $('day-eyebrow').textContent = isBoss ? 'Boss fight' : isToday ? 'Today' : isFuture ? 'Coming up' : `${Math.round((Date.parse(data.today) - Date.parse(selected)) / 864e5)} days ago`;
    if (T.phase) $('day-eyebrow').textContent += ` · ${T.phase}`;
    $('day-date').textContent = fmtLong(utc(selected));
    $('prev-day').disabled = selected <= first;
    $('next-day').disabled = selected >= lastDay();
    $('go-today').hidden = isToday;

    const foods = data.foods.filter((f) => f.date === selected);
    const calories = d3.sum(foods, (f) => f.calories), protein = d3.sum(foods, (f) => f.protein_g);
    const budget = s?.budget ?? (T.workout_cal != null ? (workedOut(raw) ? T.workout_cal : T.cal) : Math.round(T.cal + T.eatback * (raw.exercise_cal || 0)));
    const water = raw.water_oz || 0, sleep = raw.sleep_hr || 0;

    // rank
    const rank = s?.rank;
    $('rank').dataset.r = rank || '';
    $('rank').querySelector('.rank-letter').textContent = rank || (isFuture ? '?' : '—');
    if (s?.score != null) countTo($('score'), s.score, {key: 'score-' + selected}); else $('score').textContent = '—';
    $('day-xp').textContent = s?.xp ? `+${f0(s.xp)} XP earned` : isFuture ? 'XP waiting to be earned' : 'No XP yet';

    // rings
    const rings = [
      {name: 'Calories', v: calories, t: budget, c: calories > budget ? C.bad : C.cal, txt: `${f0(calories)}`, of: `/ ${f0(budget)}`},
      {name: 'Protein', v: protein, t: T.protein, c: C.pro, txt: `${f0(protein)} g`, of: `/ ${f0(T.protein)} g`},
      {name: 'Water', v: water, t: T.water, c: C.water, txt: `${f0(water)} oz`, of: `/ ${f0(T.water)} oz`},
      {name: 'Sleep', v: sleep, t: T.sleep, c: C.sleep, txt: sleep ? hm(sleep) : '—', of: `/ ${f1(T.sleep)} h`},
    ];
    const S = 220, sw = 13, gap = 4, cx = S / 2;
    const svg = d3.create('svg').attr('viewBox', `0 0 ${S} ${S}`);
    rings.forEach((r, i) => {
      const rad = cx - sw / 2 - i * (sw + gap);
      svg.append('circle').attr('cx', cx).attr('cy', cx).attr('r', rad).attr('fill', 'none').attr('stroke', r.c).attr('stroke-opacity', 0.16).attr('stroke-width', sw);
      const p = Math.max(0, Math.min(1, r.t ? r.v / r.t : 0));
      if (p > 0) {
        const arc = svg.append('circle').attr('cx', cx).attr('cy', cx).attr('r', rad).attr('fill', 'none').attr('stroke', r.c).attr('stroke-width', sw)
          .attr('stroke-linecap', 'round').attr('pathLength', 100).attr('transform', `rotate(-90 ${cx} ${cx})`);
        if (p >= 1) arc.attr('filter', 'drop-shadow(0 0 6px ' + r.c + ')');
        if (reduced) arc.attr('stroke-dasharray', `${p * 100} 100`);
        else arc.attr('stroke-dasharray', '0 100').transition().delay(100 + i * 120).duration(1000).ease(d3.easeCubicOut).attr('stroke-dasharray', `${Math.max(0.5, p * 100)} 100`);
      }
    });
    const left = budget - calories;
    svg.append('text').attr('x', cx).attr('y', cx + 4).attr('text-anchor', 'middle').text(f0(Math.abs(left)))
      .attr('font-family', 'Unbounded').attr('font-weight', 700).attr('font-size', 22).attr('fill', left < 0 ? C.bad : '#fff');
    svg.append('text').attr('x', cx).attr('y', cx + 20).attr('text-anchor', 'middle').text(left < 0 ? 'CAL OVER' : 'CAL LEFT')
      .attr('font-size', 8.5).attr('letter-spacing', '.12em').attr('fill', C.muted).attr('font-family', 'Inter').attr('font-weight', 700);
    const bonus = budget - T.cal;
    const legend = el('div', {}, el('ul', {class: 'ring-legend'}, rings.map((r) => el('li', {}, el('i', {style: `background:${r.c}`}), el('span', {}, r.name), el('span', {}, el('b', {}, r.txt), ' ', el('span', {class: 'of'}, r.of))))),
      el('p', {class: `splurge${bonus ? ' on' : ''}`}, T.workout_cal != null
        ? (bonus > 0 ? `🔥 Workout day: ${f0(T.workout_cal)} cal budget (+${f0(bonus)})` : `Rest day budget ${f0(T.cal)}. Work out to unlock ${f0(T.workout_cal)}.`)
        : bonus ? `🔥 +${f0(bonus)} cal earned from today’s workout` : isFuture ? 'Work out to earn bonus calories.' : 'No workout yet. Every one raises today’s budget.'));
    $('rings').replaceChildren(svg.node(), legend);

    // quests
    const quests = [
      {icon: '🎯', name: 'Stay under budget', v: calories, t: budget, val: `${f0(calories)} / ${f0(budget)} cal`, done: calories > 0 && calories <= budget, over: calories > budget, xp: 50, color: C.cal},
      {icon: '💪', name: `Hit ${f0(T.protein)} g protein`, v: protein, t: T.protein, val: `${f0(protein)} / ${f0(T.protein)} g`, done: protein >= T.protein, xp: 50, color: C.pro},
      {icon: '💧', name: `Drink ${f0(T.water)} oz`, v: water, t: T.water, val: `${f0(water)} / ${f0(T.water)} oz`, done: water >= T.water, xp: 50, color: C.water},
      {icon: '😴', name: `Sleep ${f1(T.sleep)} h`, v: sleep, t: T.sleep, val: sleep ? `${hm(sleep)}` : 'not logged', done: sleep >= T.sleep, xp: 50, color: C.sleep},
      {icon: '⚖️', name: 'Weigh in', bonus: true, v: raw.weight_lb != null ? 1 : 0, t: 1, val: raw.weight_lb != null ? `${f1(raw.weight_lb)} lb` : 'after your workout', done: raw.weight_lb != null, xp: 25, color: C.move},
      {icon: '🏋️', name: 'Lift', bonus: true, v: raw.lift || 0, t: 1, val: raw.lift ? `${raw.lift} session${raw.lift > 1 ? 's' : ''}${raw.lift_min ? ` · ${f0(raw.lift_min)} min` : ''}` : 'any strength work', done: (raw.lift || 0) > 0, xp: 30, color: '#fb923c'},
      {icon: '🧘', name: 'Stretch or yoga', bonus: true, v: raw.stretch || 0, t: 1, val: raw.stretch ? `${raw.stretch} session${raw.stretch > 1 ? 's' : ''}${raw.stretch_min ? ` · ${f0(raw.stretch_min)} min` : ''}` : 'even 10 minutes', done: (raw.stretch || 0) > 0, xp: 20, color: '#f472b6'},
      {icon: '💊', name: 'Take your multi', bonus: true, v: foods.some((f) => f.meal === 'supplement') ? 1 : 0, t: 1, val: foods.some((f) => f.meal === 'supplement') ? 'taken' : 'not yet', done: foods.some((f) => f.meal === 'supplement'), xp: 10, color: '#34d399'},
      {icon: '👟', name: 'Move', bonus: true, v: raw.miles || 0, t: 2, val: raw.miles ? `${f1(raw.miles)} mi · ${f0(raw.exercise_cal || 0)} cal` : 'any run counts', done: (raw.miles || 0) > 0, xp: 20, color: C.move},
    ];
    const main = quests.filter((q) => !q.bonus && q.done).length;
    $('quest-count').textContent = `${main}/4${quests.filter((q) => q.bonus && q.done).length ? ' + bonus' : ''}`;
    $('quests').replaceChildren(...quests.map((q) => {
      const bar = el('span', {style: `background:${q.over ? C.bad : q.color}`});
      const li = el('li', {class: `quest${q.done ? ' done' : ''}${q.over ? ' over' : ''}`},
        el('span', {class: 'q-icon'}, q.done ? '✓' : q.icon),
        el('span', {class: 'q-name'}, q.name, el('span', {class: 'q-xp'}, `${q.bonus ? 'bonus ' : ''}+${q.xp}${q.name === 'Move' ? '/mi' : ''} XP`)),
        el('span', {class: 'q-val'}, q.val),
        el('span', {class: 'q-bar'}, bar));
      requestAnimationFrame(() => requestAnimationFrame(() => { bar.style.width = `${Math.min(100, (100 * q.v) / (q.t || 1))}%`; }));
      return li;
    }));

    // fuel log
    $('fuel-total').textContent = foods.length ? `${foods.length} ${foods.length === 1 ? 'item' : 'items'} · ${f0(calories)} cal · ${f0(protein)} g protein` : '';
    const fuel = $('fuel');
    if (!foods.length && !water) {
      fuel.replaceChildren(el('div', {class: 'empty'}, el('big', {}, isBoss ? (data.goals.find((x) => x.end_date === selected)?.reward_icon || '🏁') : isFuture ? '🗓️' : '🍽️'),
        isBoss ? (() => { const g = data.goals.find((x) => x.end_date === selected); return `${g.deadline_label || 'Deadline'}. Final ${g.metric === 'body_fat' ? 'reading' : 'weigh-in'}.${g.reward ? ` Then the ${g.reward}.` : ''}`; })() : isFuture ? 'This day hasn’t happened yet.' : 'Nothing logged. Tell Claude what you ate.'));
    } else {
      const maxCal = d3.max(foods, (f) => f.calories) || 1;
      const tracked = d3.sum(foods, (f) => f.water_oz || 0), untracked = Math.max(0, water - tracked);
      const row = (f) => el('div', {class: 'food', style: `--w:${(100 * f.calories) / maxCal}%`},
        el('span', {class: 'f-item'}, f.item, f.water_oz ? el('span', {class: 'f-water'}, `💧 ${f0(f.water_oz)} oz`) : null),
        el('span', {class: `f-pro${f.protein_g ? '' : ' zero'}`}, `${f0(f.protein_g)} g`),
        el('span', {class: 'f-cal'}, f0(f.calories)));
      fuel.replaceChildren(...MEAL_ORDER.map((m) => {
        const items = foods.filter((f) => (f.meal || null) === m);
        const isDrinks = m === 'drink';
        if (!items.length && !(isDrinks && untracked)) return null;
        const head = isDrinks
          ? el('span', {}, `${f0(d3.sum(items, (f) => f.calories))} cal · `, el('b', {class: 'h2o'}, `${f0(water)} / ${f0(T.water)} oz`))
          : el('span', {}, `${f0(d3.sum(items, (f) => f.calories))} cal · ${f0(d3.sum(items, (f) => f.protein_g))} g`);
        const hydro = isDrinks ? el('div', {class: 'h2o-bar'}, el('span', {style: `width:${Math.min(100, (100 * water) / T.water)}%`})) : null;
        return el('div', {class: 'meal'}, el('div', {class: 'meal-head'}, MEAL_NAME[m], head), hydro, items.map(row),
          isDrinks && untracked ? el('div', {class: 'food untracked'}, el('span', {class: 'f-item'}, 'Other water (not itemised)', el('span', {class: 'f-water'}, `💧 ${f0(untracked)} oz`)), el('span'), el('span', {class: 'f-cal'}, '0')) : null);
      }).filter(Boolean));
    }
    const extras = [];
    if (raw.exercise || raw.miles) extras.push(el('div', {class: 'extra'}, el('span', {class: 'lbl'}, '👟 Workout'), el('p', {}, raw.exercise || `${f1(raw.miles)} mi`, raw.exercise_cal ? ` · ${f0(raw.exercise_cal)} cal` : '')));
    if (raw.lift) extras.push(el('div', {class: 'extra'}, el('span', {class: 'lbl'}, '🏋️ Lifting'), el('p', {}, `${raw.lift} session${raw.lift > 1 ? 's' : ''}`, raw.lift_min ? ` · ${f0(raw.lift_min)} min` : '')));
    if (raw.body_fat != null) extras.push(el('div', {class: 'extra'}, el('span', {class: 'lbl'}, '📐 Body fat'), el('p', {}, `${f1(raw.body_fat)}%`)));
    if (raw.stretch) extras.push(el('div', {class: 'extra'}, el('span', {class: 'lbl'}, '🧘 Stretch / yoga'), el('p', {}, `${raw.stretch} session${raw.stretch > 1 ? 's' : ''}`, raw.stretch_min ? ` · ${f0(raw.stretch_min)} min` : '')));
    if (raw.weight_lb != null) extras.push(el('div', {class: 'extra'}, el('span', {class: 'lbl'}, '⚖️ Weigh-in'), el('p', {}, `${f1(raw.weight_lb)} lb`)));
    if (raw.sleep_hr != null) extras.push(el('div', {class: 'extra'}, el('span', {class: 'lbl'}, '😴 Slept'), el('p', {}, hm(raw.sleep_hr))));
    if (raw.note) extras.push(el('div', {class: 'extra note'}, el('span', {class: 'lbl'}, '📝 Note'), el('p', {}, raw.note)));
    $('extras').replaceChildren(...extras);
    renderWeek(s?.week || weekStart(selected));
  }

  // ----- weekly workout quest -----
  function weekStart(iso) { const d = utc(iso); return addDays(iso, -((d.getUTCDay() + 6) % 7)); }
  function renderWeek(ws) {
    const w = data.stats.weeks.find((x) => x.week_start === ws) || {week_start: ws, workouts: 0, target: data.targets.workouts || 3, hit: false, bonus_cal: 0, days: []};
    const byDate = new Map(data.stats.days.map((d) => [d.date, d]));
    const dates = d3.range(7).map((i) => addDays(ws, i));
    const isCurrent = dates.includes(data.today), over = Math.max(0, w.workouts - w.target), left = Math.max(0, w.target - w.workouts);
    const pips = dates.map((d) => {
      const r = byDate.get(d), on = r?.workout;
      const icon = on ? ((r.lift || 0) > 0 ? '🏋️' : (r.miles || 0) > 0 ? '👟' : '🔥') : '';
      return el('span', {class: `pip${on ? ' on' : ''}${d === data.today ? ' today' : ''}${d > data.today ? ' future' : ''}`, title: fmtLong(utc(d))},
        el('span', {class: 'pip-dot'}, icon), el('span', {class: 'pip-day'}, fmtDow(utc(d)).slice(0, 2)));
    });
    const msg = w.hit
      ? (over ? `Quest complete, plus ${over} bonus workout${over > 1 ? 's' : ''}. +${f0(150 + 50 * over)} XP this week.` : 'Quest complete. Every extra workout is +50 XP and more calories.')
      : isCurrent ? `${left} more to complete it (+150 XP). Every workout after that is +50 XP.` : dates[6] < data.today ? `Missed by ${left}.` : `${w.target} workouts to go.`;
    $('week-card').className = `card week-card${w.hit ? ' done' : ''}`;
    $('week-card').replaceChildren(
      el('div', {class: 'wk-main'},
        el('p', {class: 'eyebrow', style: 'color:var(--move)'}, `Weekly quest · ${fmtShort(utc(ws))} – ${fmtShort(utc(dates[6]))}`),
        el('div', {class: 'wk-count'}, el('b', {}, w.workouts), el('span', {}, `/ ${w.target} workouts`), w.hit ? el('span', {class: 'wk-check'}, '✓') : null),
        el('p', {class: 'wk-msg'}, msg)),
      el('div', {class: 'wk-pips'}, pips),
      el('div', {class: 'wk-bonus'}, el('span', {class: 'lbl'}, 'Splurge earned'), el('b', {}, `+${f0(w.bonus_cal)}`), el('span', {class: 'lbl'}, 'bonus calories this week')));
  }

  // ----- streaks -----
  function renderStreaks() {
    const s = data.stats.streaks || {}, b = data.stats.best_streaks || {}, w = data.stats.last7 || {};
    const defs = [['logging', '🔥', 'days logging'], ['budget', '🎯', 'under budget'], ['protein', '💪', 'protein days'], ['water', '💧', 'water days'],
      ['weekly_workouts', '📅', `weeks at ${data.targets.workouts || 3}+ workouts`],
      ['sleep', '😴', 'good nights'], ['run', '👟', 'run days'], ['lift', '🏋️', 'lift days'], ['stretch', '🧘', 'stretch days'], ['vitamin', '💊', 'vitamin days'], ['weigh_in', '⚖️', 'weigh-ins']];
    $('streak-grid').replaceChildren(...defs.map(([k, icon, lbl]) => {
      const n = s[k] || 0;
      const num = el('span', {class: 'stat-num', id: `st-${k}`}, '0');
      const card = el('div', {class: `streak${n >= 2 ? ' hot' : ''}${n === 0 ? ' cold' : ''}`},
        el('div', {class: 's-top'}, el('span', {class: 's-icon'}, icon), el('span', {class: 's-best'}, `best ${b[k] || 0}`)), num, el('div', {class: 's-lbl'}, lbl),
        k === 'weekly_workouts'
          ? el('div', {class: 's-week'}, el('b', {}, data.stats.this_week?.workouts ?? 0), ` of ${data.stats.this_week?.target ?? 3} this week`)
          : el('div', {class: 's-week'}, el('b', {}, w[k] ?? 0), ' of last 7 days'));
      countTo(num, n);
      return card;
    }));
    renderHabits();
  }

  // ----- last 7 days habit grid -----
  function renderHabits() {
    const byDate = new Map(data.stats.days.map((d) => [d.date, d]));
    const first = data.stats.days[0]?.date || data.today;
    const dates = d3.range(6, -1, -1).map((i) => addDays(data.today, -i));
    $('habit-range').textContent = `${fmtShort(utc(dates[0]))} – ${fmtShort(utc(dates[6]))}`;
    const habits = [
      ['👟', 'Run', (d) => (d.miles || 0) > 0, C.move],
      ['🏋️', 'Lift', (d) => (d.lift || 0) > 0, '#fb923c'],
      ['🧘', 'Stretch / yoga', (d) => (d.stretch || 0) > 0, '#f472b6'],
      ['💊', 'Multivitamin', (d) => (d.vitamin || 0) > 0, '#34d399'],
      ['⚖️', 'Weigh-in', (d) => d.weight_lb != null, '#a78bfa'],
      ['🎯', 'Under budget', (d) => d.hit?.calories, C.cal],
      ['💪', 'Protein', (d) => d.hit?.protein, C.pro],
      ['💧', 'Water', (d) => d.hit?.water, C.water],
      ['😴', 'Sleep', (d) => d.hit?.sleep, C.sleep],
    ];
    const kids = [el('span'), ...dates.map((d) => el('span', {class: `h-day${d === data.today ? ' today' : ''}`}, fmtDow(utc(d)).slice(0, 2))), el('span')];
    for (const [icon, name, fn, color] of habits) {
      let n = 0;
      kids.push(el('span', {class: 'h-name'}, el('span', {}, icon), el('span', {}, name)));
      for (const d of dates) {
        const row = byDate.get(d), on = row && fn(row);
        if (on) n += 1;
        kids.push(el('span', {class: `h-cell${on ? ' on' : ''}${d < first ? ' pre' : ''}`, title: `${name} · ${fmtShort(utc(d))}${on ? ' ✓' : ''}`,
          style: on ? `background:${color};box-shadow:0 0 10px ${color}55` : null}));
      }
      kids.push(el('span', {class: 'h-count'}, n, el('small', {}, '/7')));
    }
    $('habit-grid').replaceChildren(...kids);
  }

  // ----- calendar: one month at a time -----
  let calMonth = null;
  function renderCalendar() {
    const first = data.stats.days[0]?.date || data.today, last = lastDay();
    if (!calMonth) calMonth = selected.slice(0, 7);
    const m0 = d3.utcMonth.floor(utc(calMonth + '-01')), mEnd = d3.utcMonth.offset(m0, 1);
    $('cal-month').textContent = d3.utcFormat('%B %Y')(m0);
    $('cal-prev').disabled = calMonth <= first.slice(0, 7);
    $('cal-next').disabled = calMonth >= last.slice(0, 7);
    const byDate = new Map(data.stats.days.map((d) => [d.date, d]));
    const kids = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((w) => el('div', {class: 'wd'}, w));
    for (let d = d3.utcSunday.floor(m0); d < d3.utcSunday.ceil(mEnd); d = d3.utcDay.offset(d, 1)) {
      const iso = d.toISOString().slice(0, 10), s = byDate.get(iso);
      const other = d < m0 || d >= mEnd;
      const out = iso < first || iso > last || other, future = iso > data.today;
      const boss = data.goals.find((g) => g.end_date === iso && g.status !== 'abandoned');
      const cls = ['tile', out && 'out', other && 'other', future && !boss && 'future', iso === data.today && 'today', iso === selected && 'sel', boss && 'boss', s?.rank && `r-${s.rank}`].filter(Boolean).join(' ');
      const dots = el('span', {class: 't-dots'}, ['calories', 'protein', 'water', 'sleep'].map((k, i) => el('i', {style: s?.hit?.[k] ? `background:${[C.cal, C.pro, C.water, C.sleep][i]}` : null})));
      const tags = `${(s?.miles || 0) > 0 ? '👟' : ''}${(s?.lift || 0) > 0 ? '🏋️' : ''}${(s?.stretch || 0) > 0 ? '🧘' : ''}${(s?.vitamin || 0) > 0 ? '💊' : ''}${s?.weight_lb != null ? '⚖️' : ''}`;
      kids.push(el('button', {class: cls, type: 'button', disabled: out || null, 'aria-label': `${fmtLong(d)}${s?.rank ? `, rank ${s.rank}` : ''}`, onclick: () => !out && select(iso, true)},
        el('span', {class: 't-top'}, el('span', {class: 't-n'}, d3.utcFormat('%-d')(d)), el('span', {class: 't-tags'}, other ? '' : tags)),
        boss ? el('span', {class: 't-rank'}, boss.reward_icon || '🏁') : el('span', {class: `t-rank${s?.rank ? ` r-${s.rank}` : ''}`}, other ? '' : s?.rank || (future && !out ? '·' : '')),
        boss ? el('span', {class: 't-boss'}, 'BOSS') : s?.logged && !other ? dots : el('span')));
    }
    $('cal').replaceChildren(...kids);
  }

  // ----- roadmap: every goal and phase on one timeline -----
  function renderRoadmap() {
    const PAL = ['#ff6b3d', '#5b8cff', '#22d3c5', '#f5c542', '#c084fc', '#f472b6'];
    const segs = [];
    for (const g of [...data.goals].filter((x) => x.status !== 'abandoned').sort((a, b) => a.start_date.localeCompare(b.start_date))) {
      const parts = g.phases?.length ? g.phases : [{name: g.name, start_date: g.start_date, end_date: g.end_date, rest_cal: g.targets.cal, workout_cal: g.targets.workout_cal}];
      for (const p of parts) segs.push({...p, goal: g, protein: p.protein ?? g.targets.protein});
    }
    if (!segs.length) { $('roadmap').hidden = true; return; }
    $('roadmap').hidden = false;
    const t0 = Date.parse(segs[0].start_date), t1 = Date.parse(addDays(segs.at(-1).end_date, 1)), span = t1 - t0;
    const pos = (d) => (100 * (Date.parse(d) - t0)) / span;
    $('roadmap-range').textContent = `${fmtShort(utc(segs[0].start_date))} ${segs[0].start_date.slice(0, 4)} – ${fmtShort(utc(segs.at(-1).end_date))} ${segs.at(-1).end_date.slice(0, 4)}`;
    const bar = el('div', {class: 'rm-bar'}, segs.map((p, i) => el('span', {class: 'rm-seg', title: p.name,
      style: `left:${pos(p.start_date)}%;width:${pos(addDays(p.end_date, 1)) - pos(p.start_date)}%;background:${PAL[i % PAL.length]}`})));
    if (data.today >= segs[0].start_date && data.today <= segs.at(-1).end_date) bar.append(el('span', {class: 'rm-now', style: `left:${pos(data.today)}%`}, el('b', {}, 'You')));
    const months = d3.utcMonth.range(d3.utcMonth.ceil(new Date(t0)), new Date(t1));
    const ticks = el('div', {class: 'rm-ticks'}, months.map((m) => el('span', {style: `left:${pos(m.toISOString().slice(0, 10))}%`}, d3.utcFormat('%b')(m))));
    const rows = segs.map((p, i) => {
      const state = data.today > p.end_date ? 'done' : data.today >= p.start_date ? 'now' : 'next';
      const days = Math.round((Date.parse(p.end_date) - Date.parse(p.start_date)) / 864e5) + 1;
      return el('div', {class: `rm-row ${state}`},
        el('i', {style: `background:${PAL[i % PAL.length]}`}),
        el('div', {class: 'rm-name'}, el('b', {}, p.name), el('span', {class: 'muted small'}, `${p.goal.reward_icon || ''} ${p.goal.name} · ${fmtShort(utc(p.start_date))} – ${fmtShort(utc(p.end_date))} · ${days} days`)),
        el('div', {class: 'rm-cals'},
          el('span', {}, el('span', {class: 'lbl'}, 'Rest '), el('b', {}, p.rest_cal != null ? f0(p.rest_cal) : '—')),
          el('span', {}, el('span', {class: 'lbl'}, 'Workout '), el('b', {}, p.workout_cal != null ? f0(p.workout_cal) : '—')),
          el('span', {}, el('span', {class: 'lbl'}, 'Protein '), el('b', {}, `${f0(p.protein)} g`))),
        el('span', {class: `rm-state s-${state}`}, state === 'now' ? 'Now' : state === 'done' ? 'Done' : 'Up next'));
    });
    $('roadmap-body').replaceChildren(el('div', {class: 'rm-track'}, bar, ticks), el('div', {class: 'rm-rows'}, rows));
  }

  // ----- quest log: every goal -----
  function renderQuestLog() {
    const goals = [...data.goals].sort((a, b) => b.start_date.localeCompare(a.start_date));
    $('questlog-count').textContent = `${goals.filter((g) => g.progress.reached).length} of ${goals.length} won`;
    $('questlog').replaceChildren(...goals.map((g) => {
      const p = g.progress, u = goalUnit(g), cur = g.id === data.stats.current_goal_id;
      const status = p.reached ? 'Won' : g.status === 'completed' ? 'Done' : g.status === 'missed' ? 'Missed' : g.status === 'abandoned' ? 'Dropped' : g.status === 'planned' ? 'Up next' : 'In progress';
      const result = p.start == null ? 'No readings yet' : p.change == null ? '' : `${p.change > 0 ? '+' : ''}${f1(p.change)} ${u}${p.target != null ? ` · target ${f1(p.target).replace(/\.0$/, '')} ${u}` : ''}`;
      return el('div', {class: `qlog${cur ? ' cur' : ''}${p.reached ? ' won' : ''}`},
        el('span', {class: 'ql-icon'}, g.reward_icon || '🎯'),
        el('div', {class: 'ql-main'},
          el('div', {class: 'ql-top'}, el('b', {}, g.name), el('span', {class: `ql-status s-${status.replace(' ', '').toLowerCase()}`}, status)),
          el('div', {class: 'ql-sub'}, `${fmtShort(utc(g.start_date))} – ${fmtShort(utc(g.end_date))}${g.end_date.slice(0, 4) !== g.start_date.slice(0, 4) ? ` ${g.end_date.slice(0, 4)}` : ''}${g.reward ? ` · Reward: ${g.reward}` : ''}`),
          el('div', {class: 'ql-bar'}, el('span', {style: `width:${Math.round(100 * (p.pct || 0))}%`})),
          el('div', {class: 'ql-sub'}, result)));
    }));
  }

  // ----- achievements -----
  function renderAchievements() {
    const list = data.stats.achievements;
    const on = list.filter((a) => a.unlocked).sort((a, b) => (b.unlocked_on || '').localeCompare(a.unlocked_on || '') || b.xp - a.xp);
    const hidden = list.length - on.length;
    $('ach-count').textContent = `${on.length} unlocked${hidden ? ` · ${hidden} hidden` : ' · all of them'}`;
    const tiles = on.map((a) => el('div', {class: 'badge on', 'data-ach': a.id},
      el('span', {class: 'b-icon'}, a.icon),
      el('span', {class: 'b-name'}, a.name),
      el('span', {class: 'b-desc'}, a.desc),
      el('span', {class: 'b-meta'}, `✓ ${fmtShort(utc(a.unlocked_on))} · +${a.xp} XP`)));
    if (hidden) tiles.push(el('div', {class: 'badge mystery'},
      el('span', {class: 'b-icon'}, '❔'),
      el('span', {class: 'b-name'}, `${hidden} more to discover`),
      el('span', {class: 'b-desc'}, 'Keep logging. They unlock when you least expect it.'),
      el('span', {class: 'b-meta'}, `${f0(d3.sum(list.filter((a) => !a.unlocked), (a) => a.xp))} XP up for grabs`)));
    $('ach-grid').replaceChildren(...tiles);
  }

  // ----- charts -----
  // The current goal's dates; for long goals, the last six weeks plus the next two.
  function chartRange() {
    const g = data.goal, first = data.stats.days[0]?.date || data.today;
    let start = g && g.start_date > first ? g.start_date : first, end = g ? g.end_date : data.today;
    if (start > data.today) { start = addDays(data.today, -27); end = addDays(data.today, 7); }
    const span = (Date.parse(end) - Date.parse(start)) / 864e5;
    if (span > 60) {
      start = start > addDays(data.today, -41) ? start : addDays(data.today, -41);
      const cap = addDays(data.today, 14);
      end = end < cap ? end : cap;
    }
    return [start, end];
  }

  function frame(node, rows, {h = 190, yDomain, yFmt = f0}) {
    const W = Math.max(280, node.clientWidth), m = {t: 10, r: 10, b: 24, l: 34};
    const [r0, r1] = chartRange();
    const dates = d3.utcDay.range(d3.utcDay.floor(utc(r0)), d3.utcDay.offset(d3.utcDay.floor(utc(r1)), 1)).map((d) => d.toISOString().slice(0, 10));
    const x = d3.scaleBand(dates, [m.l, W - m.r]).padding(0.25);
    const y = d3.scaleLinear(yDomain, [h - m.b, m.t]).nice();
    const svg = d3.create('svg').attr('viewBox', `0 0 ${W} ${h}`);
    svg.append('g').selectAll('line').data(y.ticks(4)).join('line').attr('x1', m.l).attr('x2', W - m.r).attr('y1', y).attr('y2', y).attr('stroke', (v) => (v === 0 ? C.line2 : C.line));
    svg.append('g').selectAll('text').data(y.ticks(4)).join('text').attr('x', m.l - 6).attr('y', (v) => y(v) + 4).attr('text-anchor', 'end').text((v) => yFmt(Math.abs(v)));
    const step = Math.max(1, Math.ceil(dates.length * 44 / (W - m.l)));
    svg.append('g').selectAll('text').data(dates.filter((_, i) => i % step === 0)).join('text').attr('x', (d) => x(d) + x.bandwidth() / 2).attr('y', h - 6).attr('text-anchor', 'middle').text((d) => fmtShort(utc(d)));
    const tip = el('div', {class: 'tip', hidden: true});
    node.replaceChildren(svg.node(), tip);
    const hover = (fn) => svg.append('g').selectAll('rect').data(dates).join('rect').attr('x', (d) => x(d) - x.step() * 0.125).attr('width', x.step()).attr('y', m.t).attr('height', h - m.t - m.b).attr('fill', 'transparent')
      .on('pointerenter pointermove', (ev, d) => {
        const lines = fn(d);
        tip.replaceChildren(el('div', {class: 'd'}, `${fmtDow(utc(d))} ${fmtShort(utc(d))}`), ...lines.map((l) => el('div', {}, l)));
        tip.hidden = false;
        const [px, py] = d3.pointer(ev, node), tw = tip.offsetWidth;
        tip.style.left = `${Math.max(0, Math.min(node.clientWidth - tw, px - tw / 2))}px`;
        tip.style.top = `${Math.max(0, py - tip.offsetHeight - 12)}px`;
      })
      .on('pointerleave', () => { tip.hidden = true; })
      .on('click', (ev, d) => { if (d <= data.today) select(d, true); });
    const inRange = (d) => d >= dates[0] && d <= dates.at(-1);
    return {svg, x, y, dates, hover, W, h, m, inRange};
  }

  function barChart(id, field, target, color, unit, fmt = f0) {
    const node = $(id), [r0, r1] = chartRange(), rows = data.stats.days.filter((d) => d.logged && d.date >= r0 && d.date <= r1);
    const vals = rows.map((r) => r[field] || 0);
    const {svg, x, y, hover} = frame(node, data.stats.days, {yDomain: [0, Math.max(target * 1.2, d3.max(vals) || 0)]});
    svg.append('g').selectAll('rect').data(rows.filter((r) => r[field])).join('rect').attr('x', (r) => x(r.date)).attr('width', x.bandwidth()).attr('rx', Math.min(5, x.bandwidth() / 2))
      .attr('y', (r) => y(r[field])).attr('height', (r) => y(0) - y(r[field])).attr('fill', color).attr('fill-opacity', (r) => (r[field] >= target ? 1 : 0.45))
      .attr('filter', (r) => (r[field] >= target ? `drop-shadow(0 0 6px ${color})` : null));
    svg.append('line').attr('x1', x.range()[0]).attr('x2', x.range()[1]).attr('y1', y(target)).attr('y2', y(target)).attr('stroke', '#fff').attr('stroke-opacity', 0.5).attr('stroke-dasharray', '4 4');
    const by = new Map(rows.map((r) => [r.date, r]));
    hover((d) => [by.get(d)?.[field] ? `${fmt(by.get(d)[field])} ${unit}` : 'Not logged']);
  }

  function renderCharts() {
    const T = data.targets, g = data.goal, days = data.stats.days, [r0, r1] = chartRange();
    const inR = (d) => d.date >= r0 && d.date <= r1;
    // goal metric (weight or body fat) vs the straight path from start to target
    {
      const field = g?.metric === 'body_fat' ? 'body_fat' : 'weight_lb', u = goalUnit(g);
      $('c-weight-title').textContent = `${g?.metric === 'body_fat' ? 'Body fat' : 'Weight'} vs goal path`;
      const node = $('c-weight'), pts = days.filter((d) => d[field] != null && inR(d));
      const p = g?.progress || {};
      const vals = [...pts.map((d) => d[field]), ...(g?.target_value != null ? [g.target_value] : []), ...(p.start != null ? [p.start] : [])];
      const lo = d3.min(vals) ?? 0, hi = d3.max(vals) ?? 1;
      const {svg, x, y, hover, dates} = frame(node, days, {yDomain: [lo - 1, hi + 1], yFmt: f0});
      const cx = (d) => x(d) + x.bandwidth() / 2;
      if (g && p.start != null && g.target_value != null) {
        // The planned path, clipped to the visible dates.
        const t0 = Date.parse(g.start_date), t1 = Date.parse(g.end_date);
        const at = (d) => p.start + (g.target_value - p.start) * Math.max(0, Math.min(1, (Date.parse(d) - t0) / (t1 - t0 || 1)));
        const a = dates[0] > g.start_date ? dates[0] : g.start_date, b = dates.at(-1) < g.end_date ? dates.at(-1) : g.end_date;
        if (a <= b && x(a) != null && x(b) != null) svg.append('line').attr('x1', cx(a)).attr('x2', cx(b)).attr('y1', y(at(a))).attr('y2', y(at(b))).attr('stroke', '#fff').attr('stroke-opacity', 0.45).attr('stroke-dasharray', '4 4');
        if (x(g.end_date) != null) {
          svg.append('circle').attr('cx', cx(g.end_date)).attr('cy', y(g.target_value)).attr('r', 6).attr('fill', 'none').attr('stroke', '#ff3d8b').attr('stroke-width', 2.5);
          svg.append('text').attr('x', cx(g.end_date)).attr('y', y(g.target_value) - 10).attr('text-anchor', 'end').text(`${g.reward_icon || '🏁'} goal`).attr('fill', '#fff');
        }
      }
      if (pts.length) {
        const grad = svg.append('defs').append('linearGradient').attr('id', 'wg').attr('x1', 0).attr('y1', 0).attr('x2', 0).attr('y2', 1);
        grad.append('stop').attr('offset', 0).attr('stop-color', C.pro).attr('stop-opacity', 0.35); grad.append('stop').attr('offset', 1).attr('stop-color', C.pro).attr('stop-opacity', 0);
        svg.append('path').datum(pts).attr('d', d3.area((d) => cx(d.date), y.range()[0], (d) => y(d[field]))).attr('fill', 'url(#wg)');
        svg.append('path').datum(pts).attr('d', d3.line((d) => cx(d.date), (d) => y(d[field]))).attr('fill', 'none').attr('stroke', C.pro).attr('stroke-width', 2.5).attr('stroke-linejoin', 'round').attr('stroke-linecap', 'round');
        svg.append('g').selectAll('circle').data(pts).join('circle').attr('cx', (d) => cx(d.date)).attr('cy', (d) => y(d[field])).attr('r', 4.5).attr('fill', C.pro).attr('stroke', '#13131b').attr('stroke-width', 2);
      }
      const by = new Map(pts.map((d) => [d.date, d]));
      hover((d) => [by.get(d) ? `${f1(by.get(d)[field])} ${u}` : 'No reading']);
    }
    // energy
    {
      const node = $('c-energy'), rows = days.filter((d) => d.logged && inR(d));
      const maxIn = d3.max(rows, (r) => r.calories) || 0, maxOut = d3.max(rows, (r) => r.exercise_cal || 0) || 0;
      const {svg, x, y, hover} = frame(node, days, {yDomain: [-Math.max(300, maxOut * 1.2), Math.max(T.cal * 1.2, maxIn)]});
      const rx = Math.min(5, x.bandwidth() / 2);
      svg.append('g').selectAll('rect').data(rows.filter((r) => r.calories)).join('rect').attr('x', (r) => x(r.date)).attr('width', x.bandwidth()).attr('rx', rx)
        .attr('y', (r) => y(r.calories)).attr('height', (r) => y(0) - y(r.calories)).attr('fill', (r) => (r.calories > r.budget ? C.bad : C.cal));
      svg.append('g').selectAll('rect').data(rows.filter((r) => r.exercise_cal)).join('rect').attr('x', (r) => x(r.date)).attr('width', x.bandwidth()).attr('rx', rx)
        .attr('y', y(0)).attr('height', (r) => y(-r.exercise_cal) - y(0)).attr('fill', C.water);
      svg.append('line').attr('x1', x.range()[0]).attr('x2', x.range()[1]).attr('y1', y(T.cal)).attr('y2', y(T.cal)).attr('stroke', '#fff').attr('stroke-opacity', 0.5).attr('stroke-dasharray', '4 4');
      const by = new Map(rows.map((r) => [r.date, r]));
      hover((d) => { const r = by.get(d); return r ? [`${f0(r.calories)} of ${f0(r.budget)} cal eaten`, `${f0(r.exercise_cal || 0)} cal burned`] : ['Not logged']; });
    }
    barChart('c-protein', 'protein_g', T.protein, C.pro, 'g');
    barChart('c-water', 'water_oz', T.water, C.water, 'oz');
    barChart('c-sleep', 'sleep_hr', T.sleep, C.sleep, 'h', f1);
    // miles, as a running total within the window
    {
      const node = $('c-miles');
      let cum = 0;
      const pts = days.filter((d) => d.date <= data.today && inR(d)).map((d) => ({date: d.date, day: d.miles || 0, v: (cum += d.miles || 0)}));
      const {svg, x, y, hover} = frame(node, days, {yDomain: [0, Math.max(10, cum * 1.25)]});
      const cx = (d) => x(d) + x.bandwidth() / 2;
      svg.append('g').selectAll('rect').data(pts.filter((p) => p.day)).join('rect').attr('x', (p) => x(p.date)).attr('width', x.bandwidth()).attr('rx', Math.min(5, x.bandwidth() / 2))
        .attr('y', (p) => y(p.day)).attr('height', (p) => y(0) - y(p.day)).attr('fill', C.move).attr('fill-opacity', 0.4);
      if (pts.length) {
        svg.append('path').datum(pts).attr('d', d3.line((p) => cx(p.date), (p) => y(p.v))).attr('fill', 'none').attr('stroke', C.move).attr('stroke-width', 2.5).attr('stroke-linejoin', 'round');
        const lp = pts.at(-1);
        svg.append('circle').attr('cx', cx(lp.date)).attr('cy', y(lp.v)).attr('r', 5).attr('fill', C.move).attr('filter', `drop-shadow(0 0 6px ${C.move})`);
        const t = svg.append('text').attr('x', cx(lp.date) + 10).attr('y', y(lp.v) + 4).text(`${f1(lp.v)} mi`).attr('fill', '#fff').attr('font-weight', 700);
        if (cx(lp.date) + 10 + t.node().getComputedTextLength() > x.range()[1]) t.attr('x', cx(lp.date) - 10).attr('text-anchor', 'end');
      }
      const by = new Map(pts.map((p) => [p.date, p]));
      hover((d) => { const p = by.get(d); return p ? [`${f1(p.day)} mi that day`, `${f1(p.v)} mi total`] : ['—']; });
    }
  }

  // ---------- wiring ----------
  const shiftMonth = (n) => { calMonth = d3.utcMonth.offset(d3.utcMonth.floor(utc(calMonth + '-01')), n).toISOString().slice(0, 7); renderCalendar(); };
  $('cal-prev').addEventListener('click', () => shiftMonth(-1));
  $('cal-next').addEventListener('click', () => shiftMonth(1));
  $('prev-day').addEventListener('click', () => select(addDays(selected, -1)));
  $('next-day').addEventListener('click', () => select(addDays(selected, 1)));
  $('go-today').addEventListener('click', () => select(data.today));
  document.addEventListener('keydown', (e) => {
    if (!data || e.target.closest('input, textarea')) return;
    if (e.key === 'ArrowLeft' && !$('prev-day').disabled) select(addDays(selected, -1));
    if (e.key === 'ArrowRight' && !$('next-day').disabled) select(addDays(selected, 1));
  });
  let lastW = innerWidth, rt;
  addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => { if (innerWidth !== lastW && data) { lastW = innerWidth; renderCharts(); } }, 150); });

  load();
  setInterval(() => { if (!document.hidden) load(); }, 30000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
})();
