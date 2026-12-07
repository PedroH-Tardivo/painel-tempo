/* nowcast.js — leitura quantitativa do radar (RainViewer) e do satélite GOES-19 IR (NASA GIBS).
   Radar: pixels da paleta "Universal Blue" → dBZ; campo de movimento por casamento de blocos (com
   regularização), advecção semi-lagrangiana para trás, probabilidade por vizinhança que cresce com o
   prazo, rastreio de células ≥40 dBZ com tendência e ponto de maior aproximação, acumulado por Z=200R^1.6.
   Satélite: cores do mapa de cores oficial da GIBS → temperatura de topo (°C) e resfriamento de topos. */
(function (G) {
  'use strict';
  const UB = ["827b69","857d6a","88806c","8b826d","8e856f","928871","9e9375","aa9e79","b6a97e","c2b482","cec087","d2c48b","d6c88f","dacc93","ded097","88ddee","6cd1eb","51c5e8","36bae5","1baee2","00a3e0","009ad5","0091ca","0088bf","007fb4","0077aa","0070a3","00699c","006295","005b8e","005588","005180","004e78","004a70","004768","ffee00","ffe000","ffd200","ffc500","ffb700","ffaa00","ff9f00","ff9500","ff8b00","ff8100","ff4400","f23600","e62800","d91b00","cd0d00","c10000","a80000","8f0000","760000","5d0000","ffaaff","ff9fff","ff95ff","ff8bff","ff81ff","ff77ff","ff6cff","ff62ff","ff58ff","ff4eff","ffffff"];
  const UBc = UB.map(h => [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)));
  const Z = 6, NT = 2 ** Z, W = 768, RAD = Math.PI / 180;
  const COMP = ['N', 'NE', 'L', 'SE', 'S', 'SO', 'O', 'NO'];
  const compass = (east, north) => COMP[Math.round(((Math.atan2(east, north) / RAD) + 360) % 360 / 45) % 8];
  const rate = dbz => dbz < 15 ? 0 : (10 ** (Math.min(dbz, 55) / 10) / 200) ** (1 / 1.6);

  function geom(lat, lon) {
    const lr = lat * RAD, gx = (lon + 180) / 360 * NT * 256, gy = (1 - Math.log(Math.tan(lr) + 1 / Math.cos(lr)) / Math.PI) / 2 * NT * 256;
    const tx0 = Math.floor(gx / 256) - 1, ty0 = Math.floor(gy / 256) - 1;
    const kmpx = 40075 * Math.cos(lr) / (NT * 256);
    const toLL = (x, y) => { const X = tx0 * 256 + x, Y = ty0 * 256 + y; return [Math.atan(Math.sinh(Math.PI * (1 - 2 * Y / (NT * 256)))) / RAD, X / (NT * 256) * 360 - 180]; };
    const toXY = (la, lo) => { const r = la * RAD; return [(lo + 180) / 360 * NT * 256 - tx0 * 256, (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * NT * 256 - ty0 * 256]; };
    return { tx0, ty0, cx: gx - tx0 * 256, cy: gy - ty0 * 256, kmpx, toLL, toXY };
  }

  function loadImg(url) {
    return new Promise(res => { const im = new Image(); im.crossOrigin = 'anonymous'; im.onload = () => res(im); im.onerror = () => res(null); im.src = url; setTimeout(() => res(null), 20000); });
  }
  async function mosaic(urlFn, g) {
    const cv = document.createElement('canvas'); cv.width = cv.height = W;
    const ctx = cv.getContext('2d', { willReadFrequently: true }); let ok = 0;
    await Promise.all([0, 1, 2].flatMap(i => [0, 1, 2].map(async j => { const im = await loadImg(urlFn(g.tx0 + i, g.ty0 + j)); if (im) { ctx.drawImage(im, i * 256, j * 256); ok++; } })));
    return ok ? ctx.getImageData(0, 0, W, W).data : null;
  }

  /* ----------------------------- RADAR ----------------------------- */
  const rcache = new Map();
  function px2dbz(r, g, b) {
    const k = (r << 16) | (g << 8) | b; let v = rcache.get(k); if (v !== undefined) return v;
    let best = -1, bd = 1e9; for (let d = 0; d < UBc.length; d++) { const c = UBc[d], e = (c[0] - r) ** 2 + (c[1] - g) ** 2 + (c[2] - b) ** 2; if (e < bd) { bd = e; best = d; } }
    if (bd > 2500) best = -1; rcache.set(k, best); return best;
  }
  async function radarField(host, path, g) {
    const d = await mosaic((x, y) => `${host}${path}/256/${Z}/${x}/${y}/2/0_0.png`, g); if (!d) return null;
    const F = new Int8Array(W * W); for (let p = 0, q = 0; p < F.length; p++, q += 4) F[p] = d[q + 3] < 20 ? -1 : px2dbz(d[q], d[q + 1], d[q + 2]);
    return F;
  }
  const at = (F, x, y) => { x = Math.round(x); y = Math.round(y); return x < 0 || y < 0 || x >= W || y >= W ? -1 : F[y * W + x]; };
  function disk(F, x, y, r, fn) { const R = Math.ceil(r); for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) if (i * i + j * j <= r * r) fn(at(F, x + i, y + j)); }
  const dmax = (F, x, y, r) => { let m = -1; disk(F, x, y, r, v => { if (v > m) m = v; }); return m; };
  const frac = (F, x, y, r, th) => { let n = 0, k = 0; disk(F, x, y, r, v => { n++; if (v >= th) k++; }); return n ? k / n : 0; };
  const meanRate = (F, x, y, r) => { let n = 0, s = 0; disk(F, x, y, r, v => { n++; s += rate(v); }); return n ? s / n : 0; };

  // casamento de blocos: devolve deslocamento (px) que leva F1 (antigo) a F0 (novo), com refinamento subpixel
  // (parábola no custo em volta do melhor deslocamento inteiro: 1 px = ~2,2 km, grosso demais para 30 min).
  function match(F0, F1, x0, x1, y0, y1, step, maxS, prior, lam, k30 = 1) {
    const cost = (dx, dy) => {
      let s = 0, n = 0;
      for (let y = y0; y <= y1; y += step) for (let x = x0; x <= x1; x += step) {
        const a = Math.max(0, at(F0, x, y) - 15), b = Math.max(0, at(F1, x - dx, y - dy) - 15);
        if (a > 0 || b > 0) { s += Math.abs(a - b); n++; }
      }
      return n < 25 ? null : { s: s / n, n };
    };
    // penalidade por velocidade (não por deslocamento), para pares de 20 e 40 min valerem o mesmo; k = (30/dt)²
    const pen = (dx, dy) => k30 * (prior ? lam * ((dx - prior[0]) ** 2 + (dy - prior[1]) ** 2) : 0.01 * (dx * dx + dy * dy));
    let best = null; const C = new Map();
    const tenta = (dx, dy) => { const key = dx + ',' + dy; if (C.has(key)) return; const c = cost(dx, dy); C.set(key, c ? c.s + pen(dx, dy) : null); if (c && (!best || C.get(key) < best.sc)) best = { dx, dy, sc: C.get(key), n: c.n }; };
    // busca em grade grossa (passo 2) e depois fina (±2 em volta do melhor): ~1/4 das contas
    const st = maxS > 8 ? 2 : 1;
    for (let dy = -maxS; dy <= maxS; dy += st) for (let dx = -maxS; dx <= maxS; dx += st) tenta(dx, dy);
    if (best && st > 1) { const bx = best.dx, by = best.dy; for (let dy = by - 2; dy <= by + 2; dy++) for (let dx = bx - 2; dx <= bx + 2; dx++) if (Math.abs(dx) <= maxS && Math.abs(dy) <= maxS) tenta(dx, dy); }
    if (best) { const bx = best.dx, by = best.dy; tenta(bx - 1, by); tenta(bx + 1, by); tenta(bx, by - 1); tenta(bx, by + 1); }
    if (!best) return null;
    const sub = (m, z, p) => { if (m == null || p == null) return 0; const d = m - 2 * z + p; return d > 1e-9 ? Math.max(-0.5, Math.min(0.5, (m - p) / (2 * d))) : 0; };
    const g = (dx, dy) => C.get(dx + ',' + dy) ?? null;
    const ix = best.dx, iy = best.dy;
    best.dx = ix + sub(g(ix - 1, iy), best.sc, g(ix + 1, iy));
    best.dy = iy + sub(g(ix, iy - 1), best.sc, g(ix, iy + 1));
    return best;
  }
  const mcache = new Map(); // o mesmo par de quadros no mesmo lugar não precisa ser recalculado no minuto seguinte
  function motionField(F0, F1, dt, g, key) {
    if (key && mcache.has(key)) return mcache.get(key);
    const m = motionField0(F0, F1, dt, g);
    if (key) { mcache.set(key, m); if (mcache.size > 40) mcache.delete(mcache.keys().next().value); }
    return m;
  }
  function motionField0(F0, F1, dt, g) {
    const R = 200, cx = Math.round(g.cx), cy = Math.round(g.cy), maxS = Math.max(12, Math.ceil(18 * dt / 30)), k30 = (30 / dt) ** 2;
    let echo = 0; for (let y = cy - R; y <= cy + R; y += 4) for (let x = cx - R; x <= cx + R; x += 4) if (at(F0, x, y) >= 20) echo++;
    if (echo < 30) return null;
    const gm = match(F0, F1, cx - R, cx + R, cy - R, cy + R, 4, maxS, null, 0, k30); if (!gm) return null;
    const B = 80, nb = Math.ceil(2 * R / B), bx0 = cx - R, by0 = cy - R;
    const VX = new Float32Array(nb * nb), VY = new Float32Array(nb * nb), WT = new Float32Array(nb * nb);
    for (let j = 0; j < nb; j++) for (let i = 0; i < nb; i++) {
      const x0 = bx0 + i * B, y0 = by0 + j * B; let e = 0;
      for (let y = y0; y < y0 + B; y += 4) for (let x = x0; x < x0 + B; x += 4) if (at(F0, x, y) >= 20) e++;
      let v = [gm.dx, gm.dy], w = 0.2;
      if (e >= 12) { const m = match(F0, F1, x0 - 10, x0 + B + 10, y0 - 10, y0 + B + 10, 3, maxS, [gm.dx, gm.dy], 0.03, k30); if (m) { v = [m.dx, m.dy]; w = 1; } }
      VX[j * nb + i] = v[0] / dt; VY[j * nb + i] = v[1] / dt; WT[j * nb + i] = w;
    }
    // suavização 3x3 ponderada
    const SX = new Float32Array(nb * nb), SY = new Float32Array(nb * nb);
    for (let j = 0; j < nb; j++) for (let i = 0; i < nb; i++) {
      let sx = 0, sy = 0, sw = 0;
      for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const ii = i + a, jj = j + b; if (ii < 0 || jj < 0 || ii >= nb || jj >= nb) continue; const w = WT[jj * nb + ii] * (a || b ? 0.5 : 1); sx += VX[jj * nb + ii] * w; sy += VY[jj * nb + ii] * w; sw += w; }
      SX[j * nb + i] = sx / sw; SY[j * nb + i] = sy / sw;
    }
    return campo({ global: [gm.dx / dt, gm.dy / dt], nb, B, bx0, by0, SX, SY, dt });
  }
  // interpolação bilinear do campo de blocos
  function campo(m) {
    const { nb, B, bx0, by0, SX, SY } = m;
    m.vAt = (x, y) => {
      const fx = Math.min(Math.max((x - bx0) / B - 0.5, 0), nb - 1), fy = Math.min(Math.max((y - by0) / B - 0.5, 0), nb - 1);
      const i = Math.min(Math.floor(fx), nb - 2), j = Math.min(Math.floor(fy), nb - 2), a = fx - i, b = fy - j;
      const L = (A) => (A[j * nb + i] * (1 - a) + A[j * nb + i + 1] * a) * (1 - b) + (A[(j + 1) * nb + i] * (1 - a) + A[(j + 1) * nb + i + 1] * a) * b;
      return nb < 2 ? [SX[0], SY[0]] : [L(SX), L(SY)];
    };
    return m;
  }
  /* Média de vários campos de movimento (pares de quadros diferentes), com peso pelo intervalo de tempo.
     Um par só (agora × 30 min atrás) oscilava de um quadro para o outro; a média de pares que começam em
     quadros diferentes tira esse "pisca-pisca" e o ruído de quantização. */
  function media(mvs) {
    if (!mvs.length) return null; if (mvs.length === 1) return mvs[0];
    const { nb, B, bx0, by0 } = mvs[0], n = nb * nb, SX = new Float32Array(n), SY = new Float32Array(n); let sw = 0; const gl = [0, 0];
    for (const m of mvs) { const w = m.dt; sw += w; gl[0] += m.global[0] * w; gl[1] += m.global[1] * w; for (let k = 0; k < n; k++) { SX[k] += m.SX[k] * w; SY[k] += m.SY[k] * w; } }
    for (let k = 0; k < n; k++) { SX[k] /= sw; SY[k] /= sw; }
    return campo({ global: [gl[0] / sw, gl[1] / sw], nb, B, bx0, by0, SX, SY, dt: sw / mvs.length });
  }
  // ponto de origem (para trás) de um pixel após t minutos
  function backtrack(mv, x, y, t) {
    if (!mv) return [x, y]; let px = x, py = y; const st = 10;
    for (let s = 0; s < t; s += st) { const h = Math.min(st, t - s), v = mv.vAt(px, py); px -= v[0] * h; py -= v[1] * h; }
    return [px, py];
  }
  // idem, com o vetor girado de ang (rad) e multiplicado por fv (cenários do conjunto de trajetórias)
  function backtrackP(mv, x, y, t, fv, ang) {
    const c = Math.cos(ang) * fv, s = Math.sin(ang) * fv; let px = x, py = y; const st = 10;
    for (let k = 0; k < t; k += st) { const h = Math.min(st, t - k), v = mv.vAt(px, py); px -= (v[0] * c - v[1] * s) * h; py -= (v[0] * s + v[1] * c) * h; }
    return [px, py];
  }
  /* Cenários no ponto: cada campo de movimento (pares de quadros diferentes) × velocidade ×0,85/1/1,15 × direção
     −15°/0/+15° (36 cenários com 4 campos). Para cada um, de 5 em 5 min até 3 h: dBZ a ~2 km (régua de "chovendo") e
     mm/h médio a ~4 km, e a posição (p, em px do quadro atual) de onde vem a chuva daquele passo. Chegada, fim, força,
     o gráfico do Resumo e a origem da chuva saem daqui. fvs (opcional, só a sombra do robô) troca os fatores de velocidade. */
  const PASSOS = 36; // 5, 10, …, 180 min (índice 0 = agora)
  function cenarios(F0, mvs, X, Y, fvs) {
    const out = [], d0 = dmax(F0, X, Y, 1), r0 = meanRate(F0, X, Y, 2);
    for (const mv of mvs) for (const fv of fvs || [0.85, 1, 1.15]) for (const a of [-15, 0, 15]) {
      const d = [d0], r = [r0], p = [[X, Y]];
      for (let t = 5; t <= 180; t += 5) { const [sx, sy] = backtrackP(mv, X, Y, t, fv, a * RAD); d.push(dmax(F0, sx, sy, 1)); r.push(meanRate(F0, sx, sy, 2)); p.push([sx, sy]); }
      out.push({ d, r, p });
    }
    return out;
  }
  const quantil = (v, f) => v[Math.min(v.length - 1, Math.floor(f * (v.length - 1) + 0.5))];
  /* Chegada: em cada cenário, o primeiro passo com chuva ≥20 dBZ a ~2 km. Mediana e faixa de 10% a 90% dos cenários
     que chegam, e a fração que chega em 3 h. */
  function chegadaConjunto(sc) {
    const etas = [];
    for (const c of sc) { const k = c.d.findIndex((v, i) => i > 0 && v >= 20); if (k > 0) etas.push(k * 5); }
    const tot = sc.length; if (!tot) return null; etas.sort((a, b) => a - b);
    const q = f => etas.length ? quantil(etas, f) : null;
    return { pChega: etas.length / tot, n: tot, med: q(0.5), p10: q(0.1), p90: q(0.9),
      ate: m => etas.filter(t => t <= m).length / tot }; // fração dos cenários em que a chuva chega até m min depois do quadro
  }
  /* Fim (quando já chove): em cada cenário, o primeiro passo abaixo de 20 dBZ (a régua de "chovendo") duas vezes
     seguidas, ou seja, 10 min sem chuva. O fim antigo, de uma trajetória só, usava 18 dBZ: com chuva de 18–19 dBZ no
     rabo, dizia "para às 13:30" enquanto o gráfico (≥20 dBZ) já mostrava seco às 12:50. Cenário que não acaba em 3 h conta como "depois de 3 h" (Infinity): a mediana
     e a faixa usam todos os cenários, então a faixa fica aberta ("p90 = Infinity") quando muitos continuam chovendo. */
  function fimConjunto(sc) {
    if (!sc.length) return null;
    const fins = sc.map(c => { const k = c.d.findIndex((v, i) => i > 0 && v < 20 && (i === PASSOS || c.d[i + 1] < 20)); return k > 0 ? k * 5 : Infinity; }).sort((a, b) => a - b);
    const pAcaba = fins.filter(Number.isFinite).length / fins.length;
    return { pAcaba, n: fins.length, med: quantil(fins, 0.5), p10: quantil(fins, 0.1), p90: quantil(fins, 0.9) };
  }
  // Força da chuva para leigos, por dBZ (≈ mm/h por Z = 200·R^1,6): 20 → 0,6; 30 → 2,7; 40 → 12; 50 → 49 mm/h.
  const FORCAS = ['sem chuva', 'fraca', 'moderada', 'forte', 'muito forte'];
  const forca = dbz => dbz == null || dbz < 20 ? 0 : dbz < 30 ? 1 : dbz < 40 ? 2 : dbz < 50 ? 3 : 4;
  /* Resumo dos cenários para o topo do site: mediana do mm/h e do dBZ em cada passo (o gráfico), força na chegada (ou
     o pico da próxima hora, se já chove) e o minuto desse pico — sempre a mediana entre os cenários, nunca uma trajetória só. */
  function resumoCenarios(sc, raining) {
    if (!sc.length) return null;
    const med = k => { const r = sc.map(c => c.r[k]).sort((a, b) => a - b), d = sc.map(c => c.d[k]).sort((a, b) => a - b); return { t: k * 5, rate: quantil(r, 0.5), dbz: quantil(d, 0.5), rate90: quantil(r, 0.9) }; };
    const serie = []; for (let k = 0; k <= PASSOS; k++) serie.push(med(k));
    // por cenário: o maior dBZ na janela (chegada .. chegada+30 min) ou (agora .. +60 min) e o minuto em que ocorre
    const picos = [];
    for (const c of sc) {
      let k0 = 1, k1 = 12;
      if (!raining) { const k = c.d.findIndex((v, i) => i > 0 && v >= 20); if (k < 0) continue; k0 = k; k1 = Math.min(PASSOS, k + 6); }
      let km = k0; for (let k = k0; k <= k1; k++) if (c.d[k] > c.d[km]) km = k;
      picos.push({ d: c.d[km], t: km * 5 });
    }
    if (!picos.length) return { serie, pico: null };
    const ds = picos.map(p => p.d).sort((a, b) => a - b), ts = picos.map(p => p.t).sort((a, b) => a - b);
    return { serie, pico: { dbz: quantil(ds, 0.5), t: quantil(ts, 0.5), n: picos.length } };
  }
  /* Direção: só é "certa" se os campos de movimento (pares de quadros diferentes) concordam no ponto (±30° da média)
     e a chuva anda a ≥5 km/h. */
  function concordaDirecao(mvs, X, Y, kmpx) {
    const vs = mvs.map(m => m.vAt(X, Y)); if (vs.length < 2) return { ok: false, desvio: null };
    const mx = vs.reduce((s, v) => s + v[0], 0) / vs.length, my = vs.reduce((s, v) => s + v[1], 0) / vs.length;
    const spd = Math.hypot(mx, my) * kmpx * 60, a0 = Math.atan2(my, mx);
    const desvio = Math.max(...vs.map(v => { let d = Math.abs(Math.atan2(v[1], v[0]) - a0) / RAD; return d > 180 ? 360 - d : d; }));
    return { ok: desvio <= 30 && spd >= 5, desvio: Math.round(desvio) };
  }
  /* Há quanto tempo chove no ponto: volta nos quadros (~2 h) enquanto houver ≥20 dBZ a ~2 km, tolerando um quadro
     isolado sem chuva ou sem dado. "desde" = o 1º quadro com chuva da sequência; "mais" = a sequência vai até o quadro
     mais antigo (chove há mais tempo do que o radar guardado mostra). mm = soma do mm/h (~4 km) na sequência. */
  function chuvaDesde(obs) {
    let k = obs.length - 1; if (k < 0 || !(obs[k].dbz2 >= 20)) return null;
    let ini = k;
    for (let j = k - 1; j >= 0; j--) {
      if (obs[j].dbz2 >= 20) { ini = j; continue; }
      if (j > 0 && obs[j - 1].dbz2 >= 20 && ini === j + 1) continue; // um quadro sem chuva (ou sem dado) no meio
      break;
    }
    let mm = 0; for (let j = ini + 1; j <= k; j++) { const a = obs[j].rate, b = obs[j - 1].rate; if (a != null) mm += (a + (j - 1 >= ini && b != null ? b : a)) / 2 * (obs[j].time - obs[j - 1].time) / 3600000; }
    return { desde: obs[ini].time, mais: ini === 0, mm };
  }

  /* Origem: onde está AGORA a chuva que vai passar aqui. Em cada cenário que chega, os passos de [chegada, chegada+30 min]
     (já chovendo: [agora, +60 min]); em cada passo, os pixels ≥20 dBZ a 1 px da posição (os mesmos que fazem a régua de
     "chovendo" disparar). Sem repetir pixel. Rastro: cada ponto da origem levado 10…60 min para trás pelo campo médio
     (por onde essa chuva passou na última hora), para achar as estações que a mediram. */
  function origemChuva(F0, sc, raining, mv, g) {
    const px = new Map(); let nCen = 0;
    for (const c of sc) {
      let k0 = 0, k1 = 12;
      if (!raining) { const k = c.d.findIndex((v, i) => i > 0 && v >= 20); if (k < 0) continue; k0 = k; k1 = Math.min(PASSOS, k + 6); }
      nCen++;
      for (let k = k0; k <= k1; k++) {
        const xi = Math.round(c.p[k][0]), yi = Math.round(c.p[k][1]);
        for (const [i, j] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) { const x = xi + i, y = yi + j, v = at(F0, x, y); if (v >= 20) px.set(y * W + x, v); }
      }
    }
    if (!px.size) return null;
    const pts = []; let sx = 0, sy = 0, mx = 0;
    for (const [k, v] of px) { const x = k % W, y = (k / W) | 0, [lat, lon] = g.toLL(x, y); pts.push({ x, y, lat, lon, dbz: v }); sx += x; sy += y; if (v > mx) mx = v; }
    const cx = sx / pts.length, cy = sy / pts.length, rx = cx - g.cx, ry = cy - g.cy, [lat, lon] = g.toLL(cx, cy);
    const passo = Math.max(1, Math.ceil(pts.length / 80)), rastro = [];
    for (let k = 0; k < pts.length; k += passo) for (let t = 10; t <= 60; t += 10) { const [bx, by] = backtrack(mv, pts[k].x, pts[k].y, t); const [la, lo] = g.toLL(bx, by); rastro.push({ lat: la, lon: lo, t }); }
    return { pts, n: pts.length, nCen, cx, cy, lat, lon, km: Math.round(Math.hypot(rx, ry) * g.kmpx), dir: compass(rx, -ry), dbzMax: mx, rastro };
  }
  /* Forma do eco: blocos ≥35 dBZ que tocam a origem (a ≤2 px de um pixel dela), ligando pixels a até 3 px um do outro
     (buracos de ~2 px no meio de uma linha não a partem). Do maior bloco: comprimento e largura pela PCA dos pixels em km
     (lado de um retângulo uniforme com a mesma variância: √(12λ)), área e dBZ máximo; e a cobertura ≥20 e ≥40 dBZ num
     raio de 50 km do centro da origem. Classes (nessa ordem; senão, nenhuma):
       linha     comprimento ≥100 km, ≥3× a largura e ≥45 dBZ ("linha de temporais")
       area      ≥20 dBZ em ≥50% do círculo e ≥40 dBZ em <5% ("chuva contínua numa área grande")
       faixa     comprido como a linha, sem 45 dBZ ("faixa organizada de chuva")
       pancadas  ≥20 dBZ em <25% do círculo, bloco ≥35 dBZ existe e tem <1500 km² */
  const VIZ3 = []; for (let j = -3; j <= 3; j++) for (let i = -3; i <= 3; i++) if ((i || j) && i * i + j * j <= 9) VIZ3.push([i, j]);
  function formaEco(F0, org, g) {
    if (!org) return null;
    const lab = new Int32Array(W * W), comps = []; const k2 = g.kmpx * g.kmpx;
    for (const o of org.pts) for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) {
      if (i * i + j * j > 4) continue; const x = o.x + i, y = o.y + j; if (at(F0, x, y) < 35) continue; const k0 = y * W + x; if (lab[k0]) continue;
      const id = comps.length + 1, st = [k0]; lab[k0] = id; let n = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, mx = 0;
      while (st.length) {
        const q = st.pop(), qx = q % W, qy = (q / W) | 0, v = F0[q]; n++; sx += qx; sy += qy; sxx += qx * qx; syy += qy * qy; sxy += qx * qy; if (v > mx) mx = v;
        for (const [a, b] of VIZ3) { const X = qx + a, Y = qy + b; if (X < 0 || Y < 0 || X >= W || Y >= W) continue; const kk = Y * W + X; if (!lab[kk] && F0[kk] >= 35) { lab[kk] = id; st.push(kk); } }
      }
      const mxx = sxx / n - (sx / n) ** 2, myy = syy / n - (sy / n) ** 2, mxy = sxy / n - (sx / n) * (sy / n), tr = mxx + myy, dt = Math.sqrt(Math.max(0, (mxx - myy) ** 2 / 4 + mxy * mxy));
      const l1 = tr / 2 + dt + 1 / 12, l2 = Math.max(0, tr / 2 - dt) + 1 / 12; // + variância do próprio pixel
      comps.push({ n, areaKm2: Math.round(n * k2), comp: Math.sqrt(12 * l1) * g.kmpx, larg: Math.sqrt(12 * l2) * g.kmpx, dbzMax: mx });
    }
    const r50 = 50 / g.kmpx, cov20 = frac(F0, org.cx, org.cy, r50, 20), cov40 = frac(F0, org.cx, org.cy, r50, 40);
    const b = comps.sort((a, c) => c.n - a.n)[0] || null;
    let classe = null;
    const alongado = b && b.comp >= 100 && b.comp >= 3 * b.larg;
    if (alongado && b.dbzMax >= 45) classe = 'linha';
    else if (cov20 >= 0.5 && cov40 < 0.05) classe = 'area'; // faixa de 35–44 dBZ no meio de chuva espalhada é "área"
    else if (alongado) classe = 'faixa';
    else if (b && cov20 < 0.25 && b.areaKm2 < 1500) classe = 'pancadas';
    return { classe, cov20, cov40, nComp: comps.length, bloco: b && { comp: Math.round(b.comp), larg: Math.round(b.larg), areaKm2: b.areaKm2, dbzMax: b.dbzMax } };
  }

  // comPx (só a sombra C3 do robô): guarda os pixels de cada célula numa propriedade não enumerável (px)
  function cells(F0, Fold, dtOld, mv, g, comPx) {
    const R = 115, cx = Math.round(g.cx), cy = Math.round(g.cy), seen = new Uint8Array(W * W), out = [];
    for (let y = cy - R; y <= cy + R; y++) for (let x = cx - R; x <= cx + R; x++) {
      if (x < 0 || y < 0 || x >= W || y >= W) continue; const k = y * W + x;
      if (seen[k] || F0[k] < 40) continue;
      const st = [k], pxs = comPx ? [] : null; seen[k] = 1; let n = 0, sx = 0, sy = 0, mx = 0;
      while (st.length) { const q = st.pop(), qx = q % W, qy = (q / W) | 0; n++; sx += qx; sy += qy; if (F0[q] > mx) mx = F0[q]; if (pxs) pxs.push(q);
        for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const X = qx + a, Y = qy + b; if (X < 0 || Y < 0 || X >= W || Y >= W) continue; const kk = Y * W + X; if (!seen[kk] && F0[kk] >= 40) { seen[kk] = 1; st.push(kk); } } }
      if (n < 3) continue;
      const ux = sx / n, uy = sy / n, v = mv ? mv.vAt(ux, uy) : [0, 0];
      let trend = null, dDbz = null, dAreaKm2 = null;
      if (Fold && mv) {
        const [ox, oy] = [ux - v[0] * dtOld, uy - v[1] * dtOld];
        const oldMax = dmax(Fold, ox, oy, 6); let oldN = 0; disk(Fold, ox, oy, 9, z => { if (z >= 40) oldN++; });
        let newN = 0; disk(F0, ux, uy, 9, z => { if (z >= 40) newN++; });
        const dM = mx - oldMax, rA = oldN ? newN / oldN : 9;
        trend = dM >= 3 || rA >= 1.35 ? 'crescendo' : dM <= -3 || rA <= 0.7 ? 'enfraquecendo' : 'estável';
        // os mesmos números da tendência, para o robô gravar (Nowcast.sinais); o site não mostra
        dDbz = dM; dAreaKm2 = Math.round((newN - oldN) * g.kmpx * g.kmpx);
      }
      const rx = (ux - g.cx), ry = (uy - g.cy), dist = Math.hypot(rx, ry) * g.kmpx;
      const vv = v[0] * v[0] + v[1] * v[1]; let eta = null, closest = dist, away = false;
      if (vv > 1e-4) { const ts = -(rx * v[0] + ry * v[1]) / vv; if (ts > 0) { closest = Math.hypot(rx + v[0] * ts, ry + v[1] * ts) * g.kmpx; if (closest <= 15 && ts <= 180) eta = Math.round(ts); } else away = true; }
      const [lat, lon] = g.toLL(ux, uy);
      const cel = { lat, lon, x: ux, y: uy, track: g.toLL(ux + v[0] * 60, uy + v[1] * 60), km: Math.round(dist), dir: compass(rx, -ry), dbz: mx, areaKm2: Math.round(n * g.kmpx * g.kmpx), trend,
        spd: Math.round(Math.sqrt(vv) * g.kmpx * 60), to: vv > 1e-4 ? compass(v[0], -v[1]) : null, eta, closest: Math.round(closest), away, dDbz, dAreaKm2 };
      if (pxs) Object.defineProperty(cel, 'px', { value: Int32Array.from(pxs) });
      out.push(cel);
    }
    // lista inteira (o site mostra as 10 primeiras; Nowcast.sinais conta todas)
    return out.sort((a, b) => (a.eta ?? 1e9) - (b.eta ?? 1e9) || a.km - b.km);
  }

  function futureImages(F0, mv, g, leads) {
    const half = 230, x0 = Math.max(0, Math.round(g.cx) - half), y0 = Math.max(0, Math.round(g.cy) - half), x1 = Math.min(W, Math.round(g.cx) + half), y1 = Math.min(W, Math.round(g.cy) + half);
    const w = x1 - x0, h = y1 - y0, nw = g.toLL(x0, y0), se = g.toLL(x1, y1);
    return leads.map(t => {
      const cv = document.createElement('canvas'); cv.width = w; cv.height = h; const ctx = cv.getContext('2d'); const im = ctx.createImageData(w, h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const [sx, sy] = backtrack(mv, x0 + x, y0 + y, t), d = at(F0, sx, sy);
        if (d >= 15) { const c = UBc[Math.min(65, d)], o = (y * w + x) * 4; im.data[o] = c[0]; im.data[o + 1] = c[1]; im.data[o + 2] = c[2]; im.data[o + 3] = 200; }
      }
      ctx.putImageData(im, 0, 0); return { t, url: cv.toDataURL('image/png'), bounds: [nw, se] };
    });
  }

  async function radar(rv, lat, lon, opts = {}) {
    const fr = (rv && rv.radar && rv.radar.past) || []; if (fr.length < 4) throw new Error('radar sem quadros suficientes');
    const g = geom(lat, lon), use = fr.slice(-13);
    const F = await Promise.all(use.map(f => radarField(rv.host, f.path, g)));
    const k0 = F.length - 1; if (!F[k0]) throw new Error('não carregou o radar');
    const F0 = F[k0], t0 = use[k0].time * 1000;
    const pickFrom = (kn, mins) => { for (let k = kn - 1; k >= 0; k--) { const dm = (use[kn].time - use[k].time) / 60; if (F[k] && Math.abs(dm - mins) <= 5) return { F: F[k], dt: dm }; } return null; };
    const pick = mins => pickFrom(k0, mins);
    const p20 = pick(20) || pick(10);
    // vários pares: agora × 20, 30 e 40 min atrás, e o quadro anterior × 30 min antes dele
    const pares = [[k0, 20], [k0, 30], [k0, 40], [k0 - 1, 30]];
    const mvs = pares.map(([kn, m]) => { if (kn < 0 || !F[kn]) return null; const p = pickFrom(kn, m); return p ? motionField(F[kn], p.F, p.dt, g, `${lat},${lon},${use[kn].time},${p.dt}`) : null; }).filter(Boolean);
    const mv = media(mvs);
    const X = g.cx, Y = g.cy;
    // série futura a cada 5 min
    const series = [];
    for (let t = 0; t <= 180; t += 5) {
      const [sx, sy] = backtrack(mv, X, Y, t), r = 2 + 0.12 * t;
      // dbz no ponto: raio de 1 px (~2 km). Antes era ~4,5 km: "chovendo" com chuva no bairro vizinho e chegada 5–8 min adiantada.
      series.push({ t, dbz: dmax(F0, sx, sy, 1), p: frac(F0, sx, sy, r, 20), pHeavy: frac(F0, sx, sy, r, 40), rate: meanRate(F0, sx, sy, 2) });
    }
    if (!mv) series.forEach(s => { if (s.t > 0) { s.dbz = null; s.p = null; s.pHeavy = null; s.rate = null; } });
    // observado no ponto (raio ~4 km) e acumulado
    const obs = use.map((f, k) => ({ time: f.time * 1000, dbz: F[k] ? dmax(F[k], X, Y, 2) : null, dbz2: F[k] ? dmax(F[k], X, Y, 1) : null, rate: F[k] ? meanRate(F[k], X, Y, 2) : null, area: F[k] ? meanRate(F[k], X, Y, 15 / g.kmpx) : null }));
    const acc = mins => { let s = 0; for (let k = 1; k < obs.length; k++) { const dtm = (obs[k].time - obs[k - 1].time) / 60000; if ((t0 - obs[k].time) / 60000 < mins && obs[k].rate != null) s += (obs[k].rate + (obs[k - 1].rate ?? obs[k].rate)) / 2 * dtm / 60; } return s; };
    const raining = series[0].dbz >= 20;
    let eta = null, end = null, etaEns = null, fimEns = null, cen = null, dir = null, origem = null, forma = null, sc = null;
    if (mv) {
      sc = cenarios(F0, mvs, X, Y);
      origem = origemChuva(F0, sc, raining, mv, g); forma = formaEco(F0, origem, g);
      cen = resumoCenarios(sc, raining); dir = concordaDirecao(mvs, X, Y, g.kmpx);
      // chegada = mediana do conjunto de trajetórias, só se a maioria dos cenários traz chuva em 3 h
      if (!raining) { etaEns = chegadaConjunto(sc); if (etaEns && etaEns.pChega >= 0.5) eta = etaEns.med; }
      else {
        // fim antigo (uma trajetória só): continua gravado pelo robô para comparar com o dos cenários
        const k = series.findIndex((s, i) => i > 0 && s.dbz < 18 && (series[i + 1] == null || series[i + 1].dbz < 18)); if (k > 0) end = series[k].t;
        fimEns = fimConjunto(sc);
      }
    }
    let near = null; for (let r = 1; r <= 100 && !near; r++) for (let a = 0; a < 360; a += 2) { const i = r * Math.sin(a * RAD), j = -r * Math.cos(a * RAD); if (at(F0, X + i, Y + j) >= 20) { near = { km: Math.round(r * g.kmpx), dir: compass(i, -j), dbz: dmax(F0, X + i, Y + j, 2) }; break; } }
    let max50 = -1; disk(F0, X, Y, 50 / g.kmpx, v => { if (v > max50) max50 = v; });
    const clAll = cells(F0, p20 && p20.F, p20 && p20.dt, mv, g, !!opts.sombra), cl = clAll.slice(0, 10);
    const fut = opts.images === false ? [] : futureImages(F0, mv, g, [10, 20, 30, 40, 50, 60, 75, 90]);
    let arrows = [];
    if (mv) for (let j = 0; j < mv.nb; j++) for (let i = 0; i < mv.nb; i++) {
      const x = mv.bx0 + (i + 0.5) * mv.B, y = mv.by0 + (j + 0.5) * mv.B; if (dmax(F0, x, y, mv.B / 2) < 20) continue;
      const v = mv.vAt(x, y); arrows.push({ from: g.toLL(x, y), to: g.toLL(x + v[0] * 60, y + v[1] * 60), spd: Math.round(Math.hypot(v[0], v[1]) * g.kmpx * 60) });
    }
    const gv = mv && mv.vAt(X, Y);
    // chegada em sombra (frente B1): só quando quem chama pede (o robô); o site não pede e nada acima muda
    const sombra = opts.sombra && mv ? chegadaSombra({ F0, F, use, g, mvs, pickFrom, X, Y, raining, lat, lon, sc, cells: clAll, dtCel: p20 && p20.dt, celHalo: opts.celHalo }) : null;
    return {
      time: t0, age: Math.round((Date.now() - t0) / 60000), frames: use.map(f => f.time * 1000), g, F0, mv: !!mv,
      spd: gv ? Math.round(Math.hypot(gv[0], gv[1]) * g.kmpx * 60) : null, dirTo: gv ? compass(gv[0], -gv[1]) : null,
      series, obs, acc1: acc(60), acc2: acc(120), raining, eta, etaEns, nMov: mvs.length, end, fimEns, cen, dir, origem, forma, desde: raining ? chuvaDesde(obs) : null, near, max50, cells: cl, future: fut, arrows,
      accNext: series.reduce((s, x, i) => i && x.rate != null ? s + (x.rate + (series[i - 1].rate ?? 0)) / 2 * 5 / 60 : s, 0),
      // só para Nowcast.sinais (robô): todas as células e o quadro de ~30 min atrás (25–35 min), já baixados
      aux: { cells: clAll, ant30: pick(30), vel: gv || null, campo: mv || null }, sombra
    };
  }

  /* ------------------- CHEGADA EM SOMBRA (frente B1; só o robô grava, o site não usa) -------------------
     O diagnóstico B0 (IDEIAS.md, 04/12) mostrou que o erro da chegada vem sobretudo da velocidade oscilando de uma
     rodada para a outra (o vetor da mesma chuva pulou de 30 para 45 km/h em 30 min). Duas chegadas a mais, gravadas
     lado a lado com a atual para o placar decidir:
       estab: velocidade estabilizada. Os 4 pares de quadros de hoje (agora × 20/30/40 min, quadro anterior × 30 min)
         mais os mesmos 4 pares terminando ~30 e ~60 min atrás (ou seja, os campos que as rodadas de 30 e 60 min atrás
         viram, com os quadros que já estão baixados): até 12 campos, 108 cenários (cada campo × velocidade
         ×0,85/1/1,15 × direção ±15°). Chegada = mediana dos cenários que chegam, só se ≥50% chegam em 3 h (a mesma
         regra da atual); faixa 10–90%. vel/dir = campo médio (os 12) no ponto. Não precisa de estado entre rodadas.
       k11, k12: os mesmos 36 cenários de hoje com a velocidade ×1,1 e ×1,2 (a frente de 02/12 andou mais rápido que o vetor).
     Custo: 8 casamentos de blocos a mais por ponto (os quadros já estão na memória). */
  const SOMBRA_ANTES = [30, 60]; // minutos antes do quadro mais recente em que terminam os pares a mais
  function chegadaSombra(o) {
    const { F0, F, use, g, mvs, pickFrom, X, Y, raining, lat, lon } = o, k0 = F.length - 1;
    const idx = mins => { for (let k = k0 - 1; k >= 0; k--) { const dm = (use[k0].time - use[k].time) / 60; if (F[k] && Math.abs(dm - mins) <= 5) return k; } return -1; };
    const grupo = kn => [[kn, 20], [kn, 30], [kn, 40], [kn - 1, 30]].map(([k, m]) => {
      if (k < 0 || !F[k]) return null; const p = pickFrom(k, m);
      return p ? motionField(F[k], p.F, p.dt, g, `${lat},${lon},${use[k].time},${p.dt}`) : null;
    }).filter(Boolean);
    const mvE = mvs.slice(); SOMBRA_ANTES.forEach(m => { const k = idx(m); if (k >= 0) mvE.push(...grupo(k)); });
    const v = media(mvE).vAt(X, Y), out = { campos: mvE.length, vel: Math.round(Math.hypot(v[0], v[1]) * g.kmpx * 60), dir: null, estab: null, k11: null, k12: null, cel: null, dec: null };
    if (Math.hypot(v[0], v[1]) > 1e-4) out.dir = Math.round((Math.atan2(-v[0], v[1]) / RAD + 360) % 360); // de onde vem, como dir_graus
    if (raining) return out; // chegada só sem chuva no ponto (como a atual)
    const ce = chegadaConjunto(cenarios(F0, mvE, X, Y));
    if (ce) out.estab = { med: ce.pChega >= 0.5 ? ce.med : null, p10: ce.p10, p90: ce.p90, pChega: ce.pChega };
    [[1.1, 'k11'], [1.2, 'k12']].forEach(([k, nome]) => {
      const c = chegadaConjunto(cenarios(F0, mvs, X, Y, [0.85 * k, k, 1.15 * k]));
      out[nome] = c && c.pChega >= 0.5 ? c.med : null;
    });
    // C3: tendência das células e decaimento do eco fraco nos mesmos 36 cenários de hoje (posições já calculadas)
    if (o.sc && o.sc.length) Object.assign(out, chegadaTendencia(F0, o.sc, o.cells || [], o.dtCel, o.celHalo));
    return out;
  }

  /* ------------------- TENDÊNCIA DAS CÉLULAS NOS CENÁRIOS (frente C3; só o robô grava, o site não usa) -------------------
     Hoje o radar é só empurrado (persistência lagrangiana): uma célula que cresce ou morre chega igual. Duas chegadas a
     mais, nos MESMOS 36 cenários da atual (as posições de origem de cada passo já calculadas em cenarios(); nenhuma
     advecção nova), mudando só o dBZ que cada passo lê no quadro de agora:
       cel: crescimento/decaimento local. Cada célula ≥40 dBZ da tabela (cells) com tendência crescendo/enfraquecendo
         ganha uma taxa r (dBZ/10 min) = ΔdBZ medido (o mesmo cel_ddbz: máx. agora − máx. de ~20 min atrás deslocado)
         ÷ (intervalo/10); se a tendência veio só da área (ΔdBZ com o sinal trocado ou ~0), |r| = 1; limitada a ±3. A
         taxa cai pela metade a cada 30 min (a célula não cresce para sempre): ganho em t min =
         r/10 · 30/ln2 · (1 − 2^(−t/30)), no máximo ±13 dBZ. Vale nos pixels da célula e a até CEL_HALO px dela (a
         borda é onde o ganho muda a régua de 20 dBZ: o núcleo ≥40 já chega de qualquer jeito); fora, nada. Pixel sem eco
         continua sem eco. Estável ou sem tendência medida: nada (variante = atual).
       dec: decaimento global do eco fraco: todo pixel com eco <35 dBZ perde 1 dBZ a cada 10 min de trajeto (chuva
         fraca espalhada que míngua no caminho); ≥35 fica igual.
     Chegada de cada uma = a mesma regra da atual (chegadaConjunto: mediana dos cenários que chegam, só se ≥50% chegam
     em 3 h; faixa 10–90%). Sem células com tendência, cel = atual (mesmos números, comparação pareada no placar).
     toca = fração dos cenários cuja trajetória passa (a 1 px) por pixel de célula com tendência até a chegada (ou em
     3 h, se não chega); taxa = mediana da taxa (dBZ/10 min) da 1ª célula tocada nesses cenários. Custo: só leituras
     de pixel (~2·36·36·5), sem casamento de blocos. */
  const CEL_TAXA_MAX = 3, CEL_MEIA_VIDA = 30, CEL_HALO = 2, DEC_LIM = 35, DEC_TAXA = 1;
  const ganhoCel = (r, t) => r / 10 * CEL_MEIA_VIDA / Math.LN2 * (1 - 2 ** (-t / CEL_MEIA_VIDA));
  function taxaCelula(c, dt) {
    if ((c.trend !== 'crescendo' && c.trend !== 'enfraquecendo') || c.dDbz == null || !(dt > 0)) return 0;
    const r = c.dDbz / (dt / 10), s = c.trend === 'crescendo' ? Math.max(r, 1) : Math.min(r, -1);
    return Math.max(-CEL_TAXA_MAX, Math.min(CEL_TAXA_MAX, s));
  }
  // pixel → taxa (dBZ/10 min): núcleos primeiro (a célula manda nos próprios pixels), depois a borda de halo px
  function mapaCelulas(cl, dt, halo) {
    const G = new Map(), usadas = [], H = Math.ceil(halo);
    for (const c of cl) { const r = taxaCelula(c, dt); if (r && c.px) { usadas.push([c, r]); for (const k of c.px) if (!G.has(k)) G.set(k, r); } }
    for (const [c, r] of usadas) for (const k of c.px) {
      const x = k % W, y = (k / W) | 0;
      for (let j = -H; j <= H; j++) for (let i = -H; i <= H; i++) {
        if (i * i + j * j > halo * halo) continue; const X = x + i, Y = y + j;
        if (X < 0 || Y < 0 || X >= W || Y >= W) continue; const kk = Y * W + X; if (!G.has(kk)) G.set(kk, r);
      }
    }
    return { G, n: usadas.length };
  }
  // dmax com o dBZ de cada pixel ajustado por aj(v, índice) (só pixels com eco; sem dado fica −1). Sem ajuste = dmax.
  function dmaxAj(F, x, y, r, aj) {
    let m = -1; const R = Math.ceil(r);
    for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) if (i * i + j * j <= r * r) {
      const X = Math.round(x + i), Y = Math.round(y + j); if (X < 0 || Y < 0 || X >= W || Y >= W) continue;
      const k = Y * W + X; let v = F[k]; if (v >= 0) v = aj(v, k); if (v > m) m = v;
    }
    return m;
  }
  const resumoCheg = c => c && { med: c.pChega >= 0.5 ? c.med : null, p10: c.p10, p90: c.p90, pChega: c.pChega };
  function chegadaTendencia(F0, sc, cl, dt, halo) {
    const { G, n } = mapaCelulas(cl, dt, halo == null ? CEL_HALO : halo), taxas = [];
    const scC = sc.map(c => {
      const kc = c.d.findIndex((v, i) => i > 0 && v >= 20), lim = kc > 0 ? kc : PASSOS; let r0 = null;
      const d = c.p.map((p, k) => k === 0 ? c.d[0] : !G.size ? c.d[k] : dmaxAj(F0, p[0], p[1], 1, (v, q) => {
        const r = G.get(q); if (r === undefined) return v;
        if (r0 === null && k <= lim) r0 = r;
        return v + ganhoCel(r, k * 5);
      }));
      if (r0 !== null) taxas.push(r0);
      return { d };
    });
    const scD = sc.map(c => ({ d: c.p.map((p, k) => k === 0 ? c.d[0] : dmaxAj(F0, p[0], p[1], 1, v => v < DEC_LIM ? v - DEC_TAXA * k / 2 : v)) }));
    taxas.sort((a, b) => a - b);
    const cel = resumoCheg(chegadaConjunto(scC));
    if (cel) Object.assign(cel, { celulas: n, toca: taxas.length / sc.length, taxa: taxas.length ? Math.round(quantil(taxas, 0.5) * 10) / 10 : null });
    return { cel, dec: resumoCheg(chegadaConjunto(scD)) };
  }

  /* ------------------- RUMO DAS NUVENS CRESCENDO ("vem para cá?") -------------------
     Para cada núcleo de nuvem crescendo do satélite ({ lat, lon, areaKm2 ou area_km2 }), para onde ele anda e se passa
     por aqui (lat, lon). Vetor, nesta ordem:
       radar  o campo de movimento do radar no lugar do núcleo (N.aux.campo, o mesmo que move a chuva; onde ainda não
              há eco ele vale o vetor da região, porque os blocos sem eco pegam o vetor global);
       vento  sem chuva no radar da região (sem campo): o vento médio de 850, 700, 500 e 300 hPa (o vento que "carrega"
              a tempestade comum; ventoGuia), { ve, vn } em km/h para leste e para o norte.
     9 cenários, como os do radar: velocidade ×0,85/1/1,15 × direção −15°/0/+15°. Em cada um, o núcleo "passa por aqui"
     quando a borda dele (centro − raio de um círculo de mesma área, até 15 km) passa a ≤15 km do ponto e isso acontece
     em até 3 h. O minuto (eta) é o da CHEGADA AQUI, não o da entrada nos 15 km: quando o caminho passa em cima (centro a
     ≤ raio do ponto), o minuto em que a borda chega ao ponto; quando passa de lado (borda a 1–15 km), o minuto da maior
     aproximação. (Até 07/12 era a entrada nos 15 km: ~20–30 min cedo demais a 30 km/h.) Classes:
       perto   a borda já está a ≤15 km
       parado  anda < 5 km/h (vale só a distância)
       vem     ≥5 dos 9 cenários passam por aqui; eta = mediana do minuto dos que passam (faixa p10–p90)
       talvez  1 a 4 dos 9
       Nenhum cenário passa (pelo cenário do meio):
       afasta  já está se afastando
       longe   ainda se aproxima, mas o ponto mais perto do caminho fica a mais de 3 h (antes dizia "passa a 0 km")
       passa   passa de lado em até 3 h: a `passa` km (borda; sempre >15) ao `lado` (direção daqui até o ponto de
               maior aproximação)
     Limites conhecidos: tempestade nova não anda só com o vento (células novas nascem de um lado, e o conjunto anda
     diferente da 1ª nuvem); vale bem na 1ª hora. "Passa a 25 km" ainda pode trazer vento e chuva da bigorna. */
  const RUMO_V = 2; // versão da conta (1 = 06/12, hora da entrada nos 15 km; 2 = 07/12, hora da chegada aqui e classe longe)
  const RUMO_LIM = 15, RUMO_PARADO = 5, RUMO_ORDEM = ['perto', 'vem', 'talvez', 'parado', 'passa', 'longe', 'afasta'];
  // vento médio (u, v) de pares [velocidade, direção de onde vem (graus)]; mesma unidade da entrada
  function ventoGuia(pares) {
    const ok = (pares || []).filter(p => p && Number.isFinite(p[0]) && Number.isFinite(p[1])); if (ok.length < 3) return null;
    let ve = 0, vn = 0; for (const [s, d] of ok) { ve -= s * Math.sin(d * RAD); vn -= s * Math.cos(d * RAD); }
    return { ve: ve / ok.length, vn: vn / ok.length };
  }
  function rumo(nucleos, lat, lon, o) {
    o = o || {}; const N = o.N, mv = N && N.mv && N.aux && N.aux.campo, g = N && N.g, vg = o.vento;
    const ky = 110.57, kx = 111.32 * Math.cos(lat * RAD);
    return (nucleos || []).map(c => {
      const area = c.areaKm2 ?? c.area_km2 ?? 0, raio = Math.min(RUMO_LIM, Math.sqrt(area / Math.PI)), lim = RUMO_LIM + raio;
      const e = (c.lon - lon) * kx, n = (c.lat - lat) * ky, dist = Math.hypot(e, n), borda = Math.max(0, dist - raio);
      let ve = null, vn = null, fonte = null; // km/min
      if (mv && g) { const [x, y] = g.toXY(c.lat, c.lon), v = mv.vAt(x, y); ve = v[0] * g.kmpx; vn = -v[1] * g.kmpx; fonte = 'radar'; }
      else if (vg && Number.isFinite(vg.ve) && Number.isFinite(vg.vn)) { ve = vg.ve / 60; vn = vg.vn / 60; fonte = 'vento'; }
      const R = { km: Math.round(borda), fonte, classe: null, spd: null, to: null, eta: null, p10: null, p90: null, pVem: null, passa: null, lado: null, track: null };
      if (borda <= RUMO_LIM) R.classe = 'perto';
      if (fonte == null) return { ...c, rumo: R };
      const spd = Math.hypot(ve, vn) * 60; R.spd = Math.round(spd); R.to = spd > 0.1 ? compass(ve, vn) : null;
      R.track = [c.lat + vn * 60 / ky, c.lon + ve * 60 / kx]; // onde estaria em 60 min
      if (R.classe) return { ...c, rumo: R };
      if (spd < RUMO_PARADO) { R.classe = 'parado'; return { ...c, rumo: R }; }
      const etas = [];
      for (const f of [0.85, 1, 1.15]) for (const a of [-15, 0, 15]) {
        const cs = Math.cos(a * RAD), sn = Math.sin(a * RAD), ue = (ve * cs - vn * sn) * f, un = (ve * sn + vn * cs) * f; // gira a no sentido anti-horário
        const vv = ue * ue + un * un, ts = -(e * ue + n * un) / vv, dmin = Math.hypot(e + ue * ts, n + un * ts);
        // chegada aqui: borda no ponto (passa em cima) ou maior aproximação (passa de lado a ≤15 km da borda)
        const tc = dmin <= raio ? ts - Math.sqrt(raio * raio - dmin * dmin) / Math.sqrt(vv) : ts;
        if (ts > 0 && dmin <= lim && tc <= 180) etas.push(Math.max(0, tc));
        if (f === 1 && a === 0) {
          if (ts <= 0) R.classe = 'afasta';
          else if (ts > 180) R.classe = 'longe';
          else { R.passa = Math.round(Math.max(0, dmin - raio)); R.lado = compass(e + ue * ts, n + un * ts); }
        }
      }
      R.pVem = etas.length / 9;
      if (etas.length) { etas.sort((a, b) => a - b); R.eta = Math.round(quantil(etas, 0.5)); R.p10 = Math.round(quantil(etas, 0.1)); R.p90 = Math.round(quantil(etas, 0.9)); }
      R.classe = etas.length >= 5 ? 'vem' : etas.length ? 'talvez' : R.classe || 'passa';
      return { ...c, rumo: R };
    });
  }
  // o núcleo que mais importa para cá: classe pela RUMO_ORDEM (núcleo sem vetor fica no fim), depois a chegada e a distância
  function rumoPrincipal(lista) {
    const ord = c => { const k = RUMO_ORDEM.indexOf(c.rumo && c.rumo.classe); return k < 0 ? 9 : k; };
    return (lista || []).slice().sort((a, b) => ord(a) - ord(b) || (a.rumo.eta ?? 1e9) - (b.rumo.eta ?? 1e9) || a.rumo.km - b.rumo.km)[0] || null;
  }

  /* ------------------- SINAIS DE CHUVA NASCENDO (só leitura) -------------------
     Para o robô gravar no nowcast/*.csv o que pode avisar de chuva que o radar ainda não mostra vindo (Fase 2 do
     PLANO, frente C1). Não muda nada do que o site mostra; não baixa nada (usa os quadros de Nowcast.radar).
     Entradas (opcionais): raios = { gerado (ms), de (ms, início do 1º arquivo do GLM), lista: [{ la, lo, t (ms) }] }
     (raios.json do robô); sat = satelite.json do robô (cru); topo = Narrativa.topoGrade(…) (temp.png); agora (ms).
     Devolve { coluna: número ou null } com as colunas de SINAIS (null = sem dado ou não se aplica).
       Movimento (para separar erro de direção, de velocidade e "eco novo"): dir_graus = de onde a chuva vem (graus,
         0 = norte, 90 = leste), pelo campo de movimento médio no ponto (o mesmo de vel_kmh e da frase de direção; os
         cenários giram ±15° e mudam ×0,85…1,15 em volta dele); vazio sem movimento. dist_km = distância do ponto ao
         centro da origem (N.origem: pixels ≥20 dBZ onde está agora a chuva que os cenários trazem na chegada…+30 min;
         já chovendo, 0…60 min); vazio se nenhum cenário traz chuva.
       Células (≥40 dBZ, as mesmas da tabela do site): "vindo" = a ≤60 km agora e a trajetória (movimento médio) passa a
         ≤15 km do ponto em até 3 h (cell.eta). Principal = a de maior dBZ (empate: a mais perto).
         cel_n vindo · cel_cresc quantas delas crescendo · cel_tend da principal (1 crescendo, 0 estável, −1 enfraquecendo)
         · cel_dbz · cel_ddbz (dBZ máx. agora − máx. a 6 px da posição de ~20 min atrás) · cel_darea (km² ≥40 dBZ num
         disco de 9 px, ~20 km, agora − antes) · cel_km (distância agora) · cel_aprox_km / cel_aprox_min (maior aproximação).
       Satélite (satelite.json): distância até a borda = distância ao centro − √(área/π) (≥0). cresc30/cresc50 =
         núcleos "crescendo" (topo ≤ −30 °C que esfriou ≥6 °C em 20 min) a ≤30/50 km; cresc_topo (°C, o mais frio) e
         cresc_esfriou (°C em 20 min, o maior) dos a ≤50 km; frio30/frio50 = áreas de topo ≤ −65 °C. Usa a lista
         `crescendo_pontos` (todos os núcleos a ≤100 km dos pontos do robô) quando existe: cresc_lim = 0. Senão, a
         `crescendo` (só os 200 mais frios da caixa): cresc_lim = topo (°C) do mais quente que ficou na lista cheia
         (núcleos mais quentes que isso podem faltar), ou 0 se a lista não encheu. sat_idade = min desde a imagem.
         topo_min30/topo_min50 = topo mais frio (°C) a ≤30/50 km lido do temp.png (não tem limite de lista). Tudo do satélite fica vazio com o ponto fora da caixa do satelite.json (lat −34…−16, lon −62…−42).
       Raios (GLM; janela contada a partir do "gerado" do raios.json): raios30/raios50 = nos últimos 15 min a ≤30/50 km;
         raios_r10 = últimos 10 min a ≤50 km; raios_a10 = de 10 a 20 min antes, a ≤50 km; raios_salto = r10 − a10 (raios
         em 10 min a mais que nos 10 min anteriores: >0 = atividade elétrica subindo). a10 e salto só com a janela de
         20 min inteira no arquivo (raios.json começa ≤20 min antes e não foi cortado no limite de 8000).
         raios_idade = min desde o "gerado".
       Eco fraco (quadro mais recente, disco de 20 km): eco_fraco20 = fração de pixels com 10–19 dBZ, eco_chuva20 = ≥20 dBZ;
         eco_dfraco / eco_dchuva = a mesma fração agora − no quadro de ~30 min atrás (25–35 min), sem deslocar
         (eco aparecendo ou sumindo em volta do ponto). */
  const SINAIS = ['dir_graus', 'dist_km', 'cel_n', 'cel_cresc', 'cel_tend', 'cel_dbz', 'cel_ddbz', 'cel_darea', 'cel_km', 'cel_aprox_km', 'cel_aprox_min',
    'sat_idade', 'cresc30', 'cresc50', 'cresc_topo', 'cresc_esfriou', 'cresc_lim', 'frio30', 'frio50', 'topo_min30', 'topo_min50',
    'raios_idade', 'raios30', 'raios50', 'raios_r10', 'raios_a10', 'raios_salto',
    'eco_fraco20', 'eco_chuva20', 'eco_dfraco', 'eco_dchuva'];
  /* Rumo das nuvens crescendo (rumo acima; colunas à parte, no fim do nowcast/*.csv, desde 06/12/2026). Núcleos de
     `crescendo_pontos` a ≤100 km do ponto; o vetor é o do site (campo do radar; sem ele, o.vento = ventoGuia).
       vem_fonte     radar | vento | vazio (sem vetor: nada de rumo)
       cresc_rumo    a classe do núcleo que mais importa (rumoPrincipal) entre os que contam: perto, vem, talvez, ou
                     parado/passa/afasta com a borda a ≤50 km; "nenhum" = nenhum conta; "sem_rumo" = conta, mas sem vetor
       cresc_vem     núcleos vem + perto · cresc_vem_min = 1ª chegada (perto = 0) · cresc_vem_km = borda dele agora
       cresc_talvez  núcleos talvez · cresc_vai50 = passa + afasta a ≤50 km · cresc_parado50 = parados a ≤50 km
                     (longe = chegaria perto só depois de 3 h: não entra no vai50; conta no cresc30_vem, como o parado)
       cresc30_vem   o cresc30 (mesma borda) sem os que passam de lado ou se afastam, mais os que vêm em ≤60 min de mais
                     longe: é o que a pNasceVem usa no lugar do cresc30. Sem vetor = cresc30. */
  const SINAIS_VEM = ['vem_fonte', 'cresc_rumo', 'cresc_vem', 'cresc_vem_min', 'cresc_vem_km', 'cresc_talvez', 'cresc_vai50', 'cresc_parado50', 'cresc30_vem'];
  const kmLL = (a, b, c, d) => 6371 * Math.hypot((d - b) * RAD * Math.cos((a + c) / 2 * RAD), (c - a) * RAD);
  const arred = (v, k) => v == null || !Number.isFinite(v) ? null : Math.round(v * k) / k;
  function sinais(N, o) {
    o = o || {}; const agora = o.agora || Date.now(), S = {};
    SINAIS.concat(SINAIS_VEM).forEach(k => { S[k] = null; });
    if (!N || !N.g) return S;
    const g = N.g, ll = g.toLL(g.cx, g.cy), lat = ll[0], lon = ll[1];
    // movimento: de onde vem (vetor em px/min; x para leste, y para o sul) e distância até a chuva que vem
    const v = N.aux && N.aux.vel;
    if (N.mv && v && Math.hypot(v[0], v[1]) > 1e-4) S.dir_graus = Math.round((Math.atan2(-v[0], v[1]) / RAD + 360) % 360);
    if (N.origem) S.dist_km = N.origem.km;
    // células vindo
    if (N.mv && N.aux) {
      const vem = N.aux.cells.filter(c => c.eta != null && c.km <= 60);
      S.cel_n = vem.length; S.cel_cresc = vem.filter(c => c.trend === 'crescendo').length;
      const c = vem.slice().sort((a, b) => b.dbz - a.dbz || a.km - b.km)[0];
      if (c) {
        S.cel_tend = c.trend === 'crescendo' ? 1 : c.trend === 'enfraquecendo' ? -1 : c.trend ? 0 : null;
        S.cel_dbz = c.dbz; S.cel_ddbz = c.dDbz; S.cel_darea = c.dAreaKm2; S.cel_km = c.km; S.cel_aprox_km = c.closest; S.cel_aprox_min = c.eta;
      }
    }
    // satélite
    const sat = o.sat, cx = sat && sat.caixa;
    if (sat && sat.tempo && cx && lat >= cx[0] && lat <= cx[2] && lon >= cx[1] && lon <= cx[3]) {
      S.sat_idade = Math.round((agora - Date.parse(sat.tempo)) / 60000);
      const borda = it => Math.max(0, kmLL(lat, lon, it.lat, it.lon) - Math.sqrt((it.area_km2 || 0) / Math.PI));
      if (sat.tempo_antigo && sat.tempo_antigo !== sat.tempo && Array.isArray(sat.crescendo)) {
        const todos = Array.isArray(sat.crescendo_pontos), L = todos ? sat.crescendo_pontos : sat.crescendo;
        const cr = L.map(it => ({ d: borda(it), it }));
        S.cresc30 = cr.filter(x => x.d <= 30).length; const c50 = cr.filter(x => x.d <= 50); S.cresc50 = c50.length;
        if (c50.length) { S.cresc_topo = Math.min.apply(null, c50.map(x => x.it.topo)); S.cresc_esfriou = Math.max.apply(null, c50.map(x => x.it.esfriou)); }
        S.cresc_lim = todos || L.length < 200 ? 0 : Math.max.apply(null, L.map(it => it.topo));
        // rumo: para onde cada núcleo anda e se passa por aqui
        S.vem_fonte = N.mv && N.aux && N.aux.campo ? 'radar' : o.vento ? 'vento' : null;
        const rv = rumo(L.filter(it => kmLL(lat, lon, it.lat, it.lon) <= 100), lat, lon, { N, vento: o.vento });
        const cls = k => rv.filter(c => c.rumo.classe === k), v = cls('vem'), pt = cls('perto');
        S.cresc_vem = v.length + pt.length; S.cresc_talvez = cls('talvez').length;
        S.cresc_vai50 = rv.filter(c => (c.rumo.classe === 'passa' || c.rumo.classe === 'afasta') && c.rumo.km <= 50).length;
        S.cresc_parado50 = rv.filter(c => c.rumo.classe === 'parado' && c.rumo.km <= 50).length;
        const p1 = pt.length ? pt.sort((a, b) => a.rumo.km - b.rumo.km)[0] : v.sort((a, b) => a.rumo.eta - b.rumo.eta)[0];
        if (p1) { S.cresc_vem_min = p1.rumo.classe === 'perto' ? 0 : p1.rumo.eta; S.cresc_vem_km = p1.rumo.km; }
        const contam = rv.filter(c => ['perto', 'vem', 'talvez'].includes(c.rumo.classe) || c.rumo.km <= 50);
        const pr = rumoPrincipal(contam);
        S.cresc_rumo = !pr ? 'nenhum' : pr.rumo.classe || 'sem_rumo';
        S.cresc30_vem = S.vem_fonte == null ? S.cresc30 : rv.filter(c => (borda(c) <= 30 && c.rumo.classe !== 'passa' && c.rumo.classe !== 'afasta') || (c.rumo.classe === 'vem' && c.rumo.eta <= 60)).length;
      }
      if (Array.isArray(sat.topos_frios)) { const fr = sat.topos_frios.map(borda); S.frio30 = fr.filter(d => d <= 30).length; S.frio50 = fr.filter(d => d <= 50).length; }
      const tp = o.topo; // temp.png (mesma caixa): só com o ponto dentro dela, senão o disco sai da imagem
      if (tp && Number.isFinite(tp.tempo)) { S.topo_min30 = arred(tp.min(lat, lon, 30), 10); S.topo_min50 = arred(tp.min(lat, lon, 50), 10); }
    }
    // raios
    const R = o.raios;
    if (R && Number.isFinite(R.gerado) && Array.isArray(R.lista)) {
      const ref = R.gerado, M = 60000, gl = 50 / 111, go = gl / Math.max(0.2, Math.cos(lat * RAD));
      let n30 = 0, n50 = 0, r10 = 0, a10 = 0;
      for (const r of R.lista) {
        const idade = ref - r.t; // "gerado" vem truncado no minuto: raios até 1 min depois dele contam como agora
        if (idade < -M || idade > 20 * M || Math.abs(r.la - lat) > gl || Math.abs(r.lo - lon) > go) continue;
        const d = kmLL(lat, lon, r.la, r.lo); if (d > 50) continue;
        if (idade <= 15 * M) { n50++; if (d <= 30) n30++; }
        if (idade <= 10 * M) r10++; else a10++;
      }
      const L = R.lista, ini = Number.isFinite(R.de) ? R.de : (L.length ? L[0].t : ref);
      const inteira = ini <= ref - 20 * M + M && (L.length < 8000 || L[0].t <= ref - 20 * M);
      S.raios_idade = Math.round((agora - ref) / M); S.raios30 = n30; S.raios50 = n50; S.raios_r10 = r10;
      if (inteira) { S.raios_a10 = a10; S.raios_salto = r10 - a10; }
    }
    // eco fraco perto (e há ~30 min, sem deslocar)
    const r20 = 20 / g.kmpx, fx = (F, x, y) => { const f10 = frac(F, x, y, r20, 10), f20 = frac(F, x, y, r20, 20); return [f10 - f20, f20]; };
    if (N.F0) {
      const a = fx(N.F0, g.cx, g.cy); S.eco_fraco20 = arred(a[0], 1000); S.eco_chuva20 = arred(a[1], 1000);
      const ant = N.aux && N.aux.ant30;
      if (ant && ant.F) { const b = fx(ant.F, g.cx, g.cy); S.eco_dfraco = arred(a[0] - b[0], 1000); S.eco_dchuva = arred(a[1] - b[1], 1000); }
    }
    return S;
  }

  /* ---------------------------- SATÉLITE ---------------------------- */
  const GIBS = 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/GOES-East_ABI_Band13_Clean_Infrared/default';
  let cmap = null;
  async function loadCmap() {
    if (cmap) return cmap;
    const t = await fetch('https://gibs.earthdata.nasa.gov/colormaps/v1.3/Clean_Longwave_Infrared_Window_Band.xml').then(r => r.text());
    const m = new Map(), list = [];
    for (const e of t.matchAll(/<ColorMapEntry rgb="(\d+),(\d+),(\d+)"[^>]*?value="\(([-\d.]+),([-\d.]+)\]"/g)) {
      const c = [+e[1], +e[2], +e[3]], v = (+e[4] + +e[5]) / 2; const k = (c[0] << 16) | (c[1] << 8) | c[2]; if (!m.has(k)) m.set(k, v); list.push([c, v]);
    }
    cmap = { m, list }; return cmap;
  }
  const scache = new Map();
  function px2bt(r, g, b) {
    const k = (r << 16) | (g << 8) | b; let v = cmap.m.get(k); if (v !== undefined) return v; v = scache.get(k); if (v !== undefined) return v;
    let best = NaN, bd = 1e9; for (const [c, val] of cmap.list) { const e = (c[0] - r) ** 2 + (c[1] - g) ** 2 + (c[2] - b) ** 2; if (e < bd) { bd = e; best = val; } }
    if (bd > 300) best = NaN; scache.set(k, best); return best;
  }
  const iso = ms => new Date(ms).toISOString().slice(0, 19) + 'Z';
  const satUrl = (t, x, y) => `${GIBS}/${iso(t)}/GoogleMapsCompatible_Level6/${Z}/${y}/${x}.png`;
  // Camadas para o mapa (modelo Leaflet; GIBS usa linha {y} antes de coluna {x}).
  const irTiles = t => `${GIBS}/${iso(t)}/GoogleMapsCompatible_Level6/{z}/{y}/{x}.png`;
  const geoTiles = t => `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/GOES-East_ABI_GeoColor/default/${iso(t)}/GoogleMapsCompatible_Level7/{z}/{y}/{x}.jpg`;
  // Paleta oficial do IR para desenhar a legenda: [[r,g,b], °C] em ordem de temperatura.
  async function irPalette() { await loadCmap(); return cmap.list.slice().sort((a, b) => a[1] - b[1]); }
  async function latestSatTime(g) {
    const base = Math.floor(Date.now() / 600000) * 600000;
    for (let m = 0; m <= 120; m += 10) { const t = base - m * 60000; if (await loadImg(satUrl(t, g.tx0 + 1, g.ty0 + 1))) return t; }
    return null;
  }
  async function satField(t, g) {
    const d = await mosaic((x, y) => satUrl(t, x, y), g); if (!d) return null;
    // Preto puro (0,0,0) não está na paleta (o mais perto é +55 °C): é quadro/tile sem dado que o GIBS manda
    // às vezes (06:00 UTC de 05/12 veio todo preto). Vira NaN; com mais da metade assim, o quadro não vale.
    const F = new Float32Array(W * W); let preto = 0;
    for (let p = 0, q = 0; p < F.length; p++, q += 4) {
      if (d[q + 3] < 20) { F[p] = NaN; continue; }
      if (d[q] === 0 && d[q + 1] === 0 && d[q + 2] === 0) { F[p] = NaN; preto++; continue; }
      F[p] = px2bt(d[q], d[q + 1], d[q + 2]);
    }
    return preto > F.length / 2 ? null : F;
  }
  async function satellite(lat, lon) {
    await loadCmap(); const g = geom(lat, lon); let t0 = await latestSatTime(g); if (!t0) throw new Error('satélite indisponível');
    let [A, B] = await Promise.all([satField(t0, g), satField(t0 - 20 * 60000, g)]);
    // quadro mais novo sem dado (preto): recua 10 min, uma vez
    if (!A) { t0 -= 10 * 60000; [A, B] = await Promise.all([satField(t0, g), satField(t0 - 20 * 60000, g)]); }
    if (!A) throw new Error('satélite indisponível');
    const X = g.cx, Y = g.cy, ga = (F, x, y) => { x = Math.round(x); y = Math.round(y); return x < 0 || y < 0 || x >= W || y >= W ? NaN : F[y * W + x]; };
    const minIn = (F, x, y, r) => { let m = Infinity; const R = Math.ceil(r); for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) if (i * i + j * j <= r * r) { const v = ga(F, x + i, y + j); if (v < m) m = v; } return m; };
    const here = ga(A, X, Y), min25 = minIn(A, X, Y, 25 / g.kmpx), min100 = minIn(A, X, Y, 100 / g.kmpx);
    // resfriamento: topo atual ≤ -30 °C e ≥ 6 °C mais frio que o mínimo de 20 min atrás num raio de ~13 km
    const out = [], seen = new Uint8Array(W * W), R = Math.round(150 / g.kmpx), rN = 6;
    const cool = new Uint8Array(W * W);
    if (B) for (let y = Math.round(Y) - R; y <= Math.round(Y) + R; y++) for (let x = Math.round(X) - R; x <= Math.round(X) + R; x++) {
      const v = ga(A, x, y); if (!(v <= -30)) continue; const old = minIn(B, x, y, rN); if (Number.isFinite(old) && old - v >= 6) cool[y * W + x] = 1;
    }
    for (let k = 0; k < cool.length; k++) if (cool[k] && !seen[k]) {
      const st = [k]; seen[k] = 1; let n = 0, sx = 0, sy = 0, mn = Infinity, dmx = 0;
      while (st.length) { const q = st.pop(), qx = q % W, qy = (q / W) | 0; n++; sx += qx; sy += qy; const v = A[q]; if (v < mn) mn = v; const d = minIn(B, qx, qy, rN) - v; if (d > dmx) dmx = d;
        for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const X2 = qx + a, Y2 = qy + b; if (X2 < 0 || Y2 < 0 || X2 >= W || Y2 >= W) continue; const kk = Y2 * W + X2; if (cool[kk] && !seen[kk]) { seen[kk] = 1; st.push(kk); } } }
      if (n < 3) continue; const ux = sx / n, uy = sy / n, rx = ux - X, ry = uy - Y; const [la, lo] = g.toLL(ux, uy);
      out.push({ lat: la, lon: lo, km: Math.round(Math.hypot(rx, ry) * g.kmpx), dir: compass(rx, -ry), bt: Math.round(mn), dbt: Math.round(dmx), areaKm2: Math.round(n * g.kmpx * g.kmpx) });
    }
    out.sort((a, b) => a.km - b.km);
    return { time: t0, age: Math.round((Date.now() - t0) / 60000), here, min25, min100, cooling: out.slice(0, 8), deep: min100 <= -65 };
  }

  /* ------------------- C2: CHANCE DE CHUVA SEM AVISO (só o robô, em sombra) -------------------
     p_nasce = chance de chover no ponto nos próximos 60 min quando o nowcast NÃO avisa (não chove e não há chegada
     em ≤60 min). S = sinais(N, …); nc = { chovendo, eta_min }: com aviso devolve null (não se aplica).
     Regra v0 (05/12/2026, uma noite de chuva fraca, 128 casos, 32 com chuva; BSS +0,2 em 3 réguas, mas UM dia só):
     eco perto = 10–19 dBZ em ≥20% do disco de 20 km ou algum pixel ≥20 dBZ; crescendo = fração de 10–19 dBZ subiu
     >5 pontos ou a de ≥20 dBZ subiu em ~30 min; satélite = núcleo de topo esfriando a ≤30 km da borda.
     pNasceLog = logística com os mesmos sinais, ajustada na mesma amostra. As duas só são gravadas e conferidas no
     placar (nowcast.nasce); o site só usa depois do aceite do PLANO (≥20 casos em ≥3 dias, BSS > 0, sem dobrar a FAR). */
  function semAviso(S, nc) {
    if (!S) return false;
    if (nc && (nc.chovendo || (nc.eta_min != null && nc.eta_min <= 60))) return false;
    return S.eco_fraco20 != null && S.eco_chuva20 != null; // sem quadro do radar: não se aplica
  }
  function pNasce(S, nc) {
    if (!semAviso(S, nc)) return null;
    if (!(S.eco_fraco20 >= 0.2 || S.eco_chuva20 > 0)) return 0.07;
    if (!((S.eco_dfraco || 0) > 0.05 || (S.eco_dchuva || 0) > 0)) return 0.25;
    return (S.cresc30 || 0) > 0 ? 0.60 : 0.33; // cresc30 vazio (fora da caixa do satélite) = 0
  }
  /* Variante em sombra (06/12/2026): igual à pNasce, mas a nuvem crescendo só conta se não estiver passando de lado nem
     indo embora (cresc30_vem no lugar do cresc30; ver SINAIS_VEM). Sem vetor, é igual à pNasce. */
  function pNasceVem(S, nc) {
    const p = pNasce(S, nc); if (p == null || S.cresc30_vem == null) return p;
    return p >= 0.33 ? ((S.cresc30_vem || 0) > 0 ? 0.60 : 0.33) : p;
  }
  function pNasceLogVem(S, nc) {
    if (S && S.cresc30_vem == null) return pNasceLog(S, nc);
    return pNasceLog(S && { ...S, cresc30: S.cresc30_vem }, nc);
  }
  function pNasceLog(S, nc) {
    if (!semAviso(S, nc)) return null;
    const z = -2.32 + 2.95 * S.eco_fraco20 + 0.90 * S.eco_chuva20 + 0.28 * Math.min(3, S.cresc30 || 0);
    return Math.round(1000 / (1 + Math.exp(-z))) / 1000;
  }

  const API = { radar, satellite, sinais, SINAIS, SINAIS_VEM, pNasce, pNasceLog, pNasceVem, pNasceLogVem, rumo, rumoPrincipal, ventoGuia, RUMO_V, rate, UB, compass, forca, FORCAS, satUrl, irTiles, geoTiles, irPalette, geom,
    _c3: { chegadaTendencia, chegadaConjunto, taxaCelula, ganhoCel, W } }; // _c3: só para o teste da sombra C3
  G.Nowcast = API;
})(globalThis);
