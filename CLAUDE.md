# Crunching — build spec (source of truth)

Offline PWA for a phone (Pixel 9 Pro) that trains executive-finance mental math: rapid P&L / budget-vs-actual (BvA)
reading and in-head what-if math on SaaS metrics. The user is a strategic finance / FP&A professional, not an engineer,
on Windows.

**Rule: any future change to a decision below must update this file in the same change.**
This app is separate from `C:\mental_math_app`. Never touch that folder.
Local folder: `C:\crunching_skills`. GitHub repo name: `crunching` (Pages URL path `/crunching/`).

---------------------------------------------------------------------------------------------------
## 1. Architecture

- Installable offline PWA served by GitHub Pages from `/docs` on `main`. Repo name `crunching`, URL path `/crunching/`.
- No frameworks, no npm packages, no build step. Plain HTML/CSS/JS, ES modules.
- All paths relative (works at `http://localhost:8000/` and under `/crunching/`).

| File | Purpose |
|---|---|
| `docs/index.html` | UI shell, inline CSS |
| `docs/app.js` | screens, timers, keypad, storage, levels (DOM code) |
| `docs/engine.js` | pure functions, no DOM: seeded generator, anomalies, `validate()`, question builders, M1 stages + re-roll, Baseline Test battery, scoring, gates, state migration, formatting |
| `docs/version.js` | classic script; sets `self.CRUNCH_VERSION = {APP_VERSION, CACHE_VERSION}`. Loaded by index.html and by sw.js (`importScripts`) so there is one place to bump |
| `docs/sw.js` | service worker, cache-first app shell |
| `docs/manifest.json`, `docs/icons/icon-192.png`, `docs/icons/icon-512.png` | PWA install ("C" monogram, dark bg) |
| `docs/tests.html` + `docs/tests.js` | browser test runner; `tests.js` exports `runTests()` |
| `tests/run.mjs` | same tests in Node (`node tests/run.mjs`) |
| `tools/make_icons.py` | regenerates the PNG icons (pure Python stdlib) |
| `README.md` | run locally, run tests, deploy |

- Service worker: cache-first for the shell; registered with scope `./`. Activate deletes only caches whose name starts
  with `crunch-` and is not the current one (the origin is shared with another app).
- **Bump `CACHE_VERSION` in `docs/version.js` on every change to any file in `docs/`.**
- Storage: `localStorage` only; every key starts with `crunch_`.
- git: `.gitignore` excludes `*.csv`. Do not push (user adds the remote).

## 2. UI / UX

- Dark, high contrast, zero clutter. bg `#0b0d10`, text `#e8eaed`, accent `#4cc2ff`, good `#3ddc84`, bad `#ff5c5c`, warn `#ffb84d`.
- Numbers: `ui-monospace, "Roboto Mono", monospace`, `font-variant-numeric: tabular-nums`, right-aligned.
- Thumb targets ≥ 48px. Bottom tab bar: Train, Progress, Settings (hidden during a session; a Quit button is shown instead;
  the M1 guided-scan screen shows Back instead).
  Drills and Curriculum are v2 — do not build.
- P&L tables fit portrait (compact, font scales with viewport width) and get roomier in landscape. Orientation not locked.
- Countdown = shrinking bar + seconds remaining.
- Physical keyboard also works on the keypad (digits, `.`, `-`, Backspace, Enter) for desktop testing.

## 3. Financial model (engine.js)

### Determinism
- PRNG: mulberry32. `generateCompany(seed, archetype)` is pure: same inputs → deep-equal dataset. The seed is logged with every question.

### Units and rounding (tie-out)
- Currency = **integer $ thousands ($k)**; percentages = decimals.
- Base components rounded to integer $k first: NewARR, ExpARR, ChurnARR, Revenue, Hosting, Support, S&M, R&D, G&A, Deferred Revenue, starting cash.
- `Revenue = round((BegARR + EndARR) / 8)` (decision: GAAP revenue is a base component, rounded once).
- `DR = round(EndARR × prepaidShare × 0.5)`.
- Every subtotal/derived line is computed from the rounded components; sums tie with tolerance 0.
- Monthly burn, runway and all ratios are unrounded floats computed from the rounded values.

### Archetypes (uniform draws)
| Param | B2B | B2C |
|---|---|---|
| Starting ARR | $10M–$80M | $8M–$60M |
| New ARR / beg ARR per qtr | 4%–9% | 9%–15% |
| Expansion / beg ARR per qtr | 2%–5% | 0.5%–2% |
| Churn / beg ARR per qtr | 1%–3% | 4%–8% |
| Hosting % revenue | 10%–16% | 12%–20% |
| Support % revenue | 5%–9% | 3%–6% |
| S&M % revenue | 35%–50% * | 32%–46% * |
| R&D % revenue | 28%–40% * | 25%–32% * |
| G&A % revenue | 14%–20% * | 13%–16% * |
| Annual-prepaid share of ARR | 45%–70% * | 20%–40% * |

