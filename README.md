# Thanksgiving Cut

A static progress page: calories, protein, water, sleep, miles and weight, on the road to 162 lb by Thanksgiving.

- `index.html` – the page
- `dash.js` – loads the CSVs and draws the page
- `data/foods.csv` – one row per food or drink
- `data/days.csv` – one row per day: weight, water, exercise, sleep

No build step. Deploy the repo root as-is (Cloudflare Pages: framework "None", build command empty, output directory `/`).
