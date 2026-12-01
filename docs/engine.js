// Crunching engine: pure functions, no DOM.
// Currency = integer $k. Percentages = decimals. See CLAUDE.md section 3.

export const ENGINE_VERSION = '1.3.0';

// ---------------------------------------------------------------- PRNG
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const uni = (r, a, b) => a + (b - a) * r();
const pick = (r, arr) => arr[Math.floor(r() * arr.length)];
function shuffle(r, arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
export function randomSeed() { return (Math.random() * 4294967296) >>> 0; }

// ---------------------------------------------------------------- formatting
// $k value rounded to the precision it is displayed with.
export function dispK(v) {
  const r = Math.round(v);
  if (Math.abs(r) >= 1000) return Math.round(v / 100) * 100;
  return r === 0 ? 0 : r; // avoid -0
}
export function fmtUSD(v) {
  if (v == null || !isFinite(v)) return '—';
  const d = dispK(v);
  const a = Math.abs(d);
  const s = a >= 1000 ? `$${(a / 1000).toFixed(1)}M` : `$${a}k`;
  return d < 0 ? `(${s})` : s;
}
export const fmtPct = (d) => (d == null ? '—' : `${(d * 100).toFixed(1)}%`);
export const fmtSignedPct = (d) => { if (d == null) return ''; const v = Math.abs(d * 100).toFixed(1); return v === '0.0' ? '0.0%' : `${d >= 0 ? '+' : '−'}${v}%`; };
export const fmtBps = (b) => { const r = Math.round(b); return `${r > 0 ? '+' : r < 0 ? '−' : ''}${Math.abs(r)} bps`; };
export const fmtMonths = (m) => (m == null ? 'CF+' : m.toFixed(1));
export function trimNum(x, d = 2) { return String(parseFloat(x.toFixed(d))); }
// Mental-friendly $M text: $1.2M, $1.25M, $18M
export const fmtM = (x, d = 2) => `${x < 0 ? '−' : ''}$${trimNum(Math.abs(x), d)}M`;
// $k amount as $650k or $1.25M
export const fmtKM = (k) => (Math.abs(k) >= 1000 ? fmtM(k / 1000, 3) : `${k < 0 ? '−' : ''}$${Math.abs(k)}k`);
export function fmtAnswer(v, unit) {
  if (v == null || !isFinite(v)) return '—';
  const sg = v < 0 ? '−' : '';
  const a = Math.abs(v);
  switch (unit) {
    case '$M': { const t = trimNum(a, 2); return `${sg}$${t.includes('.') ? t : a.toFixed(1)}M`; }
    case '$k': return `${sg}$${Math.round(a)}k`;
    case '%': return `${sg}${a.toFixed(1)}%`;
    case 'bps': return `${sg}${Math.round(a)} bps`;
    case 'mo': return `${sg}${a.toFixed(1)} mo`;
    default: return String(v);
  }
}

// ---------------------------------------------------------------- archetypes
// Ranges tuned so the realism tests pass (see CLAUDE.md section 3 for what changed and why).
export const ARCHETYPES = {
  B2B: { startARR: [10000, 80000], newRate: [0.04, 0.09], expRate: [0.02, 0.05], churnRate: [0.01, 0.03],
    hostPct: [0.10, 0.16], supPct: [0.05, 0.09], rdPct: [0.28, 0.40], gaPct: [0.14, 0.20],
    prepaid: [0.45, 0.70], smPct: [0.35, 0.50] },
  B2C: { startARR: [8000, 60000], newRate: [0.09, 0.15], expRate: [0.005, 0.02], churnRate: [0.04, 0.08],
    hostPct: [0.12, 0.20], supPct: [0.03, 0.06], rdPct: [0.25, 0.32], gaPct: [0.13, 0.16],
    prepaid: [0.20, 0.40], smPct: [0.32, 0.46] },
};
// Relative quarterly drift. Prepaid share drifts less: a swing re-bills the whole ARR base and creates fake cash spikes.
export const DRIFT_REL = { prepaid: 0.03 };
const DRIFT = (k) => DRIFT_REL[k] ?? 0.10;
export const ARCHETYPE_LABEL = { B2B: 'B2B SaaS', B2C: 'B2C SaaS' };
export const DRIVER_KEYS = ['newRate', 'expRate', 'churnRate', 'hostPct', 'supPct', 'rdPct', 'gaPct', 'prepaid', 'smPct'];

// ---------------------------------------------------------------- table rows
// dir: +1 revenue-like (higher is good), -1 cost-like.
export const ROWS = [
  { key: 'revenue', label: 'Revenue', kind: 'usd', dir: 1 },
  { key: 'hosting', label: 'Hosting', kind: 'usd', dir: -1 },
  { key: 'support', label: 'Support', kind: 'usd', dir: -1 },
  { key: 'grossProfit', label: 'Gross Profit', kind: 'usd', dir: 1 },
  { key: 'gmPct', label: 'GM %', kind: 'pct', dir: 1 },
  { key: 'sm', label: 'S&M', kind: 'usd', dir: -1 },
  { key: 'rd', label: 'R&D', kind: 'usd', dir: -1 },
  { key: 'ga', label: 'G&A', kind: 'usd', dir: -1 },
  { key: 'totalOpex', label: 'Total Opex', kind: 'usd', dir: -1 },
  { key: 'opIncome', label: 'Op Income', kind: 'usd', dir: 1 },
  { key: 'opMarginPct', label: 'Op Margin %', kind: 'pct', dir: 1, dividerAfter: true },
  { key: 'endARR', label: 'Ending ARR', kind: 'usd', dir: 1 },
  { key: 'ndr', label: 'NDR (TTM)', kind: 'pct', dir: 1 },
  { key: 'monthlyBurn', label: 'Monthly Burn', kind: 'usd', dir: -1 },
  { key: 'endCash', label: 'Ending Cash', kind: 'usd', dir: 1 },
  { key: 'runway', label: 'Runway (mo)', kind: 'months', dir: 1 },
];
export const ROW_LABEL = Object.fromEntries(ROWS.map((r) => [r.key, r.label]));

// ---------------------------------------------------------------- anomalies
export const ANOMALIES = {
  hosting_outgrowth: {
    lines: ['hosting', 'grossProfit', 'gmPct'], primary: 'hosting', downstream: ['opIncome', 'opMarginPct', 'monthlyBurn', 'endCash', 'runway'],
    rootCause: 'Infrastructure cost is scaling faster than revenue: hosting is outgrowing seats.',
  },
  paid_search_inflation: {
    lines: ['sm', 'endARR'], primary: 'endARR', downstream: [],
    rootCause: 'Paid acquisition got less efficient: S&M held up but bought far less new ARR.',
  },
  billing_shift: {
    lines: ['monthlyBurn', 'endCash', 'runway'], primary: 'monthlyBurn', downstream: [],
    rootCause: 'Customers shifted from annual prepay to monthly billing, draining deferred revenue and cash.',
  },
  churn_spike: {
    lines: ['ndr', 'endARR'], primary: 'ndr', downstream: [],
    rootCause: 'Retention broke: churn spiked while acquisition held up.',
  },
  hiring_pull_forward: {
    lines: ['rd', 'totalOpex', 'opIncome'], primary: 'rd', downstream: ['opMarginPct', 'monthlyBurn', 'endCash', 'runway'],
    rootCause: 'Engineering hiring landed ahead of plan, inflating R&D and opex.',
  },
};
export const ANOMALY_IDS = Object.keys(ANOMALIES);
const linesOverlap = (a, b) => ANOMALIES[a].lines.some((l) => ANOMALIES[b].lines.includes(l));

// ---------------------------------------------------------------- quarter math
function buildFlows(open, drv, smOverride) {
  const begARR = open.endARR;
  const newARR = Math.round(begARR * drv.newRate);
  const expARR = Math.round(begARR * drv.expRate);
  const churnARR = Math.round(begARR * drv.churnRate);
  const endARR = begARR + newARR + expARR - churnARR;
  const revenue = Math.round((begARR + endARR) / 8);
  const hosting = Math.round(revenue * drv.hostPct);
  const support = Math.round(revenue * drv.supPct);
  const grossProfit = revenue - hosting - support;
  const gmPct = grossProfit / revenue;
  const sm = smOverride != null ? smOverride : Math.round(revenue * drv.smPct);
  const rd = Math.round(revenue * drv.rdPct);
  const ga = Math.round(revenue * drv.gaPct);
  const totalOpex = sm + rd + ga;
  const opIncome = grossProfit - totalOpex;
  const dr = Math.round(endARR * drv.prepaid * 0.5);
  const dDR = dr - open.dr;
  const billings = revenue + dDR;
  const fcf = opIncome + dDR;
  return { drivers: { ...drv }, smOverride: smOverride != null, begARR, newARR, expARR, churnARR, endARR, revenue, hosting, support, grossProfit, gmPct,
    sm, rd, ga, totalOpex, opIncome, dr, dDR, billings, fcf };
}

// Share of ending ARR billed this quarter: annual renewals (25% of beginning ARR) + new + expansion.
export function billingCohortWeight(Q) {
  return Math.min(1, (0.25 * Q.begARR + Q.newARR + Q.expARR) / Q.endARR);
}

// hist = quarters before this one (index aligned), Q = this quarter at index idx
function deriveMetrics(Q, hist, idx) {
  Q.hostingPct = Q.hosting / Q.revenue;
  Q.supportPct = Q.support / Q.revenue;
  Q.smPct = Q.sm / Q.revenue;
  Q.rdPct = Q.rd / Q.revenue;
  Q.gaPct = Q.ga / Q.revenue;
  Q.opexPct = Q.totalOpex / Q.revenue;
  Q.opMarginPct = Q.opIncome / Q.revenue;
  Q.fcfMargin = Q.fcf / Q.revenue;
  Q.monthlyBurn = Math.max(0, -Q.fcf) / 3;
  Q.runway = Q.monthlyBurn > 0 ? Q.endCash / Q.monthlyBurn : null;
  Q.cacPayback = Q.sm / ((Q.newARR + Q.expARR) * Q.gmPct) * 12;
  if (idx >= 3) {
    const w = [hist[idx - 3], hist[idx - 2], hist[idx - 1], Q];
    const exp = w.reduce((s, x) => s + x.expARR, 0);
    const churn = w.reduce((s, x) => s + x.churnARR, 0);
    Q.ndr = (w[0].begARR + exp - churn) / w[0].begARR;
  } else Q.ndr = null;
  if (idx >= 4) {
    Q.arrYoY = Q.endARR / hist[idx - 4].endARR - 1;
    Q.ruleOf40 = (Q.arrYoY + Q.fcfMargin) * 100;
  } else { Q.arrYoY = null; Q.ruleOf40 = null; }
  return Q;
}

function quarterLabel(curQ, curFY, offset) {
  const idx = curFY * 4 + (curQ - 1) - offset;
  return `Q${(idx % 4) + 1} FY${String(Math.floor(idx / 4)).padStart(2, '0')}`;
}

// ---------------------------------------------------------------- generator
export function generateCompany(seed, archetype) {
  const P = ARCHETYPES[archetype];
  if (!P) throw new Error(`Unknown archetype ${archetype}`);
  const r = mulberry32(seed);
  const startARR = Math.round(uni(r, P.startARR[0], P.startARR[1]));
  const targetRunway = uni(r, 15, 36);
  const curQ = 1 + Math.floor(r() * 4);
  const curFY = 25 + Math.floor(r() * 2);
  // Rejection loop (deterministic): redraw drivers/anomalies until the starting-runway target is feasible
  // without cash going below 3 months of burn in any quarter. See CLAUDE.md "Starting cash".
  let base, drivers, plan, act, n, ids, mag, smUplift, billingDrop, opening, quarters, prev, budget, smOv, actual;
  let budgetBurn, refBurn, targetEnd, cumBefore7, openCash, floor, minEnd;
  for (let attempt = 0; attempt < 50; attempt++) {
    base = {};
    for (const k of DRIVER_KEYS) base[k] = uni(r, P[k][0], P[k][1]);
    drivers = [];
    for (let q = 0; q < 8; q++) {
      const d = {};
      for (const k of DRIVER_KEYS) d[k] = base[k] * (1 + uni(r, -DRIFT(k), DRIFT(k)));
      drivers.push(d);
    }
    plan = drivers[7];
    act = {};
    for (const k of DRIVER_KEYS) act[k] = plan[k] * (1 + (r() < 0.5 ? -1 : 1) * uni(r, 0.01, 0.03));

    // anomalies
    n = r() < 0.5 ? 1 : 2;
    ids = [pick(r, ANOMALY_IDS)];
    if (n === 2) {
      const ok = ANOMALY_IDS.filter((id) => id !== ids[0] && !linesOverlap(id, ids[0]));
      ids.push(pick(r, ok));
    }
    mag = {};
    smUplift = null;
    billingDrop = null;
    // hiring_pull_forward: other opex drivers' noise may not offset the R&D overage (opex and burn must be hit)
    if (ids.includes('hiring_pull_forward')) {
      for (const k of ['gaPct', 'smPct']) act[k] = plan[k] * (1 + Math.abs(act[k] / plan[k] - 1));
    }
    for (const id of ids) {
      if (id === 'hosting_outgrowth') { mag[id] = uni(r, 0.15, 0.35); act.hostPct = plan.hostPct * (1 + mag[id]); }
      if (id === 'paid_search_inflation') { mag[id] = uni(r, 0.15, 0.30); act.newRate = plan.newRate * (1 - mag[id]); smUplift = uni(r, 0.05, 0.15); }
      if (id === 'billing_shift') {
        // drop applies to the cohort billed this quarter (renewals + new + expansion), see CLAUDE.md
        billingDrop = Math.min(uni(r, 0.10, 0.25), plan.prepaid - 0.05);
        mag[id] = billingDrop;
      }
      if (id === 'churn_spike') { mag[id] = uni(r, 0.5, 1.0); act.churnRate = plan.churnRate * (1 + mag[id]); }
      if (id === 'hiring_pull_forward') { mag[id] = uni(r, 0.10, 0.20); act.rdPct = plan.rdPct * (1 + mag[id]); }
    }

    // flows (cash filled afterwards)
    opening = { endARR: startARR, dr: Math.round(startARR * drivers[0].prepaid * 0.5), endCash: 0 };
    quarters = [];
    prev = opening;
    for (let q = 0; q < 7; q++) { const Q = buildFlows(prev, drivers[q]); quarters.push(Q); prev = Q; }
    budget = buildFlows(prev, plan);
    smOv = smUplift != null ? Math.round(budget.sm * (1 + smUplift)) : null;
    if (billingDrop != null) {
      const pre = buildFlows(prev, act, smOv); // ARR flows do not depend on prepaid share
      act.prepaid = plan.prepaid - billingDrop * billingCohortWeight(pre);
    }
    actual = buildFlows(prev, act, smOv);
    quarters.push(actual);

    // cash: budget runway = targetRunway months (see CLAUDE.md)
    budgetBurn = Math.max(0, -budget.fcf) / 3;
    refBurn = budgetBurn > 0 ? budgetBurn : budget.totalOpex * 0.1 / 3;
    targetEnd = budgetBurn > 0 ? targetRunway * refBurn : Math.max(targetRunway * refBurn, budget.revenue);
    cumBefore7 = quarters.slice(0, 7).reduce((s, x) => s + x.fcf, 0);
    openCash = Math.round(targetEnd - budget.fcf - cumBefore7);
    const ends = [openCash];
    let c = openCash;
    for (let q = 0; q < 7; q++) { c += quarters[q].fcf; ends.push(c); }
    ends.push(c + budget.fcf, c + actual.fcf);
    floor = 3 * refBurn;
    minEnd = Math.min(...ends);
    if (budgetBurn === 0 || minEnd >= floor || attempt === 49) {
      if (minEnd < floor) openCash += Math.ceil(floor - minEnd); // last resort, never reached in tests
      opening.endCash = openCash;
      break;
    }
  }

  let cash = openCash;
  for (let q = 0; q < 8; q++) {
    const Q = quarters[q];
    Q.begCash = cash; Q.endCash = cash + Q.fcf; cash = Q.endCash;
  }
  budget.begCash = quarters[6].endCash; budget.endCash = budget.begCash + budget.fcf;

  const curOffset = (q) => 7 - q;
  quarters.forEach((Q, q) => { Q.idx = q; Q.label = quarterLabel(curQ, curFY, curOffset(q)); deriveMetrics(Q, quarters, q); });
  budget.idx = 7; budget.label = quarters[7].label;
  deriveMetrics(budget, quarters, 7);

  const ds = { seed: seed >>> 0, archetype, startARR, opening, targetRunway, base, quarters, budget, current: 7, py: 3 };
  ds.bva = buildBvA(ds);
  ds.anomalies = ids.map((id) => ({ id, lines: ANOMALIES[id].lines.slice(), primary: ANOMALIES[id].primary,
    magnitude: mag[id], severity: anomalySeverity(id, ds), diagnostic: diagnose(id, ds) }));
  ds.anomalies.sort((a, b) => b.severity - a.severity);
  return ds;
}

export function buildBvA(ds) {
  const A = ds.quarters[7], B = ds.budget, PY = ds.quarters[3];
  return ROWS.map((row) => {
    const a = A[row.key], b = B[row.key], py = PY[row.key];
    const out = { key: row.key, label: row.label, kind: row.kind, dir: row.dir, actual: a, budget: b, py,
      var: null, varPct: null, varBps: null, fav: 0 };
    if (row.kind === 'usd') {
      out.var = a - b;
      out.varPct = b !== 0 ? out.var / Math.abs(b) : null;
    } else if (row.kind === 'pct') {
      if (a != null && b != null) { out.var = a - b; out.varBps = (a - b) * 10000; }
    } else if (row.kind === 'months') {
      if (a != null && b != null) out.var = a - b;
    }
    if (out.var != null) {
      const material = row.kind === 'pct' ? Math.abs(out.varBps) >= 10
        : out.varPct != null ? Math.abs(out.varPct) >= 0.005 : out.var !== 0;
      out.fav = material ? Math.sign(out.var) * row.dir : 0;
    }
    return out;
  });
}

function anomalySeverity(id, ds) {
  const A = ds.quarters[7], B = ds.budget;
  switch (id) {
    case 'hosting_outgrowth': return A.hosting - B.hosting;
    case 'hiring_pull_forward': return A.rd - B.rd;
    case 'paid_search_inflation': return B.newARR - A.newARR;
    case 'churn_spike': return A.churnARR - B.churnARR;
    case 'billing_shift': return B.dDR - A.dDR;
  }
  return 0;
}

const word = (v, pos, neg) => (v >= 0 ? pos : neg);
const absPct1 = (d) => `${Math.abs(d * 100).toFixed(1)}%`;

export function diagnose(id, ds) {
  const A = ds.quarters[7], B = ds.budget;
  const revVarPct = (A.revenue - B.revenue) / Math.abs(B.revenue);
  switch (id) {
    case 'hosting_outgrowth': {
      const bps = (A.gmPct - B.gmPct) * 10000;
      const hv = A.hosting - B.hosting;
      return `Gross margin came in ${Math.abs(Math.round(bps))} bps ${word(bps, 'above', 'below')} plan (${fmtPct(A.gmPct)} vs ${fmtPct(B.gmPct)}). `
        + `Hosting ran ${fmtUSD(Math.abs(hv))} ${word(hv, 'over', 'under')} budget (${fmtSignedPct(hv / B.hosting)}) while revenue was within ${absPct1(revVarPct)} of plan: `
        + 'infrastructure is scaling faster than seats.';
    }
    case 'paid_search_inflation': {
      const nv = (A.newARR - B.newARR) / B.newARR;
      const sv = (A.sm - B.sm) / B.sm;
      return `New ARR landed at ${fmtUSD(A.newARR)} vs ${fmtUSD(B.newARR)} plan (${fmtSignedPct(nv)}) while S&M ran ${fmtUSD(A.sm)} vs ${fmtUSD(B.sm)} (${fmtSignedPct(sv)}). `
        + `CAC payback stretched to ${A.cacPayback.toFixed(1)} months vs ${B.cacPayback.toFixed(1)} planned (${A.cacPayback - B.cacPayback >= 0 ? '+' : '−'}${Math.abs(A.cacPayback - B.cacPayback).toFixed(1)} months): paid acquisition is buying less pipeline per dollar.`;
    }
    case 'billing_shift': {
      const bv = (A.billings - B.billings) / Math.abs(B.billings);
      const cashPart = A.monthlyBurn > 0
        ? (B.monthlyBurn > 0
          ? `monthly burn rose to ${fmtUSD(A.monthlyBurn)} vs ${fmtUSD(B.monthlyBurn)} planned`
          : `monthly burn hit ${fmtUSD(A.monthlyBurn)} vs a cash-flow-positive plan`)
        : `free cash flow fell to ${fmtUSD(A.fcf)} vs ${fmtUSD(B.fcf)} planned`;
      return `Billings came in at ${fmtUSD(A.billings)} vs ${fmtUSD(B.billings)} plan (${fmtSignedPct(bv)}) while GAAP revenue was within ${absPct1(revVarPct)} of plan. `
        + `Deferred revenue finished ${fmtUSD(B.dr - A.dr)} below plan, so ${cashPart}: customers shifted from annual prepay to monthly billing.`;
    }
    case 'churn_spike': {
      const cv = (A.churnARR - B.churnARR) / B.churnARR;
      const ev = A.endARR - B.endARR;
      return `Churned ARR hit ${fmtUSD(A.churnARR)} vs ${fmtUSD(B.churnARR)} plan (${fmtSignedPct(cv)}). `
        + `TTM NDR came in at ${fmtPct(A.ndr)} vs ${fmtPct(B.ndr)} planned and ending ARR ${ev < 0 ? 'missed by' : 'still beat plan by'} ${fmtUSD(Math.abs(ev))}: `
        + 'retention, not acquisition, is the problem.';
    }
    case 'hiring_pull_forward': {
      const rv = A.rd - B.rd;
      const ov = A.totalOpex - B.totalOpex;
      const iv = A.opIncome - B.opIncome;
      return `R&D ran ${fmtUSD(Math.abs(rv))} ${word(rv, 'over', 'under')} budget (${fmtSignedPct(rv / B.rd)}) with revenue within ${absPct1(revVarPct)} of plan. `
        + `Total opex finished ${fmtUSD(Math.abs(ov))} ${word(ov, 'over', 'under')} plan and operating income ${iv < 0 ? 'missed by' : 'beat plan by'} ${fmtUSD(Math.abs(iv))}: `
        + 'hiring landed ahead of the plan.';
    }
  }
  return '';
}

// ---------------------------------------------------------------- validation
const EPS = 1e-9;
export function validate(ds) {
  const f = [];
  const eqI = (a, b, what) => { if (a !== b) f.push(`${what}: ${a} != ${b}`); };
  const eqF = (a, b, what) => {
    if (a == null || b == null) { if (a !== b) f.push(`${what}: ${a} != ${b}`); return; }
    if (!(Math.abs(a - b) <= EPS * Math.max(1, Math.abs(b)))) f.push(`${what}: ${a} != ${b}`);
  };
  const INT_KEYS = ['begARR', 'newARR', 'expARR', 'churnARR', 'endARR', 'revenue', 'hosting', 'support', 'grossProfit',
    'sm', 'rd', 'ga', 'totalOpex', 'opIncome', 'dr', 'dDR', 'billings', 'fcf', 'begCash', 'endCash'];

  function checkQuarter(Q, prev, hist, idx, name) {
    for (const k of INT_KEYS) if (!Number.isInteger(Q[k])) f.push(`${name}.${k} not integer: ${Q[k]}`);
    eqI(Q.begARR, prev.endARR, `${name} BegARR = prior EndARR`);
    eqI(Q.endARR, Q.begARR + Q.newARR + Q.expARR - Q.churnARR, `${name} ARR rollforward`);
    eqI(Q.revenue, Math.round((Q.begARR + Q.endARR) / 8), `${name} revenue formula`);
    eqI(Q.grossProfit, Q.revenue - Q.hosting - Q.support, `${name} gross profit`);
    eqI(Q.totalOpex, Q.sm + Q.rd + Q.ga, `${name} total opex`);
    eqI(Q.opIncome, Q.grossProfit - Q.totalOpex, `${name} operating income`);
    if (!Q.smOverride) eqI(Q.sm, Math.round(Q.revenue * Q.drivers.smPct), `${name} S&M = % of revenue`);
    eqI(Q.dr, Math.round(Q.endARR * Q.drivers.prepaid * 0.5), `${name} deferred revenue`);
    eqI(Q.dDR, Q.dr - prev.dr, `${name} dDR`);
    eqI(Q.billings, Q.revenue + Q.dDR, `${name} billings`);
    eqI(Q.fcf, Q.opIncome + Q.dDR, `${name} FCF`);
    eqI(Q.begCash, prev.endCash, `${name} beginning cash = prior ending cash`);
    eqI(Q.endCash, Q.begCash + Q.fcf, `${name} cash rollforward`);
    const rev = Q.revenue;
    eqF(Q.gmPct, Q.grossProfit / rev, `${name} GM%`);
    eqF(Q.hostingPct, Q.hosting / rev, `${name} hosting %`);
    eqF(Q.supportPct, Q.support / rev, `${name} support %`);
    eqF(Q.smPct, Q.sm / rev, `${name} S&M %`);
    eqF(Q.rdPct, Q.rd / rev, `${name} R&D %`);
    eqF(Q.gaPct, Q.ga / rev, `${name} G&A %`);
    eqF(Q.opexPct, Q.totalOpex / rev, `${name} opex %`);
    eqF(Q.opMarginPct, Q.opIncome / rev, `${name} op margin %`);
    eqF(Q.fcfMargin, Q.fcf / rev, `${name} FCF margin`);
    const burn = Q.fcf < 0 ? -Q.fcf / 3 : 0;
    eqF(Q.monthlyBurn, burn, `${name} monthly burn`);
    eqF(Q.runway, burn > 0 ? Q.endCash / burn : null, `${name} runway`);
    eqF(Q.cacPayback, Q.sm / ((Q.newARR + Q.expARR) * (Q.grossProfit / rev)) * 12, `${name} CAC payback`);
    if (idx >= 3) {
      const w = [hist[idx - 3], hist[idx - 2], hist[idx - 1], Q];
      let e = 0, c = 0; for (const x of w) { e += x.expARR; c += x.churnARR; }
      eqF(Q.ndr, (w[0].begARR + e - c) / w[0].begARR, `${name} NDR`);
    } else if (Q.ndr !== null) f.push(`${name} NDR should be null`);
    if (idx >= 4) {
      const yoy = Q.endARR / hist[idx - 4].endARR - 1;
      eqF(Q.arrYoY, yoy, `${name} ARR YoY`);
      eqF(Q.ruleOf40, (yoy + Q.fcf / rev) * 100, `${name} Rule of 40`);
    }
  }

  const qs = ds.quarters;
  if (!qs || qs.length !== 8) { f.push('expected 8 quarters'); return f; }
  let prev = ds.opening;
  qs.forEach((Q, i) => { checkQuarter(Q, prev, qs, i, `Q${i}(${i === 7 ? 'actual' : 'hist'})`); prev = Q; });
  checkQuarter(ds.budget, qs[6], qs, 7, 'budget');

  // BvA
  const A = qs[7], B = ds.budget, PY = qs[3];
  if (!ds.bva || ds.bva.length !== ROWS.length) f.push('BvA row count');
  else ds.bva.forEach((row, i) => {
    const R = ROWS[i];
    if (row.key !== R.key) f.push(`BvA row ${i} key`);
    eqF(row.actual, A[R.key], `BvA ${R.key} actual`);
    eqF(row.budget, B[R.key], `BvA ${R.key} budget`);
    eqF(row.py, PY[R.key], `BvA ${R.key} PY`);
    const a = A[R.key], b = B[R.key];
    if (R.kind === 'usd') {
      eqF(row.var, a - b, `BvA ${R.key} variance`);
      eqF(row.varPct, b !== 0 ? (a - b) / Math.abs(b) : null, `BvA ${R.key} var%`);
    } else if (a != null && b != null) {
      eqF(row.var, a - b, `BvA ${R.key} variance`);
      if (R.kind === 'pct') eqF(row.varBps, (a - b) * 10000, `BvA ${R.key} bps`);
    }
  });
  const gmRow = ds.bva && ds.bva.find((r) => r.key === 'gmPct');
  if (gmRow) eqF(gmRow.varBps, (A.grossProfit / A.revenue - B.grossProfit / B.revenue) * 10000, 'GM variance bps');

  // anomalies
  const an = ds.anomalies || [];
  if (an.length < 1 || an.length > 2) f.push(`anomaly count ${an.length}`);
  if (an.length === 2) {
    if (an[0].id === an[1].id) f.push('duplicate anomaly');
    if (an[0].lines.some((l) => an[1].lines.includes(l))) f.push('anomalies hit the same line');
    if (an[0].severity < an[1].severity) f.push('anomalies not sorted by severity');
  }
  for (const a of an) if (!a.diagnostic) f.push(`anomaly ${a.id} missing diagnostic`);
  return f;
}

// Generate + validate; on failure regenerate with seed+1.
export function safeGenerate(seed, archetype, warn = () => {}) {
  let s = seed >>> 0;
  for (let i = 0; i < 50; i++) {
    const ds = generateCompany(s, archetype);
    const fails = validate(ds);
    if (!fails.length) return ds;
    warn(`Crunching: dataset seed ${s} failed tie-out (${fails.length}): ${fails.slice(0, 3).join('; ')}. Regenerating with seed+1.`);
    s = (s + 1) >>> 0;
  }
  throw new Error('Could not generate a valid dataset');
}

// ---------------------------------------------------------------- timing / levels
export const M1_FLASHES = 5; // every stage; per-stage flash/answer times live in M1_STAGES
export const M2_TIME_MS = [15000, 12000, 10000, 8000, 6000];
export const M2_QUESTIONS = 8;
export const GATE = { window: 20, drill: 0.60, advance: 0.85, latencyFrac: 0.70 };

export function median(arr) {
  if (!arr.length) return null;
  const s = arr.slice().sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
export function mean(arr) { return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null; }

// window: [{score, latencyMs}] (already the last <= 20 at the current level)
// latencyRule = false: accuracy-only gate (Module 1 stages; speed comes from the shrinking flash times).
export function evaluateGate(window, limitMs, latencyRule = true) {
  const n = window.length;
  const accuracy = mean(window.map((q) => q.score));
  const medianMs = median(window.map((q) => q.latencyMs));
  let status;
  if (n < GATE.window) status = 'Calibrating';
  else if (accuracy < GATE.drill) status = 'Drill';
  else if (accuracy >= GATE.advance && (!latencyRule || medianMs <= GATE.latencyFrac * limitMs)) status = 'Advance';
  else status = 'Hold';
  return { status, n, accuracy, medianMs };
}
export function nextLevel(level, status, max = 5) {
  if (status === 'Drill') return Math.max(1, level - 1);
  if (status === 'Advance') return Math.min(max, level + 1);
  return level;
}
export const nextStage = (stage, status) => nextLevel(stage, status, M1_MAX_STAGE);
// Gate window: last 20 scored questions of a module at the current level (M2) or stage (M1) since the last change.
// M1 reads only rows with a stage (v1.2+); pre-v1.2 M1 rows have no stage and never count.
export function gateWindow(qs, module, lvl, since) {
  const at = module === 'm1' ? (q) => q.stage === lvl : (q) => q.level === lvl;
  return qs.filter((q) => q.module === module && at(q) && q.ts >= since).slice(-GATE.window);
}
// M1: accuracy only. M2: accuracy + median latency <= 70% of the question limit.
export function gateFor(module, window, limitMs) {
  return module === 'm1' ? evaluateGate(window, null, false) : evaluateGate(window, limitMs);
}

// ---------------------------------------------------------------- state migration (pure)
// Schema 2 (v1.2.0): levels.m1 holds the M1 STAGE (1-6). Old states (no schema) restart M1 at Stage 1 with a fresh
// window; M2 level, streak, minutes and logs are untouched.
export const STATE_SCHEMA = 2;
export function migrateState(raw, now) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const st = {
    levels: { m1: 1, m2: 1, ...(s.levels || {}) },
    streak: s.streak || 0,
    lastPracticeDate: s.lastPracticeDate || null,
    minutesByDate: s.minutesByDate || {},
    levelSince: { m1: 0, m2: 0, ...(s.levelSince || {}) },
    m1SeenStages: Array.isArray(s.m1SeenStages) ? s.m1SeenStages.slice() : [],
    schema: s.schema || 1,
  };
  let migrated = false;
  if (st.schema < STATE_SCHEMA) {
    st.levels.m1 = 1; st.levelSince.m1 = now; st.m1SeenStages = []; st.schema = STATE_SCHEMA; migrated = true;
  }
  st.levels.m1 = Math.min(M1_MAX_STAGE, Math.max(1, st.levels.m1 | 0 || 1));
  st.levels.m2 = Math.min(5, Math.max(1, st.levels.m2 | 0 || 1));
  return { state: st, migrated };
}

// ---------------------------------------------------------------- scoring
export const UNITS = ['$M', '$k', '%', 'bps', 'mo'];
const UNIT_DEF = { '$M': ['money', 1000], '$k': ['money', 1], '%': ['ratio', 1], 'bps': ['ratio', 0.01], 'mo': ['time', 1] };
export function convertUnit(value, from, to) {
  if (from === to) return value;
  const a = UNIT_DEF[from], b = UNIT_DEF[to];
  if (!a || !b || a[0] !== b[0]) return null;
  return value * a[1] / b[1];
}
// returns {score, value (converted), relErr|absErr}
export function scoreNumeric(expected, expectedUnit, given, givenUnit) {
  if (given == null || !isFinite(given)) return { score: 0, value: null, err: null };
  const v = convertUnit(given, givenUnit, expectedUnit);
  if (v == null) return { score: 0, value: null, err: null };
  if (expected !== 0 && Math.sign(v) !== Math.sign(expected)) return { score: 0, value: v, err: Math.abs(v - expected) / Math.abs(expected) };
  if (expectedUnit === 'bps') {
    const e = Math.abs(v - expected);
    return { score: e <= 10 + 1e-9 ? 1 : e <= 25 + 1e-9 ? 0.5 : 0, value: v, err: expected !== 0 ? e / Math.abs(expected) : null };
  }
  if (expected === 0) return { score: Math.abs(v) < 1e-9 ? 1 : 0, value: v, err: null };
  const rel = Math.abs(v - expected) / Math.abs(expected);
  return { score: rel <= 0.02 + 1e-9 ? 1 : rel <= 0.05 + 1e-9 ? 0.5 : 0, value: v, err: rel };
}

// ---------------------------------------------------------------- Module 1 questions
const M1_FILLERS = ['support', 'ga', 'revenue', 'sm'];
export const M1_METRICS = {
  gm_bps: { tag: 'margin', unit: 'bps', prompt: 'GM % variance vs budget, in bps?' },
  opinc_var: { tag: 'margin', unit: '$k', prompt: 'Operating income variance vs budget?' },
  burn_annual: { tag: 'cash', unit: '$M', prompt: 'Annualized burn run-rate (monthly burn × 12)?' },
  runway: { tag: 'cash', unit: 'mo', prompt: 'Runway in months?' },
  end_arr: { tag: 'growth', unit: '$M', prompt: 'Ending ARR?' },
};
// Expected values use the precision shown in the table.
export function m1MetricValue(metric, ds) {
  const A = ds.quarters[7], B = ds.budget;
  switch (metric) {
    case 'gm_bps': return Math.round((A.gmPct - B.gmPct) * 10000);
    case 'opinc_var': return dispK(A.opIncome - B.opIncome);
    case 'burn_annual': return dispK(A.monthlyBurn) * 12 / 1000;
    case 'runway': return A.runway == null ? null : Math.round(A.runway * 10) / 10;
    case 'end_arr': return dispK(A.endARR) / 1000;
  }
  return null;
}
export function chooseM1Metric(ds, r) {
  const A = ds.quarters[7];
  const burning = A.monthlyBurn > 0;
  switch (ds.anomalies[0].id) {
    case 'hosting_outgrowth': return 'gm_bps';
    case 'hiring_pull_forward': return burning && r() < 0.5 ? 'burn_annual' : 'opinc_var';
    case 'billing_shift': return burning ? (r() < 0.5 ? 'burn_annual' : 'runway') : 'end_arr';
    default: return 'end_arr';
  }
}
// The line that stands for an anomaly when only some rows are visible: its primary line if shown, else its first
// visible highlighted line (churn_spike at Stage 5: NDR is hidden, Ending ARR stands in), else null.
export function visiblePrimary(id, visible) {
  const A = ANOMALIES[id];
  if (!visible || visible.has(A.primary)) return A.primary;
  return A.lines.find((l) => visible.has(l)) || null;
}
// visible: optional Set of row keys shown (Module 1 stage 5). Omitted = the full table (stage 6, v1.1 behaviour).
export function buildM1Questions(ds, qseed, visible = null) {
  const r = mulberry32((qseed ^ 0xA5A5A5A5) >>> 0);
  const prim = ds.anomalies[0];
  const primLine = visiblePrimary(prim.id, visible);
  const injected = ds.anomalies.map((a) => a.id);
  const blocked = new Set();
  for (const id of injected) { ANOMALIES[id].lines.forEach((l) => blocked.add(l)); ANOMALIES[id].downstream.forEach((l) => blocked.add(l)); }
  const otherPrimaries = shuffle(r, ANOMALY_IDS.filter((id) => !injected.includes(id)).map((id) => ANOMALIES[id].primary));
  const pool = [];
  for (const k of [...otherPrimaries, ...shuffle(r, M1_FILLERS)]) {
    if (!blocked.has(k) && !pool.includes(k) && k !== primLine && (!visible || visible.has(k))) pool.push(k);
  }
  const qa = {
    id: 'a', qtype: 'biggest_miss', tag: 'variance_read', kind: 'mc', prompt: 'Which line drove the biggest miss?',
    options: shuffle(r, [primLine, ...pool.slice(0, 3)]).map((k) => ({ key: k, label: ROW_LABEL[k] })),
    answer: primLine, expectedUnit: 'choice',
  };
  const metric = chooseM1Metric(ds, r);
  const M = M1_METRICS[metric];
  const qb = { id: 'b', qtype: metric, tag: M.tag, kind: 'numeric', prompt: M.prompt, answer: m1MetricValue(metric, ds), expectedUnit: M.unit };
  const wrong = shuffle(r, ANOMALY_IDS.filter((id) => !injected.includes(id))).slice(0, 3);
  const qc = {
    id: 'c', qtype: 'root_cause', tag: 'diagnosis', kind: 'mc', prompt: 'What is the root cause?',
    options: shuffle(r, [prim.id, ...wrong]).map((id) => ({ key: id, label: ANOMALIES[id].rootCause })),
    answer: prim.id, expectedUnit: 'choice',
  };
  return [qa, qb, qc];
}

// ---------------------------------------------------------------- Module 1 stages (v1.2, CLAUDE.md section 6)
const R_TOP = ['revenue', 'grossProfit', 'opIncome'];
const R_MARGIN = ['revenue', 'grossProfit', 'gmPct', 'totalOpex', 'opIncome', 'opMarginPct'];
const R_COST = ['revenue', 'hosting', 'support', 'grossProfit', 'gmPct', 'sm', 'rd', 'ga', 'totalOpex', 'opIncome', 'opMarginPct'];
const R_FULL = [...R_COST, 'endARR', 'monthlyBurn', 'runway'];
const C_AB = ['actual', 'budget'];
const C_VAR = ['actual', 'budget', 'var', 'varPct'];
export const COL_LABEL = { actual: 'Actual', budget: 'Budget', var: 'Var $', varPct: 'Var %', py: 'PY' };
// color: 'tint' = tinted variance columns + material-only coloring; 'material' = material-only; 'full' = v1.1 coloring.
export const M1_STAGES = [
  { stage: 1, name: 'Top line', rows: R_TOP, cols: C_AB, flashMs: 15000, answerMs: 15000, nq: 2, color: 'tint', anomalies: null, maxAnomalies: 1 },
  { stage: 2, name: 'Variance', rows: R_TOP, cols: C_VAR, flashMs: 15000, answerMs: 15000, nq: 2, color: 'tint', anomalies: null, maxAnomalies: 1 },
  { stage: 3, name: 'Margins', rows: R_MARGIN, cols: C_VAR, flashMs: 12000, answerMs: 15000, nq: 2, color: 'tint', anomalies: null, maxAnomalies: 1 },
  { stage: 4, name: 'Cost lines', rows: R_COST, cols: C_VAR, flashMs: 12000, answerMs: 12000, nq: 3, color: 'material',
    anomalies: ['hosting_outgrowth', 'paid_search_inflation', 'hiring_pull_forward'], maxAnomalies: 2 },
  { stage: 5, name: 'Full P&L', rows: R_FULL, cols: C_VAR, flashMs: 10000, answerMs: 12000, nq: 3, color: 'material', anomalies: null, maxAnomalies: 2 },
  { stage: 6, name: 'Full + KPIs', rows: ROWS.map((r) => r.key), cols: [...C_VAR, 'py'], flashMs: 10000, answerMs: 12000, nq: 3, color: 'full', anomalies: null, maxAnomalies: 2 },
];
export const M1_MAX_STAGE = M1_STAGES.length;
export const m1Stage = (n) => M1_STAGES[Math.min(M1_MAX_STAGE, Math.max(1, n | 0)) - 1];
// What a learner newly sees when moving from stage n-1 to stage n (session summary on Advance).
export function m1StageAdds(n) {
  if (n <= 1 || n > M1_MAX_STAGE) return [];
  const a = m1Stage(n - 1), b = m1Stage(n);
  const rows = b.rows.filter((k) => !a.rows.includes(k)).map((k) => ROW_LABEL[k]);
  const cols = b.cols.filter((c) => !a.cols.includes(c)).map((c) => `the ${COL_LABEL[c]} column`);
  return [...rows, ...cols];
}

export const MATERIAL = { pct: 3, bps: 50 }; // stages 1-5: only |Var %| >= 3% or |bps| >= 50 get colored
export const ON_PLAN = { within: 1, clearBelow: 0.5, clearAbove: 1.5 }; // % of |budget|
export const CLEAR_RATIO = 1.25; // the winning $ miss must be >= 1.25x the runner-up
export const COST_LINES = ['hosting', 'support', 'sm', 'rd', 'ga'];
export const COST_LINE_OF = { hosting_outgrowth: 'hosting', paid_search_inflation: 'sm', hiring_pull_forward: 'rd' };
const num1 = (x) => { const v = Number(x.toFixed(1)); return v === 0 ? 0 : v; };

// The stage's table exactly as displayed. d* fields are the numbers a learner can read: $k at display precision
// (dispK), % at 0.1, bps integer, months at 0.1. At Stage 1 (no variance columns) dVar = shown actual - shown budget.
export function m1StageView(ds, stage) {
  const st = m1Stage(stage);
  const showVar = st.cols.includes('var');
  return st.rows.map((key) => {
    const r = ds.bva.find((x) => x.key === key);
    const v = { key, label: r.label, kind: r.kind, dir: r.dir, actual: r.actual, budget: r.budget, py: r.py,
      var: r.var, varPct: r.varPct, varBps: r.varBps, dA: null, dB: null, dVar: null, dVarPct: null, dBps: null, tone: 0 };
    if (r.kind === 'usd') {
      v.dA = dispK(r.actual); v.dB = dispK(r.budget);
      if (showVar) { v.dVar = dispK(r.var); v.dVarPct = r.varPct == null ? null : num1(r.varPct * 100); }
      else { v.dVar = v.dA - v.dB; v.dVarPct = v.dB !== 0 ? v.dVar / Math.abs(v.dB) * 100 : null; }
    } else if (r.kind === 'pct') {
      v.dA = r.actual == null ? null : num1(r.actual * 100); v.dB = r.budget == null ? null : num1(r.budget * 100);
      v.dBps = r.varBps == null ? null : Math.round(r.varBps) || 0;
    } else {
      v.dA = r.actual == null ? null : num1(r.actual); v.dB = r.budget == null ? null : num1(r.budget);
      v.dVar = r.var == null ? null : num1(r.var);
    }
    if (st.color === 'full') v.tone = r.fav;
    else if (showVar) {
      let material = false;
      if (r.kind === 'usd') material = v.dVarPct != null && Math.abs(v.dVarPct) >= MATERIAL.pct;
      else if (r.kind === 'pct') material = v.dBps != null && Math.abs(v.dBps) >= MATERIAL.bps;
      else material = v.dVar != null && v.dB != null && v.dB !== 0 && Math.abs(v.dVar / v.dB) * 100 >= MATERIAL.pct;
      v.tone = material ? Math.sign(r.var) * r.dir : 0;
    }
    return v;
  });
}

// 'beat' | 'missed' | 'on_plan' (within 1%), or null when the % is too close to the 1% line to call at a glance.
export function planCall(dVarPct) {
  if (dVarPct == null) return null;
  const a = Math.abs(dVarPct);
  if (a <= ON_PLAN.clearBelow) return 'on_plan';
  if (a < ON_PLAN.clearAbove) return null;
  return dVarPct > 0 ? 'beat' : 'missed';
}
// Largest $ miss among rows (dVar < 0), or null when the runner-up is too close.
function clearBiggestMiss(rows) {
  const misses = rows.filter((v) => v.dVar < 0).sort((a, b) => a.dVar - b.dVar);
  if (!misses.length) return { key: null };
  if (misses.length > 1 && Math.abs(misses[0].dVar) < CLEAR_RATIO * Math.abs(misses[1].dVar)) return null;
  return misses[0];
}
const PLAN_OPTS = [{ key: 'beat', label: 'Beat' }, { key: 'missed', label: 'Missed' }, { key: 'on_plan', label: 'On plan (within 1%)' }];
export const DRIVER_OPTS = [{ key: 'gp', label: 'Gross profit' }, { key: 'opex', label: 'Opex' }, { key: 'both', label: 'Both' }, { key: 'neither', label: 'Neither (no miss)' }];

// Questions for one flash at a stage, or null when the dataset does not fit the stage (wrong anomaly mix, or an
// answer too close to call from the displayed numbers). Every answer is computed from the displayed values.
export function buildM1StageQuestions(ds, stage, qseed) {
  const st = m1Stage(stage);
  if (ds.anomalies.length > st.maxAnomalies) return null;
  if (st.anomalies && !ds.anomalies.every((a) => st.anomalies.includes(a.id))) return null;
  if (stage >= 5) return buildM1Questions(ds, qseed, stage === 5 ? new Set(st.rows) : null);
  const r = mulberry32((qseed ^ 0x3C6EF372) >>> 0);
  const view = m1StageView(ds, stage);
  const row = Object.fromEntries(view.map((v) => [v.key, v]));
  const mc = (id, qtype, tag, prompt, options, answer) => ({ id, qtype, tag, kind: 'mc', prompt, options, answer, expectedUnit: 'choice' });
  const numeric = (id, qtype, tag, prompt, answer, unit) => ({ id, qtype, tag, kind: 'numeric', prompt, answer, expectedUnit: unit });
  const topRows = R_TOP.map((k) => row[k]);

  if (stage === 1) {
    const calls = topRows.map((v) => planCall(v.dVarPct));
    if (calls.includes(null)) return null;
    const missed = topRows.filter((v, i) => calls[i] === 'missed');
    const top = clearBiggestMiss(missed);
    if (!top) return null;
    const answer = top.key || 'none';
    return [
      mc('a', 'biggest_miss_top', 'variance_read', 'Which line missed budget by the most (in $)?',
        [...topRows.map((v) => ({ key: v.key, label: ROW_LABEL[v.key] })), { key: 'none', label: 'All on plan (no miss)' }], answer),
      mc('b', 'opinc_vs_plan', 'variance_read', 'Operating income vs budget?', PLAN_OPTS, planCall(row.opIncome.dVarPct)),
    ];
  }
  if (stage === 2) {
    const top = clearBiggestMiss(topRows);
    if (!top || !top.key || planCall(top.dVarPct) !== 'missed') return null;
    return [
      mc('a', 'biggest_miss_top', 'variance_read', 'Which line missed budget by the most (in $)?',
        topRows.map((v) => ({ key: v.key, label: ROW_LABEL[v.key] })), top.key),
      numeric('b', 'var_pct', 'variance_read', `${ROW_LABEL[top.key]}: Var % vs budget?`, top.dVarPct, '%'),
    ];
  }
  if (stage === 3) {
    const bps = row.gmPct.dBps;
    if (bps == null || Math.abs(bps) < 10) return null;
    const call = planCall(row.opIncome.dVarPct);
    if (call == null) return null;
    let answer = 'neither';
    if (call === 'missed') {
      const gp = Math.max(0, -row.grossProfit.dVar), ox = Math.max(0, row.totalOpex.dVar);
      if (gp + ox <= 0) return null;
      const share = Math.min(gp, ox) / (gp + ox);
      if (share <= 0.15) answer = gp > ox ? 'gp' : 'opex';
      else if (share >= 0.35) answer = 'both';
      else return null;
    }
    return [
      numeric('a', 'gm_bps', 'margin', 'GM % variance vs budget, in bps?', bps, 'bps'),
      mc('b', 'opinc_driver', 'diagnosis', 'What drove the Operating Income miss?', DRIVER_OPTS, answer),
    ];
  }
  // stage 4: the biggest cost overrun must be the cost line of the biggest anomaly
  const prim = ds.anomalies[0];
  const costs = COST_LINES.map((k) => row[k]).sort((a, b) => b.dVar - a.dVar);
  const top = costs[0];
  if (top.key !== COST_LINE_OF[prim.id] || !(top.dVar > 0) || top.dVar < CLEAR_RATIO * Math.max(0, costs[1].dVar)) return null;
  const injected = ds.anomalies.map((a) => a.id);
  const blocked = new Set(injected.flatMap((id) => ANOMALIES[id].lines));
  const pool = shuffle(r, COST_LINES.filter((k) => k !== top.key && !blocked.has(k))).slice(0, 3);
  const qa = mc('a', 'biggest_cost_miss', 'variance_read', 'Which cost line drove the biggest miss?',
    shuffle(r, [top.key, ...pool]).map((k) => ({ key: k, label: ROW_LABEL[k] })), top.key);
  const useBps = prim.id === 'hosting_outgrowth' && r() < 0.5;
  const qb = useBps
    ? numeric('b', 'gm_bps', 'margin', 'GM % variance vs budget, in bps?', row.gmPct.dBps, 'bps')
    : numeric('b', 'cost_var', 'margin', `${ROW_LABEL[top.key]} variance vs budget (Var $)?`, top.dVar, '$k');
  const s4 = st.anomalies.filter((id) => !injected.includes(id));
  const rest = ANOMALY_IDS.filter((id) => !injected.includes(id) && !s4.includes(id));
  const wrong = [...shuffle(r, s4), ...shuffle(r, rest)].slice(0, 3);
  const qc = mc('c', 'root_cause', 'diagnosis', 'What is the root cause?',
    shuffle(r, [prim.id, ...wrong]).map((id) => ({ key: id, label: ANOMALIES[id].rootCause })), prim.id);
  return [qa, qb, qc];
}

// Deterministic re-roll: seed, seed+1, ... until the dataset fits the stage. gen is injectable (tests memoize it).
export function generateForStage(seed, archetype, stage, gen = safeGenerate) {
  let s = seed >>> 0;
  for (let i = 0; i < 2000; i++) {
    const ds = gen(s, archetype);
    const questions = buildM1StageQuestions(ds, stage, ds.seed);
    if (questions) return { ds, questions, rerolls: i, stage };
    s = (ds.seed + 1) >>> 0;
  }
  throw new Error(`No dataset fits stage ${stage} from seed ${seed}`);
}

// Guided-scan markers (numbered scan order) for the rows visible at a stage.
// col: which cell carries the marker ('label' | 'actual' | 'var' | 'varPct').
export function m1GuideMarkers(view, stage) {
  const st = m1Stage(stage);
  const has = (k) => view.some((v) => v.key === k);
  const showVar = st.cols.includes('var');
  const out = [];
  out.push(showVar
    ? { n: 1, key: 'revenue', col: 'varPct', caption: 'Revenue Var %: did the top line land? Under 1% means look lower down.' }
    : { n: 1, key: 'revenue', col: 'label', caption: 'Revenue, Actual vs Budget: did the top line land?' });
  out.push(has('gmPct')
    ? { n: 2, key: 'gmPct', col: 'label', caption: 'GM %: is cost of revenue eating the margin?' }
    : { n: 2, key: 'grossProfit', col: 'label', caption: 'Gross Profit: did the margin hold after cost of revenue?' });
  out.push({ n: 3, key: 'opIncome', col: 'label', caption: 'Operating Income: how much of the miss reached the bottom line?' });
  if (showVar) {
    const red = view.filter((v) => v.tone < 0);
    const usd = red.filter((v) => v.kind === 'usd').sort((a, b) => Math.abs(b.dVar) - Math.abs(a.dVar));
    const pct = red.filter((v) => v.kind === 'pct').sort((a, b) => Math.abs(b.dBps) - Math.abs(a.dBps));
    const big = usd[0] || pct[0];
    if (big) out.push({ n: 4, key: big.key, col: 'var', caption: `Biggest red cell (${big.label}): the line to explain first.` });
  }
  return out;
}

// ---------------------------------------------------------------- Module 2 templates
export const M2_TEMPLATES = {
  T1: { tag: 'cash', unit: '$M', name: 'Annualized burn' },
  T2: { tag: 'cash', unit: 'mo', name: 'Runway' },
  T3: { tag: 'margin', unit: 'bps', name: 'GM impact' },
  T4: { tag: 'unit_econ', unit: 'mo', name: 'CAC payback' },
  T5: { tag: 'growth', unit: '%', name: 'Rule of 40' },
  T6: { tag: 'growth', unit: '%', name: 'NDR' },
};
export function m2Pool(level) {
  if (level <= 2) return ['T1', 'T2'];
  if (level === 3) return ['T1', 'T2', 'T3', 'T4', 'T6'];
  return ['T1', 'T2', 'T3', 'T4', 'T5', 'T6'];
}
// Anchor rounding (CLAUDE.md section 7)
export const anchorARR = (k) => Math.max(0.5, Math.round(k / 500) / 2); // $M to 0.5
export const anchorFlow = (k) => Math.max(0.1, Math.round(k / 100) / 10); // $M to 0.1
export const anchorBurn = (k) => Math.round(k / 50) * 50; // $k to 50
export const anchorCash = (k) => Math.round(k / 1000); // $M to 1
export const anchorPct = (d) => Math.round(d * 100); // whole %

function m2Burn(A, r) {
  let b = anchorBurn(A.monthlyBurn);
  if (b < 100) b = Math.max(100, anchorBurn(A.totalOpex / 3 * uni(r, 0.15, 0.35)));
  return b;
}
const f1 = (x) => x.toFixed(1);
const f2 = (x) => trimNum(x, 2);

export function buildM2Question(seed, archetype, templateId, compound) {
  const ds = safeGenerate(seed, archetype);
  const r = mulberry32(((ds.seed * 31) ^ 0x5bd1e995 ^ templateId.charCodeAt(1)) >>> 0);
  const A = ds.quarters[7], B = ds.budget;
  const T = M2_TEMPLATES[templateId];
  let prompt, anchors, answer, steps;
  switch (templateId) {
    case 'T1': {
      const burn = m2Burn(A, r);
      const h = pick(r, [50, 100, 150, 200, 250, 300]);
      const c = compound ? pick(r, [50, 100, 150]) : 0;
      const nb = burn + h - c;
      answer = nb * 12 / 1000;
      anchors = { burn, h, c };
      prompt = `Monthly burn is ${fmtKM(burn)}. We add ${fmtM(h * 12 / 1000)}/yr of hiring${compound ? ` and cut ${fmtM(c * 12 / 1000)}/yr of software spend` : ''}. New annualized burn?`;
      steps = [`${fmtM(h * 12 / 1000)}/yr = ${fmtKM(h)}/mo`];
      if (compound) steps.push(`${fmtM(c * 12 / 1000)}/yr = ${fmtKM(c)}/mo`);
      steps.push(`${fmtKM(burn)} + ${fmtKM(h)}${compound ? ` − ${fmtKM(c)}` : ''} = ${fmtKM(nb)}/mo`, `× 12 = ${fmtM(answer)}`);
      break;
    }
    case 'T2': {
      const cash = Math.max(3, anchorCash(A.endCash));
      const burn = m2Burn(A, r);
      let d = pick(r, [50, 100, 150, 200, -50, -100]);
      if (burn + d < 100) d = Math.abs(d);
      const one = compound ? pick(r, [1, 2, 3]) : 0;
      const nb = burn + d, nc = cash + one;
      answer = nc * 1000 / nb;
      anchors = { cash, burn, d, one };
      prompt = `Cash is ${fmtM(cash)} and monthly burn is ${fmtKM(burn)}. Burn ${d > 0 ? 'rises' : 'falls'} by ${fmtKM(Math.abs(d))}/mo${compound ? `, and we collect a ${fmtM(one)} one-time payment` : ''}. Runway in months?`;
      steps = [`New burn: ${fmtKM(burn)} ${d > 0 ? '+' : '−'} ${fmtKM(Math.abs(d))} = ${fmtKM(nb)}/mo`];
      if (compound) steps.push(`Cash: ${fmtM(cash)} + ${fmtM(one)} = ${fmtM(nc)}`);
      steps.push(`${fmtM(nc)} ÷ ${fmtM(nb / 1000, 3)}/mo = ${f1(answer)} mo`);
      break;
    }
    case 'T3': {
      const rev = anchorARR(A.revenue);
      const p = Math.max(1, anchorPct(A.hostingPct));
      const host = rev * p / 100;
      const x = pick(r, [10, 15, 20, 25, 30, 40, 50]);
      const g = compound ? pick(r, [5, 10, 20]) : 0;
      const newShare = p * (1 + x / 100) / (1 + g / 100); // % of new revenue
      answer = -(newShare - p) * 100;
      anchors = { rev, p, x, g };
      prompt = `Quarterly revenue is ${fmtM(rev)} and hosting is ${fmtM(host, 3)} (${p}% of revenue). Hosting rises ${x}%${compound ? ` while revenue grows ${g}%` : ' with revenue flat'}. Change in gross margin (bps)?`;
      if (!compound) steps = [`Hosting = ${p}% of revenue`, `${x}% × ${p}% = ${f2(p * x / 100)} pts`, `GM ${fmtBps(answer)}`];
      else steps = [`Hosting share: ${p}% × ${f2(1 + x / 100)} = ${f2(p * (1 + x / 100))}% of old revenue`,
        `÷ ${f2(1 + g / 100)} = ${f2(newShare)}% of new revenue`, `${f2(newShare)}% − ${p}% → GM ${fmtBps(answer)}`];
      break;
    }
    case 'T4': {
      const sm = anchorFlow(A.sm);
      const na = anchorFlow(A.newARR);
      const gm = anchorPct(A.gmPct);
      const n2 = compound ? na * 0.9 : na;
      const gmArr = n2 * gm / 100;
      answer = sm / gmArr * 12;
      anchors = { sm, na, gm };
      prompt = `Quarterly S&M is ${fmtM(sm)}, new ARR is ${fmtM(na)}, gross margin is ${gm}%${compound ? ', and bookings miss by 10%' : ''}. CAC payback in months?`;
      steps = [];
      if (compound) steps.push(`Bookings −10%: ${fmtM(na)} → ${fmtM(n2, 3)}`);
      steps.push(`GM-adjusted new ARR: ${fmtM(n2, 3)} × ${gm}% = ${fmtM(gmArr, 3)}`, `${fmtM(sm)} ÷ ${fmtM(gmArr, 3)} = ${f2(sm / gmArr)} yrs`, `× 12 = ${f1(answer)} mo`);
      break;
    }
    case 'T5': {
      const py = anchorARR(ds.quarters[3].endARR);
      const plan = anchorARR(B.endARR);
      const miss = Math.max(0.5, Math.round(plan * uni(r, 0.02, 0.06) * 2) / 2);
      const fcf = anchorPct(B.fcfMargin);
      const slip = compound ? pick(r, [2, 3, 5]) : 0;
      const cur = plan - miss;
      const growth = (cur / py - 1) * 100;
      const f = fcf - slip;
      answer = growth + f;
      anchors = { py, plan, miss, fcf, slip };
      prompt = `ARR was ${fmtM(py)} a year ago. Plan has ARR at ${fmtM(plan)} now, but we miss by ${fmtM(miss)}. FCF margin is ${fcf}%${compound ? ` and slips ${slip} points` : ''}. New Rule of 40?`;
      steps = [`ARR: ${fmtM(plan)} − ${fmtM(miss)} = ${fmtM(cur)}`, `Growth: ${fmtM(cur)} ÷ ${fmtM(py)} − 1 = ${f1(growth)}%`];
      if (compound) steps.push(`FCF margin: ${fcf} − ${slip} = ${f}%`);
      steps.push(`${f1(growth)} + (${f}) = ${f1(answer)}`);
      break;
    }
    case 'T6': {
      const w = ds.quarters.slice(4, 8);
      const beg = anchorARR(w[0].begARR);
      const exp = anchorFlow(w.reduce((s, x) => s + x.expARR, 0));
      const churn = anchorFlow(w.reduce((s, x) => s + x.churnARR, 0));
      const c2 = compound ? churn * 1.2 : churn;
      const net = exp - c2;
      answer = (beg + net) / beg * 100;
      anchors = { beg, exp, churn };
      prompt = `ARR a year ago was ${fmtM(beg)}. Over the last 12 months that base expanded ${fmtM(exp)} and churned ${fmtM(churn)}${compound ? '; now assume churn runs 20% higher' : ''}. NDR?`;
      steps = [];
      if (compound) steps.push(`Churn: ${fmtM(churn)} × 1.2 = ${fmtM(c2, 3)}`);
      steps.push(`Net: ${fmtM(exp)} − ${fmtM(c2, 3)} = ${net >= 0 ? '+' : ''}${fmtM(net, 3)}`, `${fmtM(net, 3)} ÷ ${fmtM(beg)} = ${net >= 0 ? '+' : '−'}${f1(Math.abs(net / beg * 100))}%`, `NDR = ${f1(answer)}%`);
      break;
    }
    default: throw new Error(`Unknown template ${templateId}`);
  }
  return { templateId, id: templateId + (compound ? 'c' : ''), tag: T.tag, unit: T.unit, name: T.name, compound: !!compound,
    seed: ds.seed, archetype, prompt, anchors, answer, steps, company: { label: ds.quarters[7].label } };
}

// ---------------------------------------------------------------- Baseline Test (v1.3, CLAUDE.md section 7b)
// Fixed 40-item diagnostic battery. Never touches M1/M2 levels, stages or gates.
// Gap buckets on |Var %| (= (Actual - Budget) / |Budget|, from the DISPLAYED numbers). Values are drawn from the
// inner range so the displayed gap is never near a bucket edge.
export const BL_BUCKETS = [
  { key: 'on_plan', label: 'On plan (<1%)', lo: 0, hi: 0.005, inner: [0, 0.003] },
  { key: 'small', label: 'About 2-3%', lo: 0.02, hi: 0.03, inner: [0.022, 0.028] },
  { key: 'medium', label: 'About 5-6%', lo: 0.05, hi: 0.06, inner: [0.052, 0.058] },
  { key: 'large', label: 'About 10%', lo: 0.09, hi: 0.11, inner: [0.093, 0.107] },
  { key: 'very_large', label: '15%+', lo: 0.15, hi: 0.18, inner: [0.155, 0.175] },
];
export const BL_LINES = {
  revenue: { label: 'Revenue', cost: false }, grossProfit: { label: 'Gross Profit', cost: false },
  opIncome: { label: 'Operating Income', cost: false }, totalOpex: { label: 'Total Opex (cost)', cost: true },
  sm: { label: 'S&M (cost)', cost: true },
};
export const BL_TYPES = ['0a', '0b', '0c', '1'];
export const BL_PER_TYPE = 5;
export const BL_TIME_MS = { '0a': 5000, '0b': 8000, '0c': 8000, 1: 15000 }; // Block T answer timers
export const BL_FLASH_MS = 15000; // Block T type-1 table flash
export const BL_MIN_BUDGET = 300; // $k: smaller budgets make display rounding too coarse for the buckets
export const BL_MATERIAL = 0.03;
export const BL_CLEAR_BAND = [0.02, 0.04]; // type 1: re-roll if any line's |Var %| is in this band
export const BL_SCAN_OPTS = [{ key: 'revenue', label: 'Revenue' }, { key: 'cogs', label: 'Cost of revenue' },
  { key: 'opex', label: 'Opex' }, { key: 'none', label: 'No miss' }];
export const BL_DIR_OPTS = [{ key: 'beat', label: 'Beat' }, { key: 'miss', label: 'Miss' }, { key: 'on_plan', label: 'On plan' }];

// Display: $X.XXM (2 decimals) at >= $1M, $XXXk below; negatives in parentheses.
export function dispK2(v) {
  const r = Math.round(v);
  const d = Math.abs(r) >= 1000 ? Math.round(v / 10) * 10 : r;
  return d === 0 ? 0 : d;
}
export function fmtUSD2(v) {
  const d = dispK2(v), a = Math.abs(d);
  const s = a >= 1000 ? `$${(a / 1000).toFixed(2)}M` : `$${a}k`;
  return d < 0 ? `(${s})` : s;
}
export const blVar = (a, b) => (a - b) / Math.abs(b);
// Bucket index (0-4) of a displayed |gap|, or -1 when it falls between buckets.
export function blBucketOf(absV) {
  return BL_BUCKETS.findIndex((b, i) => (i === 0 ? absV < b.hi : absV >= b.lo - 1e-12 && absV <= b.hi + 1e-12));
}
// Direction of a displayed line: 'beat' | 'miss' | 'on_plan' (on plan = |gap| < 0.5%). Cost lines: above budget = miss.
export function blDirection(key, actual, budget) {
  const v = blVar(actual, budget);
  if (Math.abs(v) < BL_BUCKETS[0].hi) return 'on_plan';
  return (v > 0) !== BL_LINES[key].cost ? 'beat' : 'miss';
}

// One displayed line with a gap in bucket `bucket`, direction dir ('beat'|'miss'; ignored for on plan). null if the
// budget is too small to show that gap cleanly.
function blMakeLine(r, ds, key, bucket, dir) {
  const B = dispK2(ds.budget[key]);
  if (Math.abs(B) < BL_MIN_BUDGET) return null;
  const bk = BL_BUCKETS[bucket];
  const good = dir === 'beat' ? 1 : -1;
  for (let i = 0; i < 40; i++) {
    const m = uni(r, bk.inner[0], bk.inner[1]);
    const sign = bucket === 0 ? (r() < 0.5 ? -1 : 1) : (BL_LINES[key].cost ? -good : good);
    const A = dispK2(B + sign * Math.abs(B) * m);
    const g = Math.abs(blVar(A, B));
    if (g < bk.inner[0] - 1e-12 || g > bk.inner[1] + 1e-12) continue;
    if (bucket > 0 && Math.sign(A - B) !== sign) continue;
    return { key, label: BL_LINES[key].label, actual: A, budget: B };
  }
  return null;
}
// Lines on one company (one company per item). keys: candidate line keys in preference order; specs: [{bucket, dir}].
function blLinesFor(seed, pickKeys, specs) {
  for (let s = seed >>> 0, k = 0; k < 200; k++, s = (s + 1) >>> 0) {
    const r = mulberry32((s ^ 0x6A09E667) >>> 0);
    const arch = r() < 0.5 ? 'B2B' : 'B2C';
    const ds = safeGenerate(s, arch);
    const keys = shuffle(r, pickKeys);
    const out = [];
    for (const sp of specs) {
      let line = null;
      for (const key of keys) {
        if (out.some((l) => l.key === key)) continue;
        line = blMakeLine(r, ds, key, sp.bucket, sp.dir);
        if (line) break;
      }
      if (!line) break;
      out.push(line);
    }
    if (out.length === specs.length) return { companySeed: ds.seed, archetype: arch, lines: out };
  }
  throw new Error(`Baseline: no company fits from seed ${seed}`);
}
const ALL_LINES = Object.keys(BL_LINES);
const PROFIT_LINES = ['revenue', 'grossProfit', 'opIncome'];

export function blItem0a(seed, bucket, dir) {
  const c = blLinesFor(seed, ALL_LINES, [{ bucket, dir }]);
  return { type: '0a', seed: seed >>> 0, ...c, prompt: 'Beat, miss, or on plan?', options: BL_DIR_OPTS,
    answer: bucket === 0 ? 'on_plan' : dir, trueBucket: null };
}
export function blItem0b(seed, bucket, dir) {
  const c = blLinesFor(seed, ALL_LINES, [{ bucket, dir }]);
  return { type: '0b', seed: seed >>> 0, ...c, prompt: 'How big is the gap?',
    options: BL_BUCKETS.map((b, i) => ({ key: String(i), label: b.label })), answer: String(bucket), trueBucket: bucket };
}
// 0c: two revenue/profit lines, buckets differ by >= 1. Answer: the line that missed by more (in %), else neither.
export function blItem0c(seed, specs) {
  const c = blLinesFor(seed, PROFIT_LINES, specs);
  const missed = c.lines.map((l, i) => ({ i, b: specs[i].bucket, miss: specs[i].bucket > 0 && specs[i].dir === 'miss' }))
    .filter((x) => x.miss).sort((x, y) => y.b - x.b);
  const answer = missed.length ? (missed[0].i === 0 ? 'A' : 'B') : 'neither';
  return { type: '0c', seed: seed >>> 0, ...c, specs, prompt: 'Which missed by more, in %?',
    options: [{ key: 'A', label: `Line A: ${c.lines[0].label}` }, { key: 'B', label: `Line B: ${c.lines[1].label}` },
      { key: 'neither', label: 'Neither missed' }], answer, trueBucket: null };
}

// Type 1 rule (top-down; material = Var % <= -3% from displayed numbers; beats are not misses).
export function blScanAnswer(lines) {
  const v = Object.fromEntries(lines.map((l) => [l.key, blVar(l.actual, l.budget)]));
  if (v.revenue <= -BL_MATERIAL) return 'revenue';
  if (v.grossProfit <= -BL_MATERIAL) return 'cogs';
  if (v.opIncome <= -BL_MATERIAL) return 'opex';
  return 'none';
}
const blClear = (lines) => lines.every((l) => { const g = Math.abs(blVar(l.actual, l.budget)); return g < BL_CLEAR_BAND[0] || g > BL_CLEAR_BAND[1]; });
// Revenue overlay (decision): the generator almost never misses revenue by >= 3% (about 1 in 4,000 clean items),
// so a 'revenue' target takes the generated actual and removes v = 5-11% of budget revenue; cost of revenue moves
// with revenue (actual GM % held) and opex is unchanged, so GP and operating income fall by the same $.
export function blRevenueOverlay(A, B, v) {
  const rev = Math.round(B.revenue * (1 - v));
  const dRev = A.revenue - rev;
  const dGP = Math.round(dRev * A.gmPct);
  return { revenue: rev, grossProfit: A.grossProfit - dGP, opIncome: A.opIncome - dGP, dRev, dGP };
}
// target: 'revenue' | 'cogs' | 'opex' | 'none' | null (natural). Re-rolls seed+1 deterministically.
export function blItem1(seed, target = null) {
  let s = seed >>> 0;
  for (let i = 0; i < 3000; i++, s = (s + 1) >>> 0) {
    const r = mulberry32((s ^ 0xBB67AE85) >>> 0);
    const arch = r() < 0.5 ? 'B2B' : 'B2C';
    const ds = safeGenerate(s, arch);
    if (ds.anomalies.length !== 1) continue;
    const A = ds.quarters[7], B = ds.budget;
    let act = { revenue: A.revenue, grossProfit: A.grossProfit, opIncome: A.opIncome };
    let overlay = null;
    if (target === 'revenue') { overlay = uni(r, 0.05, 0.11); act = blRevenueOverlay(A, B, overlay); }
    const lines = PROFIT_LINES.map((key) => ({ key, label: BL_LINES[key].label, actual: dispK2(act[key]), budget: dispK2(B[key]) }));
    if (lines.some((l) => l.budget === 0) || !blClear(lines)) continue;
    const answer = blScanAnswer(lines);
    if (target && answer !== target) continue;
    return { type: '1', seed: seed >>> 0, companySeed: ds.seed, archetype: arch, anomaly: ds.anomalies[0].id, overlay,
      rerolls: i, lines, prompt: 'Where did the miss start?', options: BL_SCAN_OPTS, answer, trueBucket: null };
  }
  throw new Error(`Baseline type 1: nothing fits from seed ${seed} (target ${target})`);
}

// The battery: block U (untimed) then block T (timed); each block 5 x 0a, 5 x 0b, 5 x 0c, 5 x 1, new seeds per item.
// Per block: 0a and 0b each use all five buckets once; type 1 targets each answer once plus one natural item.
export function buildBaseline(runSeed) {
  const r = mulberry32((runSeed ^ 0x9E3779B9) >>> 0);
  const seed = () => (r() * 4294967296) >>> 0;
  const dir = () => (r() < 0.5 ? 'miss' : 'beat');
  const items = [];
  for (const block of ['U', 'T']) {
    for (const b of shuffle(r, [0, 1, 2, 3, 4])) items.push(blItem0a(seed(), b, dir()));
    for (const b of shuffle(r, [0, 1, 2, 3, 4])) items.push(blItem0b(seed(), b, dir()));
    for (let k = 0; k < BL_PER_TYPE; k++) {
      const [b1, b2] = shuffle(r, [0, 1, 2, 3, 4]);
      items.push(blItem0c(seed(), [{ bucket: b1, dir: dir() }, { bucket: b2, dir: dir() }]));
    }
    for (const t of shuffle(r, ['revenue', 'cogs', 'opex', 'none', null])) items.push(blItem1(seed(), t));
  }
  items.forEach((it, i) => { it.block = i < 20 ? 'U' : 'T'; it.itemIndex = i + 1; });
  return items;
}

// res: {given (option key|null), latencyMs, viewMs, timedOut}
export function baselineRow(runId, ts, item, res) {
  const given = res.timedOut ? null : res.given;
  const correct = given != null && given === item.answer ? 1 : 0;
  return {
    runId, ts, block: item.block, itemIndex: item.itemIndex, itemType: item.type, seed: item.seed,
    lineNames: item.lines.map((l) => l.label), actuals: item.lines.map((l) => l.actual), budgets: item.lines.map((l) => l.budget),
    trueBucket: item.type === '0b' ? item.trueBucket : null, trueAnswer: item.answer, given, correct,
    latencyMs: res.latencyMs, viewMs: item.type === '1' ? res.viewMs : null, timedOut: res.timedOut ? 1 : 0,
    signedBucketError: item.type === '0b' && given != null ? Number(given) - item.trueBucket : null,
  };
}
export const BL_COLS = ['runId', 'ts', 'block', 'itemIndex', 'itemType', 'seed', 'lineNames', 'actuals', 'budgets', 'trueBucket',
  'trueAnswer', 'given', 'correct', 'latencyMs', 'viewMs', 'timedOut', 'signedBucketError'];

// Summary: item type x block -> {n, accuracy, medianLatencyMs}; plus median viewMs for type 1 untimed.
export function baselineSummary(rows) {
  const cells = {};
  for (const t of BL_TYPES) for (const b of ['U', 'T']) {
    const rs = rows.filter((x) => x.itemType === t && x.block === b);
    cells[`${t}|${b}`] = { n: rs.length, accuracy: mean(rs.map((x) => x.correct)), medianLatencyMs: median(rs.map((x) => x.latencyMs)) };
  }
  const v = rows.filter((x) => x.itemType === '1' && x.block === 'U' && x.viewMs != null).map((x) => x.viewMs);
  return { cells, medianViewMsU: median(v) };
}

// Practice credit (minutes + streak) for a completed baseline run. Touches nothing else in the state.
export function recordPractice(st, minutes, todayStr, yesterdayStr) {
  const out = { ...st, minutesByDate: { ...st.minutesByDate } };
  out.minutesByDate[todayStr] = (out.minutesByDate[todayStr] || 0) + minutes;
  if (st.lastPracticeDate !== todayStr) out.streak = st.lastPracticeDate === yesterdayStr ? st.streak + 1 : 1;
  out.lastPracticeDate = todayStr;
  return out;
}
