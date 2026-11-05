// Minimal runtime for the Thanksgiving Cut page: loads /api/data (the D1 database),
// runs the calculations, and redraws every [data-draw] element on load and resize.
(() => {
  const dark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  const colors = dark
    ? ['#e8896a', '#7fb0e6', '#43c2b8', '#b994e8', '#e2bb4f', '#e07fa8', '#8fc46b', '#a3a3a3']
    : ['#d4693f', '#3f7fc4', '#1f9a90', '#8d5ccf', '#c4931c', '#c8507f', '#5f9a3a', '#6b6b6b'];

  const store = {};
  const calcs = [];
  const draws = {};
  const listeners = [];

  const api = {
    colors,
    data: (id) => store[id] || {status: 'loading', data: [], columns: []},
    calc: (id, spec) => { calcs.push([id, spec]); },
    loader: () => {},
    draw: (name, fn) => { draws[name] = fn; },
    onData: (fn) => { listeners.push(fn); fn(); },
    params: () => ({}), setParams: () => {}, resetParams: () => {}, setLink: () => {}, refresh: () => {},
  };
  window.dash = api;

  const redraw = () => {
    listeners.forEach((fn) => { try { fn(); } catch (e) { console.error(e); } });
    for (const [name, fn] of Object.entries(draws)) {
      document.querySelectorAll(`[data-draw="${name}"]`).forEach((el) => {
        if (el.closest('[hidden]')) return;
        try { fn(el); } catch (e) { console.error(name, e); }
      });
    }
  };

  const load = async (url) => {
    try {
      const res = await fetch(url, {cache: 'no-store'});
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const d = await res.json();
      const foods = d.foods.map((f) => ({entry: String(f.id), ...f}));
      store.foods = {status: 'ok', data: foods, columns: ['entry', 'date', 'item', 'calories', 'protein_g']};
      store.days = {status: 'ok', data: d.days, columns: Object.keys(d.days[0] || {date: 1})};
    } catch (e) {
      store.foods = store.foods?.status === 'ok' ? store.foods : {status: 'error', data: [], message: String(e)};
      store.days = store.days?.status === 'ok' ? store.days : {status: 'error', data: [], message: String(e)};
    }
    compute();
  };

  const compute = () => {
    for (const [id, spec] of calcs) {
      const inputs = spec.inputs.map((i) => store[i]);
      if (inputs.some((x) => !x || x.status !== 'ok')) { store[id] = {status: 'error', data: []}; continue; }
      try { store[id] = {status: 'ok', data: spec.fn(...inputs.map((x) => x.data))}; }
      catch (e) { console.error(id, e); store[id] = {status: 'error', data: []}; }
    }
  };

  api.start = async (url) => {
    redraw();
    await load(url);
    redraw();
    // Pick up new logs without a reload: every minute while the tab is visible, and on return to the tab.
    let last = JSON.stringify(store.foods.data) + JSON.stringify(store.days.data);
    const refresh = async () => {
      if (document.hidden) return;
      await load(url);
      const now = JSON.stringify(store.foods.data) + JSON.stringify(store.days.data);
      if (now !== last) { last = now; redraw(); }
    };
    setInterval(refresh, 60000);
    document.addEventListener('visibilitychange', refresh);
    let w = window.innerWidth, t;
    window.addEventListener('resize', () => {
      clearTimeout(t);
      t = setTimeout(() => { if (window.innerWidth !== w) { w = window.innerWidth; redraw(); } }, 150);
    });
  };
})();