\* Tuned in v1.1 so the realism tests (section 11) pass on seeds 1–500 per archetype. Requested v1.1 inputs were
S&M 30–55% / 25–50%, new ARR 4–9% / 5–11%; v1.0 values were R&D 25–40% / 20–32%, G&A 12–20% / 10–16%, prepaid
50–80% / 20–50%, B2C churn 4–8%. Why:
- FCF margin > 25% and Rule of 40 > 80 came from low-opex + high-GM + high-growth/high-prepaid draws → raised the
  opex floors (S&M, R&D, G&A) and lowered the prepaid ceilings.
- S&M % > 65% (B2B) / 60% (B2C) when paid_search_inflation adds up to 15% on top of the max S&M draw (+10% drift)
  → lowered the S&M ceilings.
- v1.1 briefly lowered B2C churn to 2–3.5% to pass the burn-multiple test. **Reverted in v1.1.1**: high churn + low
  expansion is the B2C signature the app trains. B2C churn is 4–8% again and new ARR was raised to 9–15% so B2C still
  grows (pre-anomaly net new ARR / beg ARR: median 7.3%, p10 4.4%, p90 10.3%, range 1.2–14.0%). The burn-multiple
  test now skips near-zero net new ARR instead (section 11).
- v1.1.1: B2C G&A floor 12% → 13% (with new ARR 9–15%, one B2C budget hit FCF margin 25.1%).
- CACPaybackTarget removed as an input (v1.1): CAC payback is an output only.

- Drivers drift per quarter: `driver_q = base × (1 + U(-d, +d))`, relative to the base (not compounding);
  d = 10% for every driver except the **prepaid share, d = 3%** (v1.1 decision: a ±10% swing re-bills the whole ARR
  base, which faked cash spikes of up to ~8% of revenue in one quarter).
- 8 quarters, index 0–7. Q7 = current, Q3 = prior-year comparison (PY). Labels like `Q3 FY25`; current quarter is
  Q1–Q4 of FY25 or FY26 (random), earlier quarters count back.
- Opening balances (before Q0): BegARR = starting ARR, DR = round(startARR × prepaid₀ × 0.5), cash = see below.

### Per quarter
- BegARR(q) = EndARR(q-1). EndARR = Beg + New + Exp − Churn.
- Revenue = round((Beg + End)/8). Gross Profit = Revenue − Hosting − Support. GM% = GP / Revenue.
- S&M, R&D, G&A = round(driver % × Revenue). (v1.1: S&M is a % of revenue driver, no longer derived from payback.)
- Total Opex = S&M + R&D + G&A. Operating Income = GP − Total Opex.
- DR(end) as above; dDR = DR(q) − DR(q-1). Billings = Revenue + dDR. FCF = Operating Income + dDR (no capex / other WC).
- Ending Cash = Beginning Cash + FCF; Beginning Cash(q) = Ending Cash(q-1).
- Monthly Burn = max(0, −FCF)/3. Runway = Ending Cash / Monthly Burn, or `CF+` (null) if not burning.
- NDR (TTM), q ≥ 3 only: (BegARR(q-3) + ΣExp(q-3..q) − ΣChurn(q-3..q)) / BegARR(q-3). **Simplified NDR**: it uses
  company-level expansion/churn flows, not a true cohort.
- CAC Payback (months, OUTPUT) = S&M / ((New + Exp) × GM%) × 12.
- ARR YoY = EndARR(q)/EndARR(q-4) − 1 (q ≥ 4). FCF margin = FCF / Revenue. Rule of 40 = (YoY + FCF margin) × 100.
- % rows: hosting, support, S&M, R&D, G&A, opex, op margin = line / revenue.

### Starting cash (decision — spec said "starting runway 15–36 months")
- Cash flows are computed first. Target: the **current-quarter budget** runway = U(15, 36) months, i.e.
  budget Ending Cash = target × budget monthly burn. If the budget is not burning: reference burn = budget Total Opex
  × 10% / 3 and ending cash ≥ one quarter of budget revenue (runway shows CF+ anyway).
- Opening cash is backed out from that and rounded to integer $k. Every ending cash (Q0–Q6, budget, actual) and the
  opening cash must be ≥ 3 × reference burn.
