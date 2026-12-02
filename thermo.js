/* thermo.js — termodinâmica de sondagem (parcela SB/ML/MU, CAPE/CIN, índices, cisalhamento, Bunkers, SRH, SCP, SHIP).
   Fórmulas: Bolton (1980) para es, LCL e θe; adiabática úmida pseudo-adiabática integrada por RK4;
   CAPE/CIN com temperatura virtual; índices conforme definições do SPC/NOAA. Hemisfério Sul: o movimento
   de tempestade "favorecido" de Bunkers é o left-mover e SRH negativa indica rotação favorável. */
(function (G) {
  'use strict';
  const Rd = 287.04, Rv = 461.5, cp = 1005.7, Lv = 2.501e6, EPS = Rd / Rv, g0 = 9.80665, K0 = 273.15, KAP = Rd / cp;
  const es = T => 6.112 * Math.exp(17.67 * T / (T + 243.5));
  const ws = (T, p) => { const e = es(T); return EPS * e / Math.max(p - e, 1e-3); };
  const tdFromE = e => { const l = Math.log(Math.max(e, 1e-6) / 6.112); return 243.5 * l / (17.67 - l); };
  const tdFromRH = (T, rh) => tdFromE(es(T) * Math.min(Math.max(rh, 0.5), 100) / 100);
  const tdFromW = (w, p) => tdFromE(w * p / (EPS + w));
  const theta = (T, p) => (T + K0) * Math.pow(1000 / p, KAP);
  const tvC = (T, w) => (T + K0) * (1 + w / EPS) / (1 + w) - K0;
  function lcl(T, Td, p) {
    const Tk = T + K0, Tdk = Math.min(Td, T) + K0;
    const Tl = 1 / (1 / (Tdk - 56) + Math.log(Tk / Tdk) / 800) + 56;
    return { T: Tl - K0, p: p * Math.pow(Tl / Tk, 1 / KAP) };
  }
  function thetaE(T, Td, p) {
    const r = ws(Td, p) * 1000, L = lcl(T, Td, p), Tk = T + K0;
    return Tk * Math.pow(1000 / p, 0.2854 * (1 - 0.00028 * r)) * Math.exp((3.376 / (L.T + K0) - 0.00254) * r * (1 + 0.00081 * r));
  }
  const dTdp = (T, p) => { const Tk = T + K0, w = ws(T, p); return ((Rd * Tk + Lv * w) / p) / (cp + (Lv * Lv * w * EPS) / (Rd * Tk * Tk)); };
  function moist(T, p0, p1) {
    const n = Math.max(1, Math.ceil(Math.abs(p1 - p0) / 2)), h = (p1 - p0) / n; let p = p0;
    for (let i = 0; i < n; i++) {
      const k1 = dTdp(T, p), k2 = dTdp(T + h * k1 / 2, p + h / 2), k3 = dTdp(T + h * k2 / 2, p + h / 2), k4 = dTdp(T + h * k3, p + h);
      T += h * (k1 + 2 * k2 + 2 * k3 + k4) / 6; p += h;
    }
    return T;
  }
  const wetBulb = (T, Td, p) => { const L = lcl(T, Td, p); return moist(L.T, L.p, p); };
  const uv = (spd, dir) => [-spd * Math.sin(dir * Math.PI / 180), -spd * Math.cos(dir * Math.PI / 180)];

  /* sfc: {p, T, Td, z, u, v}; levels: [{p, T, Td, z, u, v}] (qualquer ordem). Retorna grade fina de 5 hPa. */
  function buildProfile(sfc, levels) {
    const L = levels.filter(l => l && [l.p, l.T, l.Td, l.z].every(Number.isFinite) && l.p < sfc.p - 0.5 && l.z > sfc.z)
      .sort((a, b) => b.p - a.p);
    const raw = [sfc, ...L];
    if (raw.length < 4) throw new Error('perfil insuficiente');
    const P = [], T = [], Td = [], Z = [], U = [], V = [];
    const top = Math.max(100, raw[raw.length - 1].p);
    const ps = [sfc.p]; for (let p = Math.floor(sfc.p / 5) * 5; p >= top; p -= 5) if (p < sfc.p - 0.1) ps.push(p);
    let j = 0;
    for (const p of ps) {
      while (j < raw.length - 2 && raw[j + 1].p > p) j++;
      const a = raw[j], b = raw[j + 1];
      const f = (Math.log(a.p) - Math.log(p)) / (Math.log(a.p) - Math.log(b.p));
      const li = (x, y) => x + (y - x) * f;
      P.push(p); T.push(li(a.T, b.T)); Td.push(Math.min(li(a.Td, b.Td), li(a.T, b.T))); Z.push(li(a.z, b.z));
      U.push(li(a.u ?? 0, b.u ?? 0)); V.push(li(a.v ?? 0, b.v ?? 0));
    }
    const W = Td.map((td, i) => ws(td, P[i]));
    const TV = T.map((t, i) => tvC(t, W[i]));
    const H = Z.map(z => z - sfc.z);
    return { P, T, Td, Z, H, U, V, W, TV, raw };
  }

  function interpP(pr, arr, p) {
    const P = pr.P; if (p > P[0] || p < P[P.length - 1]) return NaN;
    for (let i = 0; i < P.length - 1; i++) if (P[i] >= p && P[i + 1] <= p) {
      const f = (Math.log(P[i]) - Math.log(p)) / (Math.log(P[i]) - Math.log(P[i + 1])); return arr[i] + (arr[i + 1] - arr[i]) * f;
    }
    return NaN;
  }
  function interpH(pr, arr, h) {
    const H = pr.H; if (h <= H[0]) return arr[0]; if (h > H[H.length - 1]) return NaN;
    for (let i = 0; i < H.length - 1; i++) if (H[i] <= h && H[i + 1] >= h) { const f = (h - H[i]) / (H[i + 1] - H[i] || 1); return arr[i] + (arr[i + 1] - arr[i]) * f; }
    return NaN;
  }
  const heightAtP = (pr, p) => interpP(pr, pr.H, p);

  /* Eleva parcela (T0, Td0, p0) e calcula CAPE/CIN/LCL/LFC/EL com Tv. */
  function parcel(pr, T0, Td0, p0) {
    const L = lcl(T0, Td0, p0), th = theta(T0, p0), w0 = ws(Td0, p0);
    const idx = []; for (let i = 0; i < pr.P.length; i++) if (pr.P[i] <= p0 + 1e-6) idx.push(i);
    const Pp = [], Tp = [], TVp = [], B = [];
    let mT = L.T, mP = L.p;
    for (const i of idx) {
      const p = pr.P[i]; let t, tv;
      if (p >= L.p) { t = th * Math.pow(p / 1000, KAP) - K0; tv = tvC(t, w0); }
      else { mT = moist(mT, mP, p); mP = p; t = mT; tv = tvC(t, ws(t, p)); }
      Pp.push(p); Tp.push(t); TVp.push(tv); B.push(tv - pr.TV[i]);
    }
    // cruzamentos de flutuabilidade
    const n = B.length; let lfc = null, el = null;
    const crossP = (k) => { const f = B[k] / (B[k] - B[k + 1]); return Math.exp(Math.log(Pp[k]) + (Math.log(Pp[k + 1]) - Math.log(Pp[k])) * f); };
    for (let k = 0; k < n - 1; k++) {
      if (Pp[k + 1] > L.p) continue;
      if (lfc == null) {
        if (Pp[k] <= L.p && B[k] > 0) { lfc = Pp[k]; }
        else if (B[k] <= 0 && B[k + 1] > 0) lfc = crossP(k);
      }
      if (lfc != null && B[k] > 0 && B[k + 1] <= 0) el = crossP(k);
    }
    if (lfc != null && el == null && B[n - 1] > 0) el = Pp[n - 1];
    let cape = 0, cin = 0;
    for (let k = 0; k < n - 1; k++) {
      const a = B[k], b = B[k + 1], pa = Pp[k], pb = Pp[k + 1], dl = Math.log(pa / pb);
      const seg = (b1, b2, frac) => Rd * (b1 + b2) / 2 * dl * frac;
      let pos = 0, neg = 0;
      if (a >= 0 && b >= 0) pos = seg(a, b, 1);
      else if (a <= 0 && b <= 0) neg = seg(a, b, 1);
      else { const f = a / (a - b); if (a > 0) { pos = seg(a, 0, f); neg = seg(0, b, 1 - f); } else { neg = seg(a, 0, f); pos = seg(0, b, 1 - f); } }
      const mid = Math.exp((Math.log(pa) + Math.log(pb)) / 2);
      if (lfc != null && mid <= lfc && mid >= el) cape += pos;
      if (lfc != null && mid > lfc) cin += neg;
    }
    if (lfc == null) { cape = 0; cin = null; }
    const at500 = (() => { for (let k = 0; k < n - 1; k++) if (Pp[k] >= 500 && Pp[k + 1] <= 500) { const f = (Math.log(Pp[k]) - Math.log(500)) / (Math.log(Pp[k]) - Math.log(Pp[k + 1])); return Tp[k] + (Tp[k + 1] - Tp[k]) * f; } return NaN; })();
    return {
      p0, T0, Td0, lclP: L.p, lclT: L.T, lclH: heightAtP(pr, L.p), lfcP: lfc, lfcH: lfc ? heightAtP(pr, lfc) : null,
      elP: el, elH: el ? heightAtP(pr, el) : null, cape: Math.max(0, cape), cin: cin == null ? null : Math.min(0, cin),
      li: interpP(pr, pr.T, 500) - at500, P: Pp, T: Tp, TV: TVp, B
    };
  }

  function mixedLayer(pr, depth = 100) {
    const ptop = pr.P[0] - depth; let sth = 0, sw = 0, sp = 0;
    for (let i = 0; i < pr.P.length - 1 && pr.P[i] > ptop; i++) {
      const pb = Math.max(pr.P[i + 1], ptop), dp = pr.P[i] - pb;
      const f = pr.P[i + 1] < ptop ? (pr.P[i] - ptop) / (pr.P[i] - pr.P[i + 1]) : 1;
      const th2 = theta(pr.T[i] + (pr.T[i + 1] - pr.T[i]) * f, pb), w2 = pr.W[i] + (pr.W[i + 1] - pr.W[i]) * f;
      sth += (theta(pr.T[i], pr.P[i]) + th2) / 2 * dp; sw += (pr.W[i] + w2) / 2 * dp; sp += dp;
    }
    const thm = sth / sp, wm = sw / sp, p0 = pr.P[0];
    const T0 = thm * Math.pow(p0 / 1000, KAP) - K0;
    return { T0, Td0: Math.min(T0, tdFromW(wm, p0)), p0, w: wm };
  }
  function mostUnstable(pr, depth = 300) {
    let best = null;
    for (let i = 0; i < pr.P.length && pr.P[i] >= pr.P[0] - depth; i++) {
      const te = thetaE(pr.T[i], pr.Td[i], pr.P[i]); if (!best || te > best.te) best = { te, i };
    }
    const i = best.i; return { T0: pr.T[i], Td0: pr.Td[i], p0: pr.P[i], w: pr.W[i] };
  }

  function shearAndStorm(pr) {
    const U = h => interpH(pr, pr.U, h), V = h => interpH(pr, pr.V, h);
    const bulk = (h1, h2) => { const du = U(h2) - U(h1), dv = V(h2) - V(h1); return Math.hypot(du, dv); };
    const meanLayer = (h1, h2, step = 100) => { let su = 0, sv = 0, n = 0; for (let h = h1; h <= h2 + 1e-6; h += step) { su += U(h); sv += V(h); n++; } return [su / n, sv / n]; };
    let bunk = null;
    if (Number.isFinite(U(6000))) {
      const mean = meanLayer(0, 6000), lo = meanLayer(0, 500), hi = meanLayer(5500, 6000);
      const sx = hi[0] - lo[0], sy = hi[1] - lo[1], m = Math.hypot(sx, sy) || 1, D = 7.5;
      const rm = [mean[0] + D * sy / m, mean[1] - D * sx / m], lm = [mean[0] - D * sy / m, mean[1] + D * sx / m];
      bunk = { mean, rm, lm };
    }
    const srh = (h2, c) => {
      if (!c || !Number.isFinite(U(h2))) return NaN; let s = 0;
      for (let h = 0; h < h2; h += 50) { const u1 = U(h) - c[0], v1 = V(h) - c[1], u2 = U(h + 50) - c[0], v2 = V(h + 50) - c[1]; s += u2 * v1 - u1 * v2; }
      return s;
    };
    return {
      bwd01: bulk(0, 1000), bwd03: bulk(0, 3000), bwd06: bulk(0, 6000), bunk,
      srh01: srh(1000, bunk && bunk.lm), srh03: srh(3000, bunk && bunk.lm),
      srh01rm: srh(1000, bunk && bunk.rm), srh03rm: srh(3000, bunk && bunk.rm)
    };
  }

  function levelCross(pr, arr, val) { // primeira altura (AGL) onde arr cruza val subindo
    for (let i = 0; i < arr.length - 1; i++) if ((arr[i] - val) * (arr[i + 1] - val) <= 0 && arr[i] !== arr[i + 1]) {
      const f = (arr[i] - val) / (arr[i] - arr[i + 1]); return pr.H[i] + (pr.H[i + 1] - pr.H[i]) * f;
    }
    return arr[0] < val ? 0 : NaN;
  }

  function analyze(sfc, levels) {
    const pr = buildProfile(sfc, levels);
    const sb = parcel(pr, pr.T[0], pr.Td[0], pr.P[0]);
    const mlS = mixedLayer(pr), ml = parcel(pr, mlS.T0, mlS.Td0, mlS.p0);
    const muS = mostUnstable(pr), mu = parcel(pr, muS.T0, muS.Td0, muS.p0);
    const tP = p => interpP(pr, pr.T, p), tdP = p => interpP(pr, pr.Td, p), zP = p => interpP(pr, pr.Z, p);
    const T850 = tP(850), T700 = tP(700), T500 = tP(500), Td850 = tdP(850), Td700 = tdP(700);
    const K = T850 - T500 + Td850 - (T700 - Td700);
    const TT = T850 + Td850 - 2 * T500;
    const lr75 = (T700 - T500) / ((zP(500) - zP(700)) / 1000);
    const lr03 = (pr.T[0] - interpH(pr, pr.T, 3000)) / 3;
    let pw = 0; for (let i = 0; i < pr.P.length - 1 && pr.P[i + 1] >= 300; i++) { const q1 = pr.W[i] / (1 + pr.W[i]), q2 = pr.W[i + 1] / (1 + pr.W[i + 1]); pw += (q1 + q2) / 2 * (pr.P[i] - pr.P[i + 1]) * 100 / g0; }
    const TW = pr.T.map((t, i) => wetBulb(t, pr.Td[i], pr.P[i]));
    const fzl = levelCross(pr, pr.T, 0), wbz = levelCross(pr, TW, 0), h20 = levelCross(pr, pr.T, -20);
    const sh = shearAndStorm(pr);
    // SCP (HS: usa -SRH do left-mover), EHI, SHIP (SPC)
    const shTerm = sh.bwd06 < 10 ? 0 : Math.min(sh.bwd06, 20) / 20;
    const scp = (mu.cape / 1000) * (Math.max(0, -sh.srh03) / 50) * shTerm;
    const ehi = ml.cape * Math.max(0, -sh.srh03) / 160000;
    let ship = NaN;
    if (Number.isFinite(T500) && Number.isFinite(lr75)) {
      const mr = Math.min(Math.max(muS.w * 1000, 11), 13.6), shr = Math.min(Math.max(sh.bwd06, 7), 27), t5 = Math.min(T500, -5.5);
      ship = mu.cape * mr * lr75 * (-t5) * shr / 42000000;
      if (mu.cape < 1300) ship *= mu.cape / 1300; if (lr75 < 5.8) ship *= lr75 / 5.8; if (fzl < 2400) ship *= fzl / 2400;
    }
    return { pr, sb, ml, mu, K, TT, lr75, lr03, pw, fzl, wbz, h20, T500, ...sh, scp, ehi, ship };
  }

  /* Converte a resposta horária do Open-Meteo (um modelo, sem sufixo) para analyze(). */
  function fromOpenMeteo(h, i, levels, elev) {
    const sfc = { p: h.surface_pressure[i], T: h.temperature_2m[i], Td: h.dew_point_2m[i], z: elev };
    [sfc.u, sfc.v] = uv(h.wind_speed_10m[i] ?? 0, h.wind_direction_10m[i] ?? 0);
    const L = levels.map(p => {
      const T = h[`temperature_${p}hPa`]?.[i], rh = h[`relative_humidity_${p}hPa`]?.[i], z = h[`geopotential_height_${p}hPa`]?.[i];
      const s = h[`wind_speed_${p}hPa`]?.[i], d = h[`wind_direction_${p}hPa`]?.[i];
      if ([T, rh, z].some(x => x == null)) return null;
      const [u, v] = uv(s ?? 0, d ?? 0); return { p, T, Td: tdFromRH(T, rh), z, u, v };
    });
    return analyze(sfc, L);
  }

  const API = { es, ws, theta, thetaE, lcl, moist, wetBulb, tdFromRH, tvC, buildProfile, parcel, analyze, fromOpenMeteo, interpP, interpH, uv, K0, KAP };
  if (typeof module !== 'undefined' && module.exports) module.exports = API; else G.Thermo = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
