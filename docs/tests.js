// Crunching test suite. Runs in the browser (tests.html) and in Node (tests/run.mjs).
import * as E from './engine.js';

const SEEDS = 500;

export function runTests() {
  const results = [];
  const test = (name, fn) => {
    const t0 = Date.now();
    try {
      const detail = fn();
      results.push({ name, pass: true, detail: detail || '', ms: Date.now() - t0 });
    } catch (e) {
      results.push({ name, pass: false, detail: e && e.message ? e.message : String(e), ms: Date.now() - t0 });
    }
  };
  const assert = (c, msg) => { if (!c) throw new Error(msg); };
  const near = (a, b, tol, msg) => assert(a != null && b != null && Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);

  // generate the corpus once
  const corpus = { B2B: [], B2C: [] };
  for (const arch of ['B2B', 'B2C']) for (let s = 1; s <= SEEDS; s++) corpus[arch].push(E.generateCompany(s, arch));
  const all = [...corpus.B2B, ...corpus.B2C];

  // ---------------------------------------------------------------- determinism
  test('PRNG: mulberry32 is deterministic and in [0,1)', () => {
    const a = E.mulberry32(42), b = E.mulberry32(42);
    for (let i = 0; i < 1000; i++) { const x = a(); assert(x === b() && x >= 0 && x < 1, 'mismatch'); }
  });
  test('Determinism: same seed gives a deep-equal dataset (both archetypes)', () => {
    for (const arch of ['B2B', 'B2C']) for (const s of [1, 7, 12345, 4294967295]) {
      assert(JSON.stringify(E.generateCompany(s, arch)) === JSON.stringify(E.generateCompany(s, arch)), `${arch} seed ${s}`);
    }
  });
  test('Determinism: different seeds give different datasets', () => {
    const seen = new Set();
    for (const ds of all) seen.add(JSON.stringify(ds.quarters));
    assert(seen.size === all.length, `only ${seen.size} unique of ${all.length}`);
  });

  // ---------------------------------------------------------------- tie-out
  for (const arch of ['B2B', 'B2C']) {
    test(`Tie-out: ${SEEDS} ${arch} seeds pass validate() with zero failures`, () => {
      let bad = 0, first = '';
      for (const ds of corpus[arch]) { const f = E.validate(ds); if (f.length) { bad++; if (!first) first = `seed ${ds.seed}: ${f[0]}`; } }
      assert(bad === 0, `${bad} datasets failed. ${first}`);
      return `${SEEDS}/${SEEDS} clean`;
    });
  }
  test('Tie-out: validate() catches corrupted datasets', () => {
    const ds = E.generateCompany(99, 'B2B');
    const c1 = JSON.parse(JSON.stringify(ds)); c1.quarters[5].hosting += 1;
    const c2 = JSON.parse(JSON.stringify(ds)); c2.budget.endCash += 1;
    const c3 = JSON.parse(JSON.stringify(ds)); c3.bva[0].var += 1;
    const c4 = JSON.parse(JSON.stringify(ds)); c4.quarters[2].revenue += 1;
    for (const [n, c] of [['hosting', c1], ['cash', c2], ['variance', c3], ['revenue', c4]]) assert(E.validate(c).length > 0, `missed ${n}`);
  });
  test('Tie-out: budget uses actual opening balances', () => {
    for (const ds of all.slice(0, 200)) {
      const q6 = ds.quarters[6];
      assert(ds.budget.begARR === q6.endARR && ds.budget.begCash === q6.endCash && ds.budget.dDR === ds.budget.dr - q6.dr, `seed ${ds.seed}`);
      assert(ds.quarters[7].begCash === ds.budget.begCash, 'actual/budget beginning cash differ');
    }
  });
  test('safeGenerate returns a validated dataset with the requested seed', () => {
    const ds = E.safeGenerate(2024, 'B2C');
    assert(ds.seed === 2024 && E.validate(ds).length === 0, 'not clean');
  });

  // ---------------------------------------------------------------- anomalies
  test('Anomalies: every type injected at least once', () => {
    const count = Object.fromEntries(E.ANOMALY_IDS.map((id) => [id, 0]));
    for (const ds of all) for (const a of ds.anomalies) count[a.id]++;
    for (const id of E.ANOMALY_IDS) assert(count[id] > 0, `${id} never injected`);
    return Object.entries(count).map(([k, v]) => `${k}:${v}`).join(' ');
  });
  test('Anomalies: 1-2 per dataset, disjoint lines, sorted by severity', () => {
    let pairs = 0;
    for (const ds of all) {
      const an = ds.anomalies;
      assert(an.length >= 1 && an.length <= 2, `count ${an.length}`);
      if (an.length === 2) {
        pairs++;
        assert(!an[0].lines.some((l) => an[1].lines.includes(l)), `seed ${ds.seed} overlap`);
        assert(an[0].severity >= an[1].severity, 'unsorted');
      }
    }
    assert(pairs > 0, 'no pairs');
  });
  test('Anomalies: magnitudes land in the specified ranges', () => {
    for (const ds of all) {
      const A = ds.quarters[7], B = ds.budget, P = B.drivers, D = A.drivers;
      const revVar = Math.abs(A.revenue - B.revenue) / B.revenue;
      for (const a of ds.anomalies) {
        const m = `seed ${ds.seed} ${ds.archetype} ${a.id}`;
        if (a.id === 'hosting_outgrowth') {
          const r = D.hostPct / P.hostPct - 1; assert(r >= 0.15 - 1e-12 && r <= 0.35 + 1e-12, `${m} driver ${r}`);
          const hv = (A.hosting - B.hosting) / B.hosting; assert(hv > 0.10 && hv < 0.40, `${m} hosting var ${hv}`);
          if (ds.anomalies.length === 1) assert(revVar < 0.02, `${m} revenue not near plan ${revVar}`);
        }
        if (a.id === 'paid_search_inflation') {
          const r = 1 - D.newRate / P.newRate; assert(r >= 0.15 - 1e-12 && r <= 0.30 + 1e-12, `${m} ${r}`);
          const sv = (A.sm - B.sm) / B.sm, tol = 0.5 / B.sm;
          assert(sv >= 0.05 - tol && sv <= 0.15 + tol, `${m} S&M var ${sv}`);
          assert(A.cacPayback > B.cacPayback, `${m} payback did not degrade`);
        }
        if (a.id === 'billing_shift') {
          const cap = P.prepaid - 0.05;
          assert((a.magnitude >= 0.10 - 1e-12 || Math.abs(a.magnitude - cap) < 1e-12) && a.magnitude <= 0.25 + 1e-12, `${m} cohort drop ${a.magnitude}`);
          const w = (0.25 * A.begARR + A.newARR + A.expARR) / A.endARR;
          assert(Math.abs(D.prepaid - (P.prepaid - a.magnitude * Math.min(1, w))) < 1e-12, `${m} prepaid share ${D.prepaid}`);
          assert(A.dDR < B.dDR && A.fcf < B.fcf, `${m} dDR/FCF not down`);
          if (ds.anomalies.length === 1) assert(revVar < 0.02, `${m} revenue not near plan`);
        }
        if (a.id === 'churn_spike') {
          const r = D.churnRate / P.churnRate - 1; assert(r >= 0.5 - 1e-12 && r <= 1 + 1e-12, `${m} ${r}`);
          assert(A.ndr < B.ndr, `${m} NDR not down`);
        }
        if (a.id === 'hiring_pull_forward') {
          const r = D.rdPct / P.rdPct - 1; assert(r >= 0.10 - 1e-12 && r <= 0.20 + 1e-12, `${m} ${r}`);
          assert(A.rd > B.rd && A.totalOpex > B.totalOpex && A.opIncome < B.opIncome, `${m} R&D/opex/op income`);
        }
      }
    }
  });
  test('Anomalies: diagnostic text contains the correct computed numbers', () => {
    const U = E.fmtUSD, P = E.fmtPct;
    const sp = (d) => { const v = Math.abs(d * 100).toFixed(1); return v === '0.0' ? '0.0%' : `${d >= 0 ? '+' : '−'}${v}%`; };
    let checked = 0;
    for (const ds of all) {
      const A = ds.quarters[7], B = ds.budget;
      const within = `within ${(Math.abs(A.revenue - B.revenue) / B.revenue * 100).toFixed(1)}%`;
      for (const a of ds.anomalies) {
        const t = a.diagnostic;
        const need = [];
        if (a.id === 'hosting_outgrowth') {
          const bps = Math.round((A.grossProfit / A.revenue - B.grossProfit / B.revenue) * 10000);
          need.push(`${Math.abs(bps)} bps ${bps >= 0 ? 'above' : 'below'}`, `(${P(A.grossProfit / A.revenue)} vs ${P(B.grossProfit / B.revenue)})`,
            `Hosting ran ${U(Math.abs(A.hosting - B.hosting))}`, sp((A.hosting - B.hosting) / B.hosting), within);
        }
        if (a.id === 'paid_search_inflation') {
          const pay = (Q) => (Q.sm / ((Q.newARR + Q.expARR) * Q.grossProfit / Q.revenue) * 12).toFixed(1);
          const pd = (A.sm / ((A.newARR + A.expARR) * A.grossProfit / A.revenue) - B.sm / ((B.newARR + B.expARR) * B.grossProfit / B.revenue)) * 12;
          need.push(`${U(A.newARR)} vs ${U(B.newARR)}`, sp((A.newARR - B.newARR) / B.newARR), `${U(A.sm)} vs ${U(B.sm)}`, sp((A.sm - B.sm) / B.sm),
            `${pay(A)} months vs ${pay(B)}`, `(${pd >= 0 ? '+' : '−'}${Math.abs(pd).toFixed(1)} months)`);
        }
        if (a.id === 'billing_shift') {
          need.push(`${U(A.revenue + A.dDR)} vs ${U(B.revenue + B.dDR)}`, `${U(B.dr - A.dr)} below plan`, within);
          if (A.fcf < 0) need.push(U(-A.fcf / 3)); else need.push(U(A.fcf));
        }
        if (a.id === 'churn_spike') {
          need.push(`${U(A.churnARR)} vs ${U(B.churnARR)}`, sp((A.churnARR - B.churnARR) / B.churnARR), `${P(A.ndr)} vs ${P(B.ndr)}`, U(Math.abs(A.endARR - B.endARR)));
        }
        if (a.id === 'hiring_pull_forward') {
          need.push(`R&D ran ${U(Math.abs(A.rd - B.rd))}`, sp((A.rd - B.rd) / B.rd), `opex finished ${U(Math.abs(A.totalOpex - B.totalOpex))}`,
            U(Math.abs(A.opIncome - B.opIncome)), within);
        }
        for (const s of need) assert(t.includes(s), `seed ${ds.seed} ${a.id}: "${s}" not in "${t}"`);
        checked++;
      }
    }
    return `${checked} diagnostics checked`;
  });
  test('Anomalies: example diagnostic (seed 1 B2B)', () => corpus.B2B[0].anomalies.map((a) => a.diagnostic).join(' | '));

  // ---------------------------------------------------------------- ranges
  test('Range: GM% between 55% and 90% (all quarters + budget)', () => {
    let lo = 1, hi = 0;
    for (const ds of all) for (const Q of [...ds.quarters, ds.budget]) {
      lo = Math.min(lo, Q.gmPct); hi = Math.max(hi, Q.gmPct);
      assert(Q.gmPct >= 0.55 && Q.gmPct <= 0.90, `seed ${ds.seed} GM ${Q.gmPct}`);
    }
    return `observed ${(lo * 100).toFixed(1)}%–${(hi * 100).toFixed(1)}%`;
  });
  test('Range: NDR 80–140% (B2B), 50–140% (B2C: churn 4–8%/qtr caps TTM NDR below 80%)', () => {
    const obs = { B2B: [9, 0], B2C: [9, 0] };
    for (const ds of all) for (const Q of [...ds.quarters.slice(3), ds.budget]) {
      const lo = ds.archetype === 'B2B' ? 0.80 : 0.50;
      obs[ds.archetype][0] = Math.min(obs[ds.archetype][0], Q.ndr); obs[ds.archetype][1] = Math.max(obs[ds.archetype][1], Q.ndr);
      assert(Q.ndr >= lo && Q.ndr <= 1.40, `seed ${ds.seed} ${ds.archetype} NDR ${Q.ndr}`);
    }
    return Object.entries(obs).map(([k, [a, b]]) => `${k} ${(a * 100).toFixed(1)}–${(b * 100).toFixed(1)}%`).join(', ');
  });
  test('Range: runway > 0 whenever burning; cash never negative', () => {
    for (const ds of all) {
      assert(ds.opening.endCash > 0, `seed ${ds.seed} opening cash`);
      for (const Q of [...ds.quarters, ds.budget]) {
        assert(Q.endCash > 0, `seed ${ds.seed} cash ${Q.endCash}`);
        if (Q.monthlyBurn > 0) assert(Q.runway > 0, `seed ${ds.seed} runway`);
        else assert(Q.runway === null, 'runway should be CF+');
      }
    }
  });
  test('Realism: starting runway 15–36 months (current-quarter budget, every burning dataset)', () => {
    const out = [];
    for (const arch of ['B2B', 'B2C']) {
      let lo = Infinity, hi = -Infinity, n = 0;
      for (const ds of corpus[arch]) {
        const B = ds.budget;
        if (!(B.monthlyBurn > 0)) continue;
        n++; lo = Math.min(lo, B.runway); hi = Math.max(hi, B.runway);
        assert(B.runway >= 15 - 0.05 && B.runway <= 36.05, `${arch} seed ${ds.seed} runway ${B.runway}`);
        for (const Q of [...ds.quarters, B]) assert(Q.endCash >= 3 * B.monthlyBurn - 1, `${arch} seed ${ds.seed} cash below 3 months of burn`);
      }
      out.push(`${arch} ${lo.toFixed(1)} to ${hi.toFixed(1)} mo (n=${n})`);
    }
    return out.join('; ');
  });

  // ---------------------------------------------------------------- realism (current quarter, actual AND budget)
  const REAL = {
    smPct: { label: 'S&M % of revenue', B2B: [0.25, 0.65], B2C: [0.20, 0.60], get: (Q) => Q.smPct, fmt: (v) => `${(v * 100).toFixed(1)}%` },
    cac: { label: 'CAC payback (months)', B2B: [4, 48], B2C: [4, 48], get: (Q) => Q.sm / ((Q.newARR + Q.expARR) * Q.grossProfit / Q.revenue) * 12, fmt: (v) => v.toFixed(1) },
    fcfm: { label: 'FCF margin', B2B: [-0.70, 0.25], B2C: [-0.70, 0.25], get: (Q) => Q.fcf / Q.revenue, fmt: (v) => `${(v * 100).toFixed(1)}%` },
    r40: { label: 'Rule of 40', B2B: [-50, 80], B2C: [-50, 80], get: (Q) => Q.ruleOf40, fmt: (v) => v.toFixed(1) },
    bm: { label: 'Burn multiple (net burn / net new ARR; skipped unless burning and net new ARR ≥ 2% of beg ARR)', B2B: [0, 5], B2C: [0, 5],
      get: (Q) => (Q.fcf < 0 && Q.endARR - Q.begARR >= 0.02 * Q.begARR ? -Q.fcf / (Q.endARR - Q.begARR) : null), fmt: (v) => `${v.toFixed(2)}x` },
    burnArr: { label: 'Monthly burn / ending ARR', B2B: [0, 0.20], B2C: [0, 0.20], get: (Q) => Math.max(0, -Q.fcf) / 3 / Q.endARR, fmt: (v) => `${(v * 100).toFixed(1)}%` },
  };
  for (const [key, R] of Object.entries(REAL)) {
    test(`Realism: ${R.label} within B2B ${R.B2B.join('…')}, B2C ${R.B2C.join('…')}`, () => {
      const out = [];
      for (const arch of ['B2B', 'B2C']) {
        let lo = Infinity, hi = -Infinity, n = 0;
        const [a, b] = R[arch];
        for (const ds of corpus[arch]) for (const [who, Q] of [['actual', ds.quarters[7]], ['budget', ds.budget]]) {
          const v = R.get(Q);
          if (v == null) continue;
          n++; lo = Math.min(lo, v); hi = Math.max(hi, v);
          assert(v >= a - 1e-9 && v <= b + 1e-9, `${arch} seed ${ds.seed} ${who} (${ds.anomalies.map((x) => x.id).join('+')}): ${R.fmt(v)}`);
        }
        out.push(`${arch} ${R.fmt(lo)} to ${R.fmt(hi)} (n=${n})`);
      }
      return out.join('; ');
    });
  }

  test('Archetype: B2C median churn ≥ 2x B2B; B2C median expansion < B2B (500 seeds, all quarters)', () => {
    const med = (arch, key) => E.median(corpus[arch].flatMap((ds) => ds.quarters.map((Q) => Q[key] / Q.begARR)));
    const cB = med('B2B', 'churnARR'), cC = med('B2C', 'churnARR'), eB = med('B2B', 'expARR'), eC = med('B2C', 'expARR');
    assert(cC >= 2 * cB, `churn B2C ${cC} vs B2B ${cB}`);
    assert(eC < eB, `expansion B2C ${eC} vs B2B ${eB}`);
    const p = (x) => `${(x * 100).toFixed(2)}%`;
    return `median churn/qtr B2B ${p(cB)}, B2C ${p(cC)} (${(cC / cB).toFixed(2)}x); median expansion/qtr B2B ${p(eB)}, B2C ${p(eC)}`;
  });

  // ---------------------------------------------------------------- formatting
  test('Formatting: $, %, bps, months', () => {
    const cases = [[E.fmtUSD(412), '$412k'], [E.fmtUSD(1234), '$1.2M'], [E.fmtUSD(-1234), '($1.2M)'], [E.fmtUSD(-412), '($412k)'],
      [E.fmtUSD(999.6), '$1.0M'], [E.fmtUSD(0), '$0k'], [E.fmtPct(0.7412), '74.1%'], [E.fmtBps(-280.4), '−280 bps'],
      [E.fmtBps(12), '+12 bps'], [E.fmtMonths(17.25), '17.3'], [E.fmtMonths(null), 'CF+'], [E.fmtKM(650), '$650k'], [E.fmtKM(1250), '$1.25M']];
    for (const [a, b] of cases) assert(a === b, `"${a}" != "${b}"`);
  });

  // ---------------------------------------------------------------- scoring
  test('Scoring: numeric thresholds, sign, units, bps', () => {
    const S = (e, eu, g, gu) => E.scoreNumeric(e, eu, g, gu).score;
    const cases = [
      [S(9, '$M', 9, '$M'), 1], [S(9, '$M', 9.18, '$M'), 1], [S(9, '$M', 9.4, '$M'), 0.5], [S(9, '$M', 9.5, '$M'), 0],
      [S(0.75, '$M', 750, '$k'), 1], [S(750, '$k', 0.75, '$M'), 1], [S(9, '$M', 9, '%'), 0], [S(16, 'mo', 16, '$M'), 0],
      [S(-280, 'bps', 280, 'bps'), 0], [S(-280, 'bps', -290, 'bps'), 1], [S(-280, 'bps', -300, 'bps'), 0.5], [S(-280, 'bps', -310, 'bps'), 0],
      [S(-280, 'bps', -2.8, '%'), 1], [S(104, '%', 10400, 'bps'), 1], [S(-1200, '$k', -1.2, '$M'), 1], [S(-1200, '$k', 1200, '$k'), 0],
      [S(16, 'mo', null, 'mo'), 0], [S(16, 'mo', NaN, 'mo'), 0], [S(16, 'mo', 16.32, 'mo'), 1], [S(16, 'mo', 16.8, 'mo'), 0.5],
    ];
    cases.forEach(([a, b], i) => assert(a === b, `case ${i}: ${a} != ${b}`));
  });

  // ---------------------------------------------------------------- gates
  test('Gates: Calibrating / Drill / Advance / Hold, Drill first', () => {
    const w = (n, score, lat) => Array.from({ length: n }, () => ({ score, latencyMs: lat }));
    assert(E.evaluateGate(w(19, 1, 1000), 12000).status === 'Calibrating', 'calibrating');
    assert(E.evaluateGate(w(20, 0.5, 1000), 12000).status === 'Drill', 'drill');
    assert(E.evaluateGate(w(20, 0.9, 8400), 12000).status === 'Advance', 'advance at 70%');
    assert(E.evaluateGate(w(20, 0.9, 8500), 12000).status === 'Hold', 'hold slow');
    assert(E.evaluateGate(w(20, 0.84, 1000), 12000).status === 'Hold', 'hold acc');
    assert(E.evaluateGate([...w(10, 1, 100), ...w(10, 0.5, 100)], 12000).status === 'Hold', 'avg .75');
    assert(E.nextLevel(1, 'Drill') === 1 && E.nextLevel(5, 'Advance') === 5 && E.nextLevel(3, 'Advance') === 4 && E.nextLevel(3, 'Drill') === 2, 'nextLevel');
    assert(E.median([3, 1, 2]) === 2 && E.median([4, 1, 2, 3]) === 2.5, 'median');
  });

  // ---------------------------------------------------------------- M1 builders
  test('M1 builders: answers match independent recomputation', () => {
    const counts = {};
    for (const ds of all) {
      const qs = E.buildM1Questions(ds, ds.seed);
      const A = ds.quarters[7], B = ds.budget;
      const [qa, qb, qc] = qs;
      // a: primary line of the largest-$ anomaly
      const sev = (id) => ({ hosting_outgrowth: A.hosting - B.hosting, hiring_pull_forward: A.rd - B.rd,
        paid_search_inflation: B.newARR - A.newARR, churn_spike: A.churnARR - B.churnARR, billing_shift: B.dDR - A.dDR }[id]);
      const top = ds.anomalies.slice().sort((x, y) => sev(y.id) - sev(x.id))[0];
      assert(qa.answer === E.ANOMALIES[top.id].primary, `seed ${ds.seed} q a`);
      assert(qa.options.length === 4 && new Set(qa.options.map((o) => o.key)).size === 4 && qa.options.some((o) => o.key === qa.answer), `seed ${ds.seed} a options`);
      const hit = new Set(ds.anomalies.flatMap((x) => x.lines));
      assert(qa.options.filter((o) => hit.has(o.key)).length === 1, `seed ${ds.seed} a: distractor is an anomaly line`);
      // b
      const dk = (v) => (Math.abs(Math.round(v)) >= 1000 ? Math.round(v / 100) * 100 : Math.round(v));
      const ind = {
        gm_bps: Math.round((A.grossProfit / A.revenue - B.grossProfit / B.revenue) * 10000),
        opinc_var: dk(A.opIncome - B.opIncome),
        burn_annual: dk(Math.max(0, -A.fcf) / 3) * 12 / 1000,
        runway: A.fcf < 0 ? Math.round(A.endCash / (-A.fcf / 3) * 10) / 10 : null,
        end_arr: dk(A.endARR) / 1000,
      }[qb.qtype];
      near(qb.answer, ind, 1e-9, `seed ${ds.seed} q b ${qb.qtype}`);
      assert(qb.answer != null, `seed ${ds.seed} q b null`);
      counts[qb.qtype] = (counts[qb.qtype] || 0) + 1;
      // c
      assert(qc.answer === top.id && qc.options.length === 4 && new Set(qc.options.map((o) => o.key)).size === 4, `seed ${ds.seed} q c`);
      assert(qc.options.filter((o) => ds.anomalies.some((x) => x.id === o.key)).length === 1, `seed ${ds.seed} c has two injected`);
      // determinism
      assert(JSON.stringify(E.buildM1Questions(ds, ds.seed)) === JSON.stringify(qs), 'M1 builder not deterministic');
    }
    return Object.entries(counts).map(([k, v]) => `${k}:${v}`).join(' ');
  });

  // ---------------------------------------------------------------- M1 stages (v1.2)
  // Independent restatement of the stage spec (CLAUDE.md section 6); deliberately not read from engine constants.
  const TOP = ['revenue', 'grossProfit', 'opIncome'];
  const COST = ['hosting', 'support', 'sm', 'rd', 'ga'];
  const S4R = ['revenue', 'hosting', 'support', 'grossProfit', 'gmPct', 'sm', 'rd', 'ga', 'totalOpex', 'opIncome', 'opMarginPct'];
  const SPEC = {
    1: { rows: TOP, cols: ['actual', 'budget'], flash: 15, answer: 15, nq: 2 },
    2: { rows: TOP, cols: ['actual', 'budget', 'var', 'varPct'], flash: 15, answer: 15, nq: 2 },
    3: { rows: ['revenue', 'grossProfit', 'gmPct', 'totalOpex', 'opIncome', 'opMarginPct'], cols: ['actual', 'budget', 'var', 'varPct'], flash: 12, answer: 15, nq: 2 },
    4: { rows: S4R, cols: ['actual', 'budget', 'var', 'varPct'], flash: 12, answer: 12, nq: 3 },
    5: { rows: [...S4R, 'endARR', 'monthlyBurn', 'runway'], cols: ['actual', 'budget', 'var', 'varPct'], flash: 10, answer: 12, nq: 3 },
    6: { rows: ['revenue', 'hosting', 'support', 'grossProfit', 'gmPct', 'sm', 'rd', 'ga', 'totalOpex', 'opIncome', 'opMarginPct',
      'endARR', 'ndr', 'monthlyBurn', 'endCash', 'runway'], cols: ['actual', 'budget', 'var', 'varPct', 'py'], flash: 10, answer: 12, nq: 3 },
  };
  const COST_OF = { hosting_outgrowth: 'hosting', paid_search_inflation: 'sm', hiring_pull_forward: 'rd' };
  const z = (x) => (x === 0 ? 0 : x);
  const dk = (v) => z(Math.abs(Math.round(v)) >= 1000 ? Math.round(v / 100) * 100 : Math.round(v));
  const p1 = (x) => z(Number(x.toFixed(1)));
  const call = (p) => (Math.abs(p) <= 0.5 ? 'on_plan' : Math.abs(p) < 1.5 ? 'AMBIGUOUS' : p > 0 ? 'beat' : 'missed');
  const memo = new Map();
  const gen = (s, a) => { const k = `${s}|${a}`; if (!memo.has(k)) memo.set(k, E.safeGenerate(s, a)); return memo.get(k); };
  const stageRuns = {};
  for (let st = 1; st <= 6; st++) {
    stageRuns[st] = [];
    for (const arch of ['B2B', 'B2C']) for (let s = 1; s <= SEEDS; s++) stageRuns[st].push(E.generateForStage(s, arch, st, gen));
  }

  test('Stages: table spec (rows, columns, flash/answer seconds, questions per flash)', () => {
    for (let st = 1; st <= 6; st++) {
      const S = E.m1Stage(st), X = SPEC[st];
      assert(S.rows.join() === X.rows.join(), `stage ${st} rows ${S.rows.join()}`);
      assert(S.cols.join() === X.cols.join(), `stage ${st} cols`);
      assert(S.flashMs === X.flash * 1000 && S.answerMs === X.answer * 1000 && S.nq === X.nq, `stage ${st} timing/nq`);
    }
    assert(E.M1_FLASHES === 5, 'session = 5 flashes');
    assert(E.m1StageAdds(2).join() === 'the Var $ column,the Var % column', `adds 2: ${E.m1StageAdds(2)}`);
    assert(E.m1StageAdds(6).join() === 'NDR (TTM),Ending Cash,the PY column', `adds 6: ${E.m1StageAdds(6)}`);
  });

  for (let st = 1; st <= 6; st++) {
    test(`Stage ${st}: ${SEEDS} seeds x 2 archetypes — anomaly fits, displayed numbers tie out, answers recomputed`, () => {
      let rerolls = 0;
      const ans = {};
      for (const run of stageRuns[st]) {
        const { ds, questions: qs } = run;
        const m = `stage ${st} seed ${ds.seed} ${ds.archetype}`;
        rerolls += run.rerolls;
        assert(E.validate(ds).length === 0, `${m} validate`);
        const A = ds.quarters[7], B = ds.budget, PY = ds.quarters[3];
        const vis = new Set(SPEC[st].rows);
        const showVar = st >= 2;
        // ---- displayed numbers tie to the full dataset
        const view = E.m1StageView(ds, st);
        assert(view.map((v) => v.key).join() === SPEC[st].rows.join(), `${m} view rows`);
        for (const v of view) {
          const a = A[v.key], b = B[v.key];
          assert(v.actual === a && v.budget === b && v.py === PY[v.key], `${m} ${v.key} values`);
          if (v.kind === 'usd') {
            assert(v.var === a - b && v.dA === dk(a) && v.dB === dk(b), `${m} ${v.key} usd`);
            if (showVar) {
              assert(v.dVar === dk(a - b) && v.dVarPct === (b !== 0 ? p1((a - b) / Math.abs(b) * 100) : null), `${m} ${v.key} var`);
              assert(E.fmtUSD(v.var) === E.fmtUSD(v.dVar), `${m} ${v.key} displayed var string`);
              assert(E.fmtSignedPct(v.varPct) === (v.dVarPct == null ? '' : v.dVarPct === 0 ? '0.0%' : `${v.dVarPct > 0 ? '+' : '−'}${Math.abs(v.dVarPct).toFixed(1)}%`), `${m} ${v.key} var% string`);
            } else assert(v.dVar === dk(a) - dk(b), `${m} ${v.key} stage-1 gap`);
          } else if (v.kind === 'pct') {
            assert(v.dA === p1(a * 100) && v.dBps === z(Math.round((a - b) * 10000)), `${m} ${v.key} pct`);
          } else if (a != null && b != null) assert(v.dVar === p1(a - b), `${m} runway var`);
          // coloring: stages 1-5 material-only
          if (st <= 5 && showVar) {
            const mat = v.kind === 'usd' ? Math.abs(v.dVarPct) >= 3 : v.kind === 'pct' ? Math.abs(v.dBps) >= 50
              : (v.dVar != null && v.dB ? Math.abs(v.dVar / v.dB) >= 0.03 : false);
            assert(v.tone === (mat ? Math.sign(v.var) * v.dir : 0), `${m} ${v.key} tone`);
          }
          if (st === 6) assert(v.tone === ds.bva.find((r) => r.key === v.key).fav, `${m} stage-6 tone`);
        }
        // ---- anomaly mix
        if (st <= 3) assert(ds.anomalies.length === 1, `${m} two anomalies`);
        if (st === 4) assert(ds.anomalies.every((x) => COST_OF[x.id]), `${m} anomaly ${ds.anomalies.map((x) => x.id)}`);
        assert(qs.length === SPEC[st].nq, `${m} nq`);
        for (const q of qs) {
          if (q.kind === 'mc') {
            assert(new Set(q.options.map((o) => o.key)).size === q.options.length && q.options.some((o) => o.key === q.answer), `${m} ${q.id} options`);
            ans[`${q.qtype}:${q.answer}`] = (ans[`${q.qtype}:${q.answer}`] || 0) + 1;
          } else assert(Number.isFinite(q.answer) && E.scoreNumeric(q.answer, q.expectedUnit, q.answer, q.expectedUnit).score === 1, `${m} ${q.id} numeric answer`);
        }
        // ---- answers by independent recomputation
        const row = (k) => { const a = A[k], b = B[k]; return { k, d: dk(a - b), p: p1((a - b) / Math.abs(b) * 100) }; };
        if (st === 1) {
          const r1 = TOP.map((k) => { const d = dk(A[k]) - dk(B[k]); return { k, d, p: d / Math.abs(dk(B[k])) * 100 }; });
          assert(r1.every((x) => call(x.p) !== 'AMBIGUOUS'), `${m} ambiguous 1% call slipped through`);
          const miss = r1.filter((x) => call(x.p) === 'missed').sort((x, y) => x.d - y.d);
          if (miss.length > 1) assert(Math.abs(miss[0].d) >= 1.25 * Math.abs(miss[1].d), `${m} unclear winner`);
          assert(qs[0].answer === (miss.length ? miss[0].k : 'none'), `${m} a: ${qs[0].answer}`);
          assert(qs[0].options.map((o) => o.key).join() === 'revenue,grossProfit,opIncome,none', `${m} a options`);
          assert(qs[1].answer === call(r1[2].p), `${m} b: ${qs[1].answer}`);
        }
        if (st === 2) {
          const r2 = TOP.map(row);
          const neg = r2.filter((x) => x.d < 0).sort((x, y) => x.d - y.d);
          assert(neg.length >= 1 && call(neg[0].p) === 'missed', `${m} no clear miss`);
          if (neg.length > 1) assert(Math.abs(neg[0].d) >= 1.25 * Math.abs(neg[1].d), `${m} unclear winner`);
          assert(qs[0].answer === neg[0].k && qs[0].options.length === 3, `${m} a`);
          near(qs[1].answer, neg[0].p, 1e-12, `${m} b var%`);
          assert(qs[1].expectedUnit === '%', `${m} b unit`);
        }
        if (st === 3) {
          const bps = z(Math.round((A.grossProfit / A.revenue - B.grossProfit / B.revenue) * 10000));
          assert(qs[0].answer === bps && qs[0].expectedUnit === 'bps' && Math.abs(bps) >= 10, `${m} a bps`);
          const oi = row('opIncome');
          let exp = 'neither';
          assert(call(oi.p) !== 'AMBIGUOUS', `${m} ambiguous op income`);
          if (call(oi.p) === 'missed') {
            const gp = Math.max(0, -row('grossProfit').d), ox = Math.max(0, row('totalOpex').d);
            const sh = Math.min(gp, ox) / (gp + ox);
            assert(sh <= 0.15 || sh >= 0.35, `${m} ambiguous driver share ${sh}`);
            exp = sh >= 0.35 ? 'both' : gp > ox ? 'gp' : 'opex';
          }
          assert(qs[1].answer === exp, `${m} b driver ${qs[1].answer} vs ${exp}`);
          assert(qs[1].options.map((o) => o.key).join() === 'gp,opex,both,neither', `${m} b options`);
        }
        if (st === 4) {
          const c = COST.map(row).sort((x, y) => y.d - x.d);
          const prim = ds.anomalies[0];
          assert(c[0].k === COST_OF[prim.id] && c[0].d > 0 && c[0].d >= 1.25 * Math.max(0, c[1].d), `${m} biggest cost overrun`);
          assert(qs[0].answer === c[0].k && qs[0].options.length === 4 && qs[0].options.every((o) => COST.includes(o.key)), `${m} a`);
          const hit = new Set(ds.anomalies.flatMap((x) => x.lines));
          assert(qs[0].options.filter((o) => hit.has(o.key)).length === 1, `${m} a distractor is an anomaly line`);
          const exp = qs[1].qtype === 'gm_bps' ? z(Math.round((A.grossProfit / A.revenue - B.grossProfit / B.revenue) * 10000)) : c[0].d;
          assert(qs[1].qtype === 'cost_var' || prim.id === 'hosting_outgrowth', `${m} b gm_bps only for hosting`);
          assert(qs[1].answer === exp && qs[1].expectedUnit === (qs[1].qtype === 'gm_bps' ? 'bps' : '$k'), `${m} b`);
          assert(qs[2].answer === prim.id && qs[2].options.length === 4, `${m} c`);
          assert(qs[2].options.filter((o) => ds.anomalies.some((x) => x.id === o.key)).length === 1, `${m} c two injected`);
        }
        if (st >= 5) {
          const prim = ds.anomalies[0];
          const P = E.ANOMALIES[prim.id];
          const line = vis.has(P.primary) ? P.primary : P.lines.find((l) => vis.has(l));
          assert(qs[0].answer === line && qs[0].options.length === 4 && qs[0].options.every((o) => vis.has(o.key)), `${m} a ${qs[0].answer}`);
          if (st === 5 && prim.id === 'churn_spike') assert(line === 'endARR', `${m} churn stand-in`);
          const ind = {
            gm_bps: Math.round((A.grossProfit / A.revenue - B.grossProfit / B.revenue) * 10000),
            opinc_var: dk(A.opIncome - B.opIncome),
            burn_annual: dk(Math.max(0, -A.fcf) / 3) * 12 / 1000,
            runway: A.fcf < 0 ? Math.round(A.endCash / (-A.fcf / 3) * 10) / 10 : null,
            end_arr: dk(A.endARR) / 1000,
          }[qs[1].qtype];
          near(qs[1].answer, ind, 1e-9, `${m} b ${qs[1].qtype}`);
          assert(qs[2].answer === prim.id, `${m} c`);
          if (st === 6) assert(JSON.stringify(qs) === JSON.stringify(E.buildM1Questions(ds, ds.seed)), `${m} stage 6 = full builder`);
        }
      }
      const n = stageRuns[st].length;
      const top = Object.entries(ans).sort((x, y) => y[1] - x[1]).slice(0, 4).map(([k, v]) => `${k}:${v}`).join(' ');
      return `${n} flashes, avg re-rolls ${(rerolls / n).toFixed(2)}; top MC answers ${top}`;
    });
  }
  test('Stages 1-3 never have two anomalies; stage 4 only hosting / paid search / hiring', () => {
    for (let st = 1; st <= 3; st++) for (const r of stageRuns[st]) assert(r.ds.anomalies.length === 1, `stage ${st} seed ${r.ds.seed}`);
    for (const r of stageRuns[4]) assert(r.ds.anomalies.every((a) => COST_OF[a.id]), `stage 4 seed ${r.ds.seed}`);
    const pairs4 = stageRuns[4].filter((r) => r.ds.anomalies.length === 2).length;
    return `stage-4 datasets with two anomalies: ${pairs4}/${stageRuns[4].length}`;
  });
  test('Stages: re-roll is deterministic (same seed + stage -> same dataset and questions)', () => {
    for (let st = 1; st <= 6; st++) for (const arch of ['B2B', 'B2C']) for (const s of [1, 77, 4242, 4294967290]) {
      const a = E.generateForStage(s, arch, st), b = E.generateForStage(s, arch, st);
      assert(JSON.stringify(a) === JSON.stringify(b), `stage ${st} ${arch} seed ${s}`);
      assert(a.ds.seed === ((s + a.rerolls) >>> 0), `stage ${st} ${arch} seed ${s}: re-rolls walk seed+1`);
    }
  });
  test('Stages: guided-scan markers follow the scan order and only use visible rows', () => {
    for (let st = 1; st <= 6; st++) for (const r of stageRuns[st].slice(0, 100)) {
      const view = E.m1StageView(r.ds, st);
      const mk = E.m1GuideMarkers(view, st);
      const keys = new Set(view.map((v) => v.key));
      assert(mk.every((x) => keys.has(x.key)), `stage ${st} marker on hidden row`);
      assert(mk.map((x) => x.n).join() === [1, 2, 3, 4].slice(0, mk.length).join(), `stage ${st} order`);
      assert(mk[0].key === 'revenue' && mk[2].key === 'opIncome', `stage ${st} markers 1/3`);
      assert(mk[1].key === (st >= 3 ? 'gmPct' : 'grossProfit'), `stage ${st} marker 2`);
      if (st === 1) assert(mk.length === 3, 'stage 1 has no variance columns, so no red-cell marker');
      if (mk[3]) assert(view.find((v) => v.key === mk[3].key).tone < 0, `stage ${st} marker 4 not red`);
    }
  });
  test('M1 gates: synthetic logs (stage window, accuracy only, old rows ignored, bounds 1..6)', () => {
    const rows = (n, score, stage, ts0 = 1000, lat = 60000) => Array.from({ length: n }, (_, i) => ({ module: 'm1', stage, level: null, ts: ts0 + i, score, latencyMs: lat }));
    const old = Array.from({ length: 30 }, (_, i) => ({ module: 'm1', level: 2, ts: 500 + i, score: 1, latencyMs: 1000 })); // v1.1.1 rows, no stage
    const g = (qs, stage, since = 0) => E.gateFor('m1', E.gateWindow(qs, 'm1', stage, since), 12000).status;
    assert(g([...old, ...rows(19, 1, 2)], 2) === 'Calibrating', 'old rows must not fill the window');
    assert(g([...old, ...rows(20, 0.5, 2)], 2) === 'Drill', 'drill');
    assert(g(rows(20, 0.9, 2, 1000, 99999), 2) === 'Advance', 'advance ignores latency');
    assert(g(rows(20, 0.8, 2), 2) === 'Hold', 'hold');
    assert(g([...rows(20, 0.2, 3), ...rows(20, 1, 2, 5000)], 2) === 'Advance', 'other stage ignored');
    assert(g(rows(20, 1, 2, 1000), 2, 2000) === 'Calibrating', 'levelSince resets the window');
    assert(g([...rows(10, 0, 2), ...rows(20, 1, 2, 2000)], 2) === 'Advance', 'only the last 20 count');
    assert(E.nextStage(1, 'Drill') === 1 && E.nextStage(6, 'Advance') === 6, 'bounds');
    assert(E.nextStage(5, 'Advance') === 6 && E.nextStage(3, 'Drill') === 2 && E.nextStage(4, 'Hold') === 4 && E.nextStage(4, 'Calibrating') === 4, 'moves');
    assert(E.gateFor('m2', rows(20, 0.9, null, 0, 99999).map((q) => ({ ...q, module: 'm2' })), 12000).status === 'Hold', 'M2 keeps the latency rule');
  });
  test('Migration: a v1.1.1 state loads with M1 at Stage 1, M2 level unchanged', () => {
    const v111 = { levels: { m1: 4, m2: 3 }, streak: 6, lastPracticeDate: '2026-11-30', minutesByDate: { '2026-11-30': 12.5 }, levelSince: { m1: 111, m2: 222 } };
    const { state, migrated } = E.migrateState(JSON.parse(JSON.stringify(v111)), 999);
    assert(migrated && state.levels.m1 === 1 && state.levels.m2 === 3, `levels ${JSON.stringify(state.levels)}`);
    assert(state.levelSince.m1 === 999 && state.levelSince.m2 === 222, 'levelSince');
    assert(state.streak === 6 && state.lastPracticeDate === '2026-11-30' && state.minutesByDate['2026-11-30'] === 12.5, 'streak/minutes kept');
    assert(state.schema === 2 && Array.isArray(state.m1SeenStages) && state.m1SeenStages.length === 0, 'schema/seen');
    const again = E.migrateState({ ...state, levels: { m1: 5, m2: 3 }, m1SeenStages: [1, 2] }, 5000);
    assert(!again.migrated && again.state.levels.m1 === 5 && again.state.levelSince.m1 === 999 && again.state.m1SeenStages.join() === '1,2', 'second load is a no-op');
    const fresh = E.migrateState(null, 7);
    assert(fresh.state.levels.m1 === 1 && fresh.state.levels.m2 === 1, 'fresh install');
  });

  // ---------------------------------------------------------------- M2 builders
  test('M2 builders: answers match independent recomputation from the dataset', () => {
    let n = 0;
    for (const t of Object.keys(E.M2_TEMPLATES)) for (const compound of [false, true]) for (let s = 1; s <= 150; s++) {
      const arch = s % 2 ? 'B2B' : 'B2C';
      const q = E.buildM2Question(s, arch, t, compound);
      const ds = E.generateCompany(q.seed, arch);
      const A = ds.quarters[7], B = ds.budget, a = q.anchors;
      const r50 = (k) => Math.round(k / 50) * 50;
      const rArr = (k) => Math.max(0.5, Math.round(k / 500) / 2);
      const rFlow = (k) => Math.max(0.1, Math.round(k / 100) / 10);
      let exp;
      if (t === 'T1' || t === 'T2') {
        const b0 = r50(Math.max(0, -A.fcf) / 3);
        if (b0 >= 100) assert(a.burn === b0, `${t} burn anchor ${a.burn} vs ${b0}`);
        assert(a.burn % 50 === 0 && a.burn >= 100, 'burn anchor not mental-friendly');
      }
      if (t === 'T1') exp = (a.burn + a.h - a.c) * 12 / 1000;
      if (t === 'T2') { assert(a.cash === Math.max(3, Math.round(A.endCash / 1000)), 'cash anchor'); exp = (a.cash + a.one) / ((a.burn + a.d) / 1000); }
      if (t === 'T3') {
        assert(a.rev === rArr(A.revenue) && a.p === Math.max(1, Math.round(A.hosting / A.revenue * 100)), 'T3 anchors');
        const before = a.p / 100, after = (a.rev * a.p / 100) * (1 + a.x / 100) / (a.rev * (1 + a.g / 100));
        exp = (before - after) * 10000;
      }
      if (t === 'T4') {
        assert(a.sm === rFlow(A.sm) && a.na === rFlow(A.newARR) && a.gm === Math.round(A.grossProfit / A.revenue * 100), 'T4 anchors');
        exp = a.sm / (a.na * (compound ? 0.9 : 1) * a.gm / 100) * 12;
      }
      if (t === 'T5') {
        assert(a.py === rArr(ds.quarters[3].endARR) && a.plan === rArr(B.endARR) && a.fcf === Math.round(B.fcf / B.revenue * 100), 'T5 anchors');
        exp = ((a.plan - a.miss) / a.py - 1) * 100 + a.fcf - a.slip;
      }
      if (t === 'T6') {
        let e = 0, c = 0; for (let i = 4; i < 8; i++) { e += ds.quarters[i].expARR; c += ds.quarters[i].churnARR; }
        assert(a.beg === rArr(ds.quarters[4].begARR) && a.exp === rFlow(e) && a.churn === rFlow(c), 'T6 anchors');
        exp = (a.beg + a.exp - a.churn * (compound ? 1.2 : 1)) / a.beg * 100;
      }
      near(q.answer, exp, 1e-9, `${t}${compound ? 'c' : ''} seed ${s}`);
      assert(q.steps.length >= 2 && q.steps.length <= 4, `${t} steps ${q.steps.length}`);
      assert(q.unit === E.M2_TEMPLATES[t].unit && q.prompt.length > 20, 'unit/prompt');
      assert(E.scoreNumeric(q.answer, q.unit, q.answer, q.unit).score === 1, 'self-score');
      n++;
    }
    return `${n} questions checked`;
  });
  test('M2 pools by level', () => {
    assert(E.m2Pool(1).join() === 'T1,T2' && E.m2Pool(2).join() === 'T1,T2', 'L1-2');
    assert(E.m2Pool(3).join() === 'T1,T2,T3,T4,T6', 'L3');
    assert(E.m2Pool(4).length === 6 && E.m2Pool(5).includes('T5'), 'L4-5');
  });
  test('M2 example shortcut (T1, seed 3)', () => {
    const q = E.buildM2Question(3, 'B2B', 'T1', false);
    return `${q.prompt} → ${E.fmtAnswer(q.answer, q.unit)} | ${q.steps.join(' / ')}`;
  });

  // ---------------------------------------------------------------- Baseline Test (v1.3)
  // Independent restatement of the bucket spec.
  const BK = [[0, 0.005], [0.02, 0.03], [0.05, 0.06], [0.09, 0.11], [0.15, 0.18]];
  const inBucket = (g, i) => (i === 0 ? g < 0.005 : g >= BK[i][0] && g <= BK[i][1]);
  const gap = (l) => (l.actual - l.budget) / Math.abs(l.budget);
  const shownK = (v) => (Math.abs(v) >= 1000 ? Math.round(v / 10) * 10 : Math.round(v));
  const COSTL = new Set(['Total Opex (cost)', 'S&M (cost)']);
  const runs = Array.from({ length: 40 }, (_, i) => E.buildBaseline(1000 + i));
  const blItems = runs.flat();

  test('Baseline: every bucket gap lands inside its bucket after display rounding (0a, 0b, 0c)', () => {
    let n = 0;
    for (let b = 0; b < 5; b++) for (const dir of ['miss', 'beat']) for (let s = 1; s <= 60; s++) {
      for (const it of [E.blItem0a(s * 97 + b, b, dir), E.blItem0b(s * 89 + b, b, dir)]) {
        const l = it.lines[0];
        assert(l.actual === shownK(l.actual) && l.budget === shownK(l.budget), `${it.type} seed ${it.seed} not at display precision`);
        assert(Math.abs(l.budget) >= 300, `${it.type} seed ${it.seed} budget too small`);
        const g = gap(l);
        assert(inBucket(Math.abs(g), b), `${it.type} seed ${it.seed} bucket ${b}: gap ${(g * 100).toFixed(2)}%`);
        if (b > 0) {
          const isMiss = COSTL.has(l.label) ? g > 0 : g < 0;
          assert(isMiss === (dir === 'miss'), `${it.type} seed ${it.seed} direction`);
          if (it.type === '0a') assert(it.answer === dir, '0a answer');
        } else if (it.type === '0a') assert(it.answer === 'on_plan', '0a on plan');
        if (it.type === '0b') assert(it.answer === String(b) && it.trueBucket === b, '0b answer');
        n++;
      }
    }
    for (const it of blItems.filter((x) => x.type === '0c')) it.lines.forEach((l, i) => assert(inBucket(Math.abs(gap(l)), it.specs[i].bucket), `0c seed ${it.seed}`));
    assert(E.fmtUSD2(1234) === '$1.23M' && E.fmtUSD2(-1236) === '($1.24M)' && E.fmtUSD2(412) === '$412k' && E.fmtUSD2(-80) === '($80k)', 'fmtUSD2');
    return `${n} single-line items + ${blItems.filter((x) => x.type === '0c').length} 0c items`;
  });
  test('Baseline: 0c pairs always differ by >= 1 bucket; answer recomputed', () => {
    for (const it of blItems.filter((x) => x.type === '0c')) {
      const b = it.lines.map((l) => [0, 1, 2, 3, 4].find((i) => inBucket(Math.abs(gap(l)), i)));
      assert(b[0] !== b[1], `0c seed ${it.seed} same bucket ${b}`);
      assert(it.lines.every((l) => ['Revenue', 'Gross Profit', 'Operating Income'].includes(l.label)) && it.lines[0].label !== it.lines[1].label, '0c lines');
      const miss = it.lines.map((l, i) => ({ i, b: b[i], m: b[i] > 0 && gap(l) < 0 })).filter((x) => x.m).sort((x, y) => y.b - x.b);
      assert(it.answer === (miss.length ? ['A', 'B'][miss[0].i] : 'neither'), `0c seed ${it.seed} answer`);
    }
  });
  const scan = [];
  for (let s = 1; scan.length < 1000; s++) scan.push(E.blItem1(s * 7 + 3, [null, 'revenue', 'cogs', 'opex', 'none'][s % 5]));
  test('Baseline: type-1 answers match an independent recomputation; no line in the 2-4% band', () => {
    const dist = {}, nat = {};
    for (const it of [...scan, ...blItems.filter((x) => x.type === '1')]) {
      const g = it.lines.map(gap);
      assert(it.lines.map((l) => l.label).join() === 'Revenue,Gross Profit,Operating Income', 'rows');
      assert(g.every((x) => Math.abs(x) < 0.02 || Math.abs(x) > 0.04), `type 1 seed ${it.seed}: a line in the 2-4% band`);
      const exp = g[0] <= -0.03 ? 'revenue' : g[1] <= -0.03 ? 'cogs' : g[2] <= -0.03 ? 'opex' : 'none';
      assert(it.answer === exp, `type 1 seed ${it.seed}: ${it.answer} vs ${exp}`);
      // ties to the generator (with the revenue overlay when used)
      const ds = E.safeGenerate(it.companySeed, it.archetype), A = ds.quarters[7], B = ds.budget;
      assert(ds.anomalies.length === 1 && ds.anomalies[0].id === it.anomaly, 'one anomaly');
      let act = [A.revenue, A.grossProfit, A.opIncome];
      if (it.overlay != null) {
        const rev = Math.round(B.revenue * (1 - it.overlay)), dGP = Math.round((A.revenue - rev) * A.grossProfit / A.revenue);
        act = [rev, A.grossProfit - dGP, A.opIncome - dGP];
        assert(it.overlay >= 0.05 && it.overlay <= 0.11, 'overlay range');
      }
      it.lines.forEach((l, i) => assert(l.actual === shownK(act[i]) && l.budget === shownK(B[['revenue', 'grossProfit', 'opIncome'][i]]), `type 1 seed ${it.seed} line ${i}`));
    }
    for (const it of scan) dist[it.answer] = (dist[it.answer] || 0) + 1;
    for (let s = 1; s <= 1000; s++) { const a = E.blItem1(s * 13 + 1, null).answer; nat[a] = (nat[a] || 0) + 1; }
    for (const run of runs) {
      const blocks = [run.slice(15, 20), run.slice(35, 40)];
      for (const blk of blocks) for (const o of ['revenue', 'cogs', 'opex', 'none']) assert(blk.some((x) => x.answer === o), `block missing ${o}`);
    }
    const f = (d) => ['revenue', 'cogs', 'opex', 'none'].map((k) => `${k} ${d[k] || 0}`).join(', ');
    return `battery mix (1,000): ${f(dist)} | natural (1,000, no target): ${f(nat)}`;
  });
  test('Baseline: a simulated 40-item run gives 40 rows with the right block/type counts', () => {
    const items = E.buildBaseline(777);
    assert(JSON.stringify(items) === JSON.stringify(E.buildBaseline(777)), 'battery not deterministic');
    const rows = items.map((it, k) => E.baselineRow('run1', 1000 + k, it, {
      given: k % 3 === 0 ? it.answer : it.options[(it.options.findIndex((o) => o.key === it.answer) + 1) % it.options.length].key,
      latencyMs: 1000 + k, viewMs: it.type === '1' ? 2000 : null, timedOut: k === 39 }));
    assert(rows.length === 40, `rows ${rows.length}`);
    rows.forEach((r, k) => {
      assert(r.itemIndex === k + 1 && r.block === (k < 20 ? 'U' : 'T') && r.itemType === E.BL_TYPES[Math.floor((k % 20) / 5)], `row ${k} order`);
      assert(Object.keys(r).join() === E.BL_COLS.join(), 'column order');
      assert(r.correct === (r.given === r.trueAnswer ? 1 : 0) && (r.viewMs == null) === (r.itemType !== '1'), `row ${k} fields`);
      if (r.itemType === '0b' && r.given != null) assert(r.signedBucketError === Number(r.given) - r.trueBucket, 'bucket error');
      else assert(r.signedBucketError === null, 'bucket error only on 0b');
    });
    assert(rows[39].timedOut === 1 && rows[39].given === null && rows[39].correct === 0, 'timeout row');
    const S = E.baselineSummary(rows);
    for (const t of E.BL_TYPES) for (const b of ['U', 'T']) assert(S.cells[`${t}|${b}`].n === 5, `${t}|${b} count`);
    assert(S.medianViewMsU === 2000, 'median view');
  });
  test('Baseline: rows never change M1/M2 gate state, stage or level; practice credit only touches minutes/streak', () => {
    const q = (module, n, extra) => Array.from({ length: n }, (_, i) => ({ module, ts: 100 + i, score: 1, latencyMs: 1000, ...extra }));
    const qs = [...q('m1', 20, { stage: 2, level: null }), ...q('m2', 20, { level: 3, stage: null })];
    const bl = E.buildBaseline(5).map((it, k) => E.baselineRow('r', 200 + k, it, { given: it.answer, latencyMs: 500, viewMs: 1, timedOut: false }));
    for (const [m, l] of [['m1', 2], ['m2', 3]]) {
      const a = E.gateFor(m, E.gateWindow(qs, m, l, 0), 12000), b = E.gateFor(m, E.gateWindow([...qs, ...bl], m, l, 0), 12000);
      assert(JSON.stringify(a) === JSON.stringify(b), `${m} gate changed by baseline rows`);
    }
    const st = E.migrateState({ levels: { m1: 3, m2: 4 }, levelSince: { m1: 9, m2: 8 }, m1SeenStages: [1, 2, 3], schema: 2, streak: 4, lastPracticeDate: '2026-11-30', minutesByDate: {} }, 1).state;
    const after = E.recordPractice(st, 7, '2026-12-01', '2026-11-30');
    assert(JSON.stringify(after.levels) === JSON.stringify(st.levels) && JSON.stringify(after.levelSince) === JSON.stringify(st.levelSince)
      && after.m1SeenStages.join() === '1,2,3' && after.schema === 2, 'levels/stage/window untouched');
    assert(after.streak === 5 && after.minutesByDate['2026-12-01'] === 7 && after.lastPracticeDate === '2026-12-01', 'minutes/streak credited');
    assert(E.recordPractice(after, 3, '2026-12-01', '2026-11-30').streak === 5, 'same day does not double-count streak');
    assert(st.minutesByDate['2026-12-01'] === undefined, 'recordPractice is pure');
  });

  const passed = results.filter((r) => r.pass).length;
  return { results, passed, failed: results.length - passed, total: results.length };
}