- **Deterministic rejection loop (v1.1):** if a burning company's history would breach that floor (e.g. it was
  cash-generative earlier and burns now), the base drivers, drift, noise and anomalies are redrawn from the same PRNG
  stream (max 50 attempts; the last-resort upward cash shift is never reached in tests). Same seed → same dataset.
  Side effect: slightly fewer burning companies than independent draws would give.
- Result: budget runway 15–36 months for every burning dataset; runway > 0 whenever burning, everywhere.

### Budget vs actual (current quarter only)
- Budget: same opening balances as actual (BegARR = EndARR(Q6), cash = EndCash(Q6), prior DR = DR(Q6)), plan drivers
  = the drifted Q7 drivers, no noise, no anomaly. Ties out under the same rules.
- Actual: each plan driver × (1 ± U(1%, 3%)) (random sign), then 1 or 2 anomalies (50/50). An anomaly **replaces** the
  noise on the driver it modifies.

### Anomalies
| id | Driver change | Highlighted lines | Primary line (Q a answer) |
|---|---|---|---|
| hosting_outgrowth | hosting % = plan × (1 + U(15%,35%)) | hosting, grossProfit, gmPct | hosting |
| paid_search_inflation | new-ARR rate = plan × (1 − U(15%,30%)); S&M = round(budget S&M × (1 + U(5%,15%))) | sm, endARR | endARR |
| billing_shift | prepaid share of the cohort billed this quarter drops U(10,25) pts (capped so it stays ≥ 5%); total prepaid share = plan − drop × w, w = min(1, (0.25 × BegARR + New + Exp) / EndARR) | monthlyBurn, endCash, runway | monthlyBurn |
| churn_spike | churn rate = plan × (1 + U(50%,100%)) | ndr, endARR | ndr |
| hiring_pull_forward | R&D % = plan × (1 + U(10%,20%)) | rd, totalOpex, opIncome | rd |

- billing_shift (v1.1 decision): billing terms change only on contracts billed this quarter (annual renewals ≈ 25% of
  beginning ARR, plus new and expansion). Applying the drop to the whole ARR base took 20–50% of revenue out of FCF in
  one quarter and broke the FCF, Rule of 40 and burn-multiple realism bounds whatever the driver ranges.
- paid_search_inflation diagnostic cites new ARR vs plan, S&M vs plan (both with %), and CAC payback actual vs budget
  with the change in months.
- hiring_pull_forward also forces the noise on G&A % and S&M % to be ≥ plan (decision: otherwise opex or operating
  income could beat plan, contradicting "hits opex and burn").
- Two anomalies never share a highlighted line (so paid_search_inflation + churn_spike never pair).
- When two are injected they are ordered by $k severity (desc); `anomalies[0]` is "the biggest miss":
  hosting var; R&D var; New ARR shortfall; churn overage; dDR shortfall.
- Each anomaly returns `{id, lines, primary, severity, diagnostic}`; `diagnostic` is plain English built from the
  ACTUAL numbers, e.g. "Gross margin came in 280 bps below plan (74.1% vs 76.9%). Hosting ran $412k over budget
  (+24.0%) while revenue was within 0.4% of plan: infrastructure is scaling faster than seats."
- Each anomaly also has a number-free `rootCause` sentence (used as the M1 question c options).

### BvA table rows
Revenue; Hosting; Support; Gross Profit; GM % (var in bps); S&M; R&D; G&A; Total Opex; Operating Income; Op Margin %
(var in bps); — divider —; Ending ARR; NDR (TTM) (var in bps); Monthly Burn; Ending Cash; Runway (mo) (var in months).
- Var = Actual − Budget. **Var% = Var / |Budget|** (decision: absolute denominator so the Var% sign always matches
  Var $ when the budget is negative, e.g. operating loss). Var% blank for ratio/month rows or when Budget = 0.
- bps var = (Actual − Budget) × 10000. PY column = Q3 actual.
- Favorable = sign(var) × direction (revenue-like +1, cost-like −1: hosting, support, S&M, R&D, G&A, opex, burn).
  Coloring is neutral when |Var%| < 0.5% or |bps| < 10 (decision: reduce noise). This is the M1 Stage 6 coloring;
  stages 1–5 use material-only coloring (section 6).

### validate(dataset) → list of failures (must be empty)
For every quarter and for budget and actual: ARR rollforward and Beg = prior End; revenue formula; GP, Total Opex,
Operating Income; DR, dDR, billings, FCF, cash rollforward and Beg cash = prior End cash; burn/runway; every % row
recomputed; NDR, CAC payback, YoY, Rule of 40; integer check on all $k components; every BvA variance, Var%, bps;
PY = Q3; anomalies 1–2 with disjoint lines. Integers compared exactly, floats with 1e-9.
The app validates every generated dataset; on failure it regenerates with seed+1 and `console.warn`s (should never happen).

