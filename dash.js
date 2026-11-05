// Minimal runtime for the Thanksgiving Cut page: loads the CSVs in /data,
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

  api.start = async (sources) => {
    redraw();
    await Promise.all(Object.entries(sources).map(async ([id, url]) => {
      try {
        const rows = await d3.csv(url + '?v=' + Date.now());
        store[id] = {status: 'ok', data: rows, columns: rows.columns};
      } catch (e) {
        store[id] = {status: 'error', data: [], columns: [], message: String(e)};
      }
    }));
    for (const [id, spec] of calcs) {
      const inputs = spec.inputs.map((i) => store[i]);
      if (inputs.some((x) => !x || x.status !== 'ok')) { store[id] = {status: 'error', data: []}; continue; }
      try { store[id] = {status: 'ok', data: spec.fn(...inputs.map((x) => x.data))}; }
      catch (e) { console.error(id, e); store[id] = {status: 'error', data: []}; }
    }
    redraw();
    let w = window.innerWidth, t;
    window.addEventListener('resize', () => {
      clearTimeout(t);
      t = setTimeout(() => { if (window.innerWidth !== w) { w = window.innerWidth; redraw(); } }, 150);
    });
  };
})();