## 4. Formatting
- $: |v| ≥ $1,000k → `$X.XM`; else `$XXXk`. Negatives in parentheses, bad color when unfavorable.
- %: 1 decimal. bps: integer with sign. Months: 1 decimal. Runway when not burning: `CF+`.
- Answers on feedback screens: $M up to 2 decimals (`$7.2M`, `$0.75M`), $k integer, % 1 decimal, bps integer, mo 1 decimal.

## 5. Train screen
- Header: today's practice minutes and streak (consecutive local days with ≥ 1 completed session; shown as 0 if the last
  practice day is before yesterday).
- First card: **Baseline Test** (section 7b): "6-8 min. Run once now, then monthly.", last run date (or "not run yet"),
  Start baseline.
- Card for Module 1: name, "Stage N: <name>", gate status (Calibrating / Advance / Hold / Drill) of the current
  window, last-20 accuracy, median latency, Start, and a "Show me again" link (replays the guided scan for the current
  stage, then starts). Module 2 card: name, level 1–5 ("L#"), same stats, Start. Modules 3 and 4: "coming soon" cards.

## 6. Module 1 — P&L Flash (progressive ladder, v1.2)
Why: the full 17-row × 5-column table at the start overwhelms a learner; nothing pops out. M1 now builds the scan habit
on small tables first, then adds rows. M1 uses **stages 1–6**, not levels (M2 keeps levels 1–5).

| Stage | Name | Rows | Columns | Flash s | Answer s | Qs |
|---|---|---|---|---|---|---|
| 1 | Top line | Revenue, Gross Profit, Op Income | Actual, Budget | 15 | 15 | 2 |
| 2 | Variance | Revenue, Gross Profit, Op Income | Actual, Budget, Var $, Var % | 15 | 15 | 2 |
| 3 | Margins | Revenue, Gross Profit, GM %, Total Opex, Op Income, Op Margin % | same | 12 | 15 | 2 |
| 4 | Cost lines | Revenue, Hosting, Support, Gross Profit, GM %, S&M, R&D, G&A, Total Opex, Op Income, Op Margin % | same | 12 | 12 | 3 |
| 5 | Full P&L | Stage 4 rows + divider + Ending ARR, Monthly Burn, Runway (mo) | same | 10 | 12 | 3 |
| 6 | Full + KPIs | full BvA table (adds NDR, Ending Cash) | + PY | 10 | 12 | 3 |

- Session = 5 flashes at every stage. Each flash: random seed + archetype → `generateForStage` → table for the stage
  (header: archetype, quarter label, Flash countdown); after the flash time the table is hidden and the questions run.
- **Re-roll (deterministic):** generate with the normal seeded generator; if the dataset does not fit the stage, try
  seed+1, seed+2, … (same seed + stage → same dataset). "Fit" = anomaly mix allowed at the stage AND every question
  has a clear answer from the displayed numbers (below). Observed average re-rolls per dataset (seeds 1–500 × 2
  archetypes): S1 3.1, S2 1.9, S3 1.7, S4 1.5, S5 0, S6 0.
- Anomaly fit: stages 1–3 exactly one anomaly (any type); stage 4 only hosting_outgrowth, paid_search_inflation,
  hiring_pull_forward (1 or 2); stages 5–6 any (1 or 2).
  **Decision (stage 4):** paid_search_inflation's primary line (Ending ARR) is hidden at stage 4, so stage 4 asks about
  each anomaly's **cost line**: hosting → Hosting, paid search → S&M, hiring → R&D.
  **Decision (stage 5):** churn_spike's primary (NDR) is hidden at stage 5; its first visible highlighted line (Ending
  ARR) stands in as the Q a answer (`visiblePrimary`). Distractors at stage 5 are drawn only from visible rows.
- **Displayed values (decision):** every stage-1–4 answer is computed from the numbers as displayed (`m1StageView`):
  $k at display precision (`dispK`), Var % at 0.1%, bps integer. At stage 1 (no variance columns) a line's gap is
  shown Actual − shown Budget.
- "On plan" = |Var %| < 1% of |Budget|. **Clarity rules (decision):** a dataset is re-rolled when a call would be a
  coin flip at a glance: any |Var %| that matters for a call in (0.5%, 1.5%); a "biggest $ miss" whose runner-up is
  ≥ 1/1.25 of it; a stage-3 driver share between 15% and 35%; |GM var| < 10 bps at stage 3; at stage 4 the biggest
  cost overrun must be the cost line of `anomalies[0]` and ≥ 1.25× the runner-up.

### Questions per stage
| Stage | Q | Type | Tag | Answer |
|---|---|---|---|---|
| 1 | a | MC: "Which line missed budget by the most (in $)?" Revenue / Gross Profit / Op Income / "All on plan (no miss)" | variance_read | largest $ gap among lines that missed by ≥ 1%; none → "All on plan" (decision: also when lines beat) |
| 1 | b | MC: "Operating income vs budget?" Beat / Missed / On plan (within 1%) | variance_read | from Op Income Var % |
| 2 | a | MC: biggest $ miss, 3 rows | variance_read | most negative Var $ (must be a ≥ 1.5% miss) |
| 2 | b | numeric %: Var % of that line | variance_read | displayed Var % |
| 3 | a | numeric bps: GM variance | margin | displayed GM bps |
| 3 | b | MC: "What drove the Operating Income miss?" Gross profit / Opex / Both / "Neither (no miss)" | diagnosis | GP shortfall vs opex overrun; the smaller share ≥ 35% → Both, ≤ 15% → the larger; Op Income not missed → Neither (decision) |
| 4 | a | MC 4: "Which cost line drove the biggest miss?" (Hosting, Support, S&M, R&D, G&A; never another injected anomaly's line) | variance_read | largest cost overrun = cost line of `anomalies[0]` |
| 4 | b | numeric: hosting → 50/50 GM var bps or Hosting Var $k; paid search / hiring → that cost line's Var $k | margin | displayed |
| 4 | c | MC 4: root cause | diagnosis | `anomalies[0]`; distractors: non-injected stage-4 anomalies first, then the others (decision) |
| 5–6 | a, b, c | the full-table questions below, restricted to visible rows | | |

Full-table questions (stage 6 exactly; stage 5 restricted to visible rows):
  - a (tag `variance_read`, MC 4): which line drove the biggest miss = `anomalies[0].primary`. Distractors: other
    anomalies' primary lines first, then support / G&A / revenue / S&M; never a line highlighted by an injected anomaly
    or directly downstream of one (hosting/hiring → op margin, burn, cash, runway).
  - b (numeric; tag margin/cash/growth): metric tied to `anomalies[0]`: hosting → GM var bps (margin); hiring → op
    income var $k (margin) or, if burning, annualized burn $M (cash); billing_shift → annualized burn $M or runway mo
    (cash) if burning, else ending ARR; churn / paid search → ending ARR $M (growth).
    **Decision:** the expected value is computed from the values *as displayed* in the table (e.g. burn rounded to
    $0.1M if ≥ $1M), so display rounding never costs points.
  - c (tag `diagnosis`, MC 4): root-cause sentence: correct anomaly's `rootCause` vs 3 from non-injected anomalies.
- Root cause is not asked at stages 1–3.
- Reveal: the stage's table again with visible anomaly rows highlighted, all diagnostics (biggest first), correct vs my
  answers.

### Guided scan (fading support)
- First time at each stage (`crunch_state.m1SeenStages`), before the session: one UNTIMED example table (deterministic,
  B2B, from seed 101; from stage 2 on, the first one with a red cell) with numbered markers for the scan order:
  1 Revenue Var % (stage 1: Revenue row) → 2 Gross Profit, or GM % from stage 3 → 3 Op Income → 4 the biggest red
  variance cell (largest |Var $| among bad-colored $ rows, else largest |bps|). Only markers for visible rows/cells
  (stage 1 has no variance columns, so no marker 4). One-line caption per marker. Button "Got it, start" (marks the
  stage seen). "Back" returns to Train without starting.

### Highlighting by stage
- Material = |Var %| ≥ 3% ($ rows), |GM/op-margin var| ≥ 50 bps (% rows), |runway var| ≥ 3% of budget runway (decision).
- Stages 1–3: variance columns get a subtle accent tint; only material variances are colored good/bad; everything else
  neutral grey. Stages 4–5: material-only coloring, no tint. Stage 6: v1.1 coloring (section 3).
- Negative values of revenue-like rows (e.g. an operating loss) stay red in Actual/Budget at every stage.
- Table font: stage 1 `clamp(16px, 5.4vw, 26px)` (22px at 412px wide), stages 2–3 `clamp(13px, 3.6vw, 20px)`
  (14.8px at 412px), stages 4–6 unchanged (`clamp(11px, 2.8vw, 15px)`). tabular-nums everywhere.

## 7b. Baseline Test (v1.3)
A fixed 40-item diagnostic battery: where P&L reading breaks down (number comparison, % sizing, holding two gaps,
scanning a table) and whether timing pressure is the cause. Results are exported for outside analysis.
**It never touches M1/M2** (questions, stages, levels, gates, windows); a completed run counts toward today's minutes
and the streak (`recordPractice`, which changes only `minutesByDate`, `streak`, `lastPracticeDate`).
- Repeatable anytime; each run gets a `runId`. Quitting mid-run discards the run. No feedback between items.
- **Run seed (decision):** "fixed" = fixed structure. Every run draws a new random run seed; `buildBaseline(runSeed)`
  derives every item seed from it (deterministic), so runs can't be memorized but each item is reproducible.
- **Display:** `$X.XXM` (2 decimals) at ≥ $1M, `$XXXk` below, negatives in parentheses (`fmtUSD2` / `dispK2`). Values
  are stored and compared at that precision.
- **Gap buckets** on |Var %| = |Actual − Budget| / |Budget| from the displayed numbers: on plan < 0.5%; small 2–3%;
  medium 5–6%; large 9–11%; very large 15–18%. **Never near edges (decision):** |v| is drawn from an inner range
  (on plan 0–0.3%, 2.2–2.8%, 5.2–5.8%, 9.3–10.7%, 15.5–17.5%) and redrawn until the *displayed* gap is still inside it.
- Items 0a–0c: lines from the current-quarter **budget** of a generated company (one company per item): Revenue,
  Gross Profit, Operating Income, Total Opex (cost), S&M (cost). Actual = Budget + sign × |Budget| × v. Direction
  miss/beat 50/50; for cost lines a miss = actual above budget. **Decision:** a line needs |budget| ≥ $300k (display
  rounding is too coarse below that); else another line, else the next company seed.
- **0a Direction:** one line. MC Beat / Miss / On plan. Per block the 5 items use each bucket once (decision).
- **0b Size:** one line. MC "How big is the gap?" On plan (<1%) / About 2-3% / About 5-6% / About 10% / 15%+.
  Each bucket once per block (decision). `trueBucket` = index 0–4.
- **0c Compare:** two of Revenue / Gross Profit / Operating Income (one company), labeled A and B. MC "Which missed by
  more, in %?" Line A / Line B / Neither missed. Two different buckets (so they differ by ≥ 1). Answer: the line that
  missed with the larger bucket; no miss (beat or on plan) → Neither.
- **1 Scan:** Revenue, Gross Profit, Operating Income; Actual (generator actual) vs Budget, one anomaly. MC "Where did
  the miss start?" Revenue / Cost of revenue / Opex / No miss. Rule (top-down; material = Var % ≤ −3% from displayed
  numbers; beats are not misses): Revenue → else Gross Profit → "Cost of revenue" → else Operating Income → "Opex"
  → else "No miss". Re-roll seed+1 (deterministic) if any line's |Var %| is in 2–4%.
  Each block targets every answer once plus one natural item (re-roll until the target answer comes up).
  **Revenue overlay (decision / deviation):** the generator essentially never misses revenue by ≥ 3% (about 1 in 4,000
  clean one-anomaly items), so the "Revenue" target takes the generated actual and sets revenue = budget × (1 − v),
  v = 5–11%; cost of revenue moves with revenue (actual GM % held), opex unchanged, so GP and operating income fall by
  the same $. Logged as `overlay` on the item (not in the CSV). Natural mix without targets (1,000 items): revenue 0,
  cost of revenue 166, opex 638, no miss 196.
- **Battery (fixed order):** Block U (untimed) items 1–20, then Block T (timed) items 21–40, each block 5 × 0a, 5 × 0b,
  5 × 0c, 5 × 1 in that order, new seeds per item. Intro screen before each block ("Untimed: take as long as you
  need." / "Timed: answer before the bar runs out.").
  - U: 0a–0c stimulus + options together, no timer. Type 1: table alone with "Hide and answer"; options then appear
    with the table hidden; `viewMs` = table shown → hide.
  - T: answer timers 0a 5s, 0b 8s, 0c 8s; type 1 = 15s flash then 15s answer (`viewMs` = 15000). Timeout → given
    null, correct 0, `timedOut` 1, latency = limit.
- **Log** `crunch_baseline` (array, written when the run completes), one row per item, in this column order:
  `runId, ts, block (U|T), itemIndex (1-40), itemType (0a|0b|0c|1), seed (item seed), lineNames, actuals, budgets
  (displayed $k), trueBucket (0b only), trueAnswer, given, correct (0/1), latencyMs, viewMs (type 1 only), timedOut
  (0/1), signedBucketError (0b only: given bucket index − true index; negative = underestimated)`.
- **End summary:** item type × block (U, T): accuracy %, median latency; median viewMs for type 1 untimed. Numbers only.
  Button "Export baseline CSV".
- **Export:** Settings → "Export baseline CSV" (all runs): `crunching_baseline_YYYYMMDD.csv`, one row per item,
  columns as above, arrays joined with `|`. Reset-all clears `crunch_baseline` (it is a `crunch_` key).
  **Decision:** baseline CSVs are not importable; Import recognizes them (`runId` header) and skips them so they can
  never land in `crunch_questions`.

## 7. Module 2 — Sensitivity Math
- Session = 8 questions from a generated company. Anchors rounded: ARR balances to $0.5M; quarterly flows (new ARR,
  S&M, TTM expansion/churn) to $0.1M (decision: $0.5M would zero out small flows); monthly burn to $50k; cash to $1M;
  percentages whole. Answer computed from the rounded anchors.
| T | tag | Question | Unit | Compound (L4+, 50%) |
|---|---|---|---|---|
| T1 | cash | monthly burn + hiring $/yr → new annualized burn | $M | also cut $/yr of spend |
| T2 | cash | cash, burn, burn change → runway | mo | plus one-time cash inflow |
| T3 | margin | revenue, hosting (% whole), hosting +X% → GM change | bps | revenue also grows g% |
| T4 | unit_econ | quarterly S&M, new ARR, GM% → CAC payback | mo | bookings miss by 10% |
| T5 | growth | PY ARR, plan ARR, ARR miss, FCF margin (budget, whole %) → Rule of 40 | % (points) | FCF margin slips N pts |
| T6 | growth | ARR a year ago, TTM expansion, TTM churn → NDR | % | churn runs 20% higher |
- Pools: L1–L2 T1,T2; L3 + T3,T4,T6; L4–L5 + T5 and compound versions. Logged template id is `T4` or `T4c` (compound).
- Timer: L1 15s, L2 12s, L3 10s, L4 8s, L5 6s. Each template has `steps` (2–4 short mental-path steps using the real
  numbers), shown after every answer with correct answer, my answer, % error, latency.

### Keypad (no system keyboard)
- 0–9, `.`, `−` (toggles sign), ⌫, Submit. Unit chips `$M $k % bps mo`; the expected unit is pre-selected.
- Conversion groups: money {$M = 1000 $k}; ratio {% = 100 bps} (decision: % ↔ bps converts); time {mo}.
  Different group = score 0. Timeout submits nothing, scores 0, latency = limit.

## 8. Scoring
- Numeric: rel error ≤ 2% → 1.0, ≤ 5% → 0.5, else 0. bps answers: abs error ≤ 10 bps → 1, ≤ 25 → 0.5. Wrong sign → 0.
- MC: 1/0. Latency = ms from question shown to submit.

## 9. Levels / stages and gates (per module)
- Window = last 20 scored questions in the module at the current level (M2) or stage (M1) since the last change
  (`crunch_state.levelSince[module]`, decision: timestamp marker that implements "reset the window"). M1 windows read
  only rows that have a `stage` (pre-v1.2 M1 rows never count). `gateWindow()` / `gateFor()` in engine.js.
- < 20 → Calibrating. Accuracy < 60% → Drill (down one, min 1, reset). Drill checked first.
- M2: Accuracy ≥ 85% AND median latency ≤ 70% of the question limit → Advance (up one, max 5, reset). Else Hold.
- M1: Accuracy ≥ 85% → Advance (up one stage, max 6, reset). **No latency requirement** (speed comes from the
  shrinking flash times). Else Hold.
- Evaluated at session end and shown on the summary. M1 summary shows "Stage N: <name>", accuracy, gate and, on
  Advance, "Next: <stage name>, now you'll also see <new rows / columns>" (`m1StageAdds`).

## 10. Logging and progress (localStorage)
- `crunch_questions`: `{ts, sessionId, module, level, stage, template_or_qtype, tag, seed, archetype, expected, expectedUnit, given, givenUnit, score, latencyMs, timedOut}`
  (MC: expected/given are option keys, unit `choice`). New M1 rows: `stage` 1–6 and `level` null; M2 rows: `stage`
  null. Old (pre-v1.2) rows keep their fields and have no stage.
- `crunch_sessions`: `{sessionId, ts, module, level, stage, n, avgScore, medianLatencyMs, gateResult}` (same rule).
- `crunch_state`: `{levels:{m1,m2}, streak, lastPracticeDate, minutesByDate, levelSince:{m1,m2}, m1SeenStages:[], schema}`.
  Since schema 2, `levels.m1` is the M1 **stage** (1–6).
- **Migration (v1.2.0, `migrateState`, pure):** a state without `schema` (v1.1.x or a fresh install) gets M1 = Stage 1,
  `levelSince.m1` = now (window reset), `m1SeenStages` = [], `schema` = 2. M2 level, streak, minutes and all logs are
  kept. Runs on first load and is a no-op afterwards.
- Questions are written when the session completes (decision: quitting mid-session discards it).
- M1 tags: see the question table in section 6 (`variance_read`, `margin`/`cash`/`growth`, `diagnosis`).
- Progress: per module last 10 sessions (date, Stage for M1 / Level for M2 — old M1 sessions show "L# (old)",
  accuracy, median latency, gate); per tag (all modules): attempts, accuracy, median latency, worst accuracy first.
- Settings: Export CSV (two downloads; both have a `stage` column, blank for M2 and old rows), Import CSV (merge by
  ts + sessionId, no duplicates; file type detected from header; a missing `stage` column is fine), Reset (two-tap
  confirm, removes only `crunch_` keys), Export baseline CSV (section 7b), app version and CACHE_VERSION.
- `crunch_baseline`: baseline item rows (section 7b). Separate from `crunch_questions`; gates never read it.

## 11. Tests (tests.js)
Determinism; 500 seeds per archetype pass `validate()` (now also S&M = round(S&M% × revenue) except the
paid-search override); every anomaly appears and its diagnostic contains the correct recomputed numbers; anomaly
magnitudes in range (paid search S&M +5–15%, billing cohort drop 10–25 pts); ranges (GM 55–90%; NDR 80–140% for
B2B, **50–140% for B2C** (restored in v1.1.1: churn 4–8%/qtr against ≤ 2% expansion mathematically caps B2C TTM NDR
below 80%; observed 61–91%); runway > 0 when burning); every M1/M2 builder answer
matches an independent recomputation; scoring, unit conversion, gates, formatting; validate() catches a corrupted dataset.

**Realism tests (v1.1)** — seeds 1–500 per archetype, current quarter, actual AND budget. If one fails, adjust the
driver ranges, never the bounds:
| Metric | B2B | B2C |
|---|---|---|
| S&M % of revenue | 25%–65% | 20%–60% |
| CAC payback (months) | 4–48 | 4–48 |
| FCF margin | −70% to +25% | −70% to +25% |
| Rule of 40 | −50 to +80 | −50 to +80 |
| Burn multiple = net burn / net new ARR — evaluated only when burning AND net new ARR ≥ 2% of beginning ARR (below that the metric is undefined in practice; skipped) | 0–5 | 0–5 |
| Monthly burn / ending ARR | ≤ 20% | ≤ 20% |
| Starting runway (budget, every burning dataset) | 15–36 mo | 15–36 mo |
**Archetype test (v1.1.1)** — 500 seeds each, all 8 quarters: median quarterly churn % (churn / beg ARR) for B2C ≥ 2×
the B2B median, and median expansion % for B2C < the B2B median.

**M1 stage tests (v1.2)** — the stage table (rows, columns, times, questions) restated independently; for each stage
1–6 and seeds 1–500 × both archetypes: the anomaly mix fits the stage, every displayed number (values, Var $, Var %,
bps, coloring) ties to the full dataset, and every question answer matches an independent recomputation; stages 1–3
never have two anomalies; re-roll is deterministic and walks seed+1; guided-scan markers use only visible rows in scan
order; M1 gate on synthetic logs (Calibrating, Drill, Advance without latency, Hold, old stage-less rows ignored,
window reset, bounds 1..6) and M2 still applies latency; migration of a v1.1.1 state (M1 → Stage 1, M2 unchanged).

**Baseline tests (v1.3)** — every bucket's displayed gap lands inside its bucket (0a, 0b, 0c; display precision and
direction checked); 0c pairs differ by ≥ 1 bucket and the answer is recomputed; type-1 answers match an independent
recomputation from the generator (and the revenue overlay) over 1,000 items, no type-1 line in the 2–4% band, every
answer present in every block; a simulated 40-item run gives 40 rows in column order with 5 per type × block;
baseline rows never change M1/M2 gate results, levels, stage, window or seen stages, and practice credit only touches
minutes/streak.

## 12. Done criteria
tests.html all PASS; local run works (all cards, full baseline run, full M1 + M2 sessions, logs persist, CSV export); SW caches the
shell (works offline after first visit); this file matches the build.
