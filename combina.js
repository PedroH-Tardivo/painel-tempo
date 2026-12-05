/* combina.js — lista de modelos e a combinação "radar + ensembles" do painel.
   É o MESMO código no site (app.js) e no robô (robo/previsao.mjs, em Node), para a previsão
   registrada e verificada pelo robô ser exatamente a que o site mostra.
   Pesos e calibração vêm do placar.json do robô quando existem; senão, comportamento original
   (peso pela verificação das últimas 2 h contra o radar, sem calibração). */
(function (G) {
  'use strict';
  // [id, rótulo, família de ensemble correspondente, origem]. Origem: nada = Open-Meteo (pedido principal);
  // 1 = Open-Meteo em pedido à parte e opcional; 'inpe' = modelo brasileiro baixado pelo robô (inpe/wrf.json na branch dados).
  const DET = [['ecmwf_ifs', 'ECMWF 9 km', 'ECMWF'], ['ecmwf_aifs025_single', 'AIFS (IA)', 'AIFS'], ['gfs_seamless', 'GFS', 'GFS'], ['icon_seamless', 'ICON', 'ICON'],
    ['ukmo_seamless', 'UKMO', 'UKMO'], ['gem_seamless', 'GEM', 'GEM'], ['meteofrance_seamless', 'ARPEGE', null], ['jma_seamless', 'JMA', null],
    ['cma_grapes_global', 'CMA (China)', null, 1], ['ncep_aigfs025', 'AIGFS (IA)', null, 1],
    ['inpe_wrf', 'WRF 7 km (INPE)', null, 'inpe']];
  // [sufixo das chaves de membros, família]
  const ENSF = [['ecmwf_ifs025_ensemble', 'ECMWF'], ['ecmwf_aifs025_ensemble', 'AIFS'], ['ncep_gefs025', 'GFS'], ['icon_seamless_eps', 'ICON'], ['ukmo_global_ensemble_20km', 'UKMO'], ['gem_global_ensemble', 'GEM']];
  const ENS_MODELS = 'ecmwf_ifs025,ecmwf_aifs025,gfs025,icon_seamless,ukmo_global_ensemble_20km,gem_global_ensemble';
  const DET_VARS = 'precipitation,weather_code,cape,wind_gusts_10m,temperature_2m,dew_point_2m';
  const BANDAS = ['0-6', '6-12', '12-24'];
  const banda = h => h <= 6 ? '0-6' : h <= 12 ? '6-12' : '12-24';
  const ep = (t, off) => Date.parse(t + ':00Z') - off * 1000;
  const fix4 = v => Array.isArray(v) ? v.map(x => (+x).toFixed(4)).join(',') : (+v).toFixed(4);

  // URLs aceitam um ponto ou listas de pontos (Open-Meteo devolve uma lista nesse caso).
  const detUrl = (lat, lon, list) => `https://api.open-meteo.com/v1/forecast?latitude=${fix4(lat)}&longitude=${fix4(lon)}&timezone=auto&hourly=${DET_VARS}&models=${list.map(d => d[0]).join(',')}&past_hours=3&forecast_hours=25`;
  const ensUrl = (lat, lon) => `https://ensemble-api.open-meteo.com/v1/ensemble?latitude=${fix4(lat)}&longitude=${fix4(lon)}&timezone=auto&hourly=precipitation&models=${ENS_MODELS}&past_hours=3&forecast_hours=25`;

  // Junta a resposta dos modelos extras (pedido de um modelo só vem sem sufixo nas chaves).
  function mergeExtra(j, e, id) {
    if (!e || !e.hourly || !j || e.hourly.time.length !== j.hourly.time.length) return;
    for (const k in e.hourly) if (k !== 'time') j.hourly[k.endsWith('_' + id) ? k : k + '_' + id] = e.hourly[k];
  }
  const doOpenMeteo = d => !d[3], extraOM = d => d[3] === 1;

  /* Junta o WRF do INPE (série por hora gravada pelo robô) aos determinísticos de um ponto.
     Usa o ponto do robô mais perto (até 10 km); rodada com mais de 36 h fica de fora. */
  function juntaInpe(D, wrf, lat, lon, now) {
    if (!D || !wrf || !wrf.pontos || !Array.isArray(wrf.horas)) return null;
    if (!(now - Date.parse(String(wrf.rodada).replace('Z', ':00Z')) <= 36 * 3600e3)) return null;
    const km = (a, b, c, d) => { const R = Math.PI / 180, x = (d - b) * R * Math.cos((a + c) / 2 * R), y = (c - a) * R; return 6371 * Math.hypot(x, y); };
    let best = null, bd = 10;
    for (const [id, p] of Object.entries(wrf.pontos)) { const d = km(lat, lon, p.lat, p.lon); if (d <= bd) { bd = d; best = { id, ...p }; } }
    if (!best) return null;
    const pos = new Map(wrf.horas.map((t, k) => [Date.parse(t.replace('Z', ':00Z')), k]));
    const serie = a => D.T.map(t => { const k = pos.get(t); return k == null || !a ? null : a[k]; });
    D.h.precipitation_inpe_wrf = serie(best.mm); D.h.temperature_2m_inpe_wrf = serie(best.t2m); D.h.wind_gusts_10m_inpe_wrf = serie(best.rajada);
    return { ponto: best.id, nome: best.nome, km: bd, rodada: wrf.rodada };
  }

  const idxNow = (T, now) => { let i0 = 0; for (let i = 0; i < T.length; i++) if (T[i] <= now) i0 = i; return i0; };
  function parseDet(j, now) { const off = j.utc_offset_seconds || 0, T = j.hourly.time.map(t => ep(t, off)); return { h: j.hourly, T, i0: idxNow(T, now), elev: j.elevation, tz: j.timezone }; }
  function parseEns(j, now) {
    const off = j.utc_offset_seconds || 0, T = j.hourly.time.map(t => ep(t, off));
    const fam = ENSF.map(([suf, name]) => ({ name, mem: Object.keys(j.hourly).filter(k => k.startsWith('precipitation') && k.endsWith(suf)).map(k => j.hourly[k].map(v => v ?? 0)) })).filter(f => f.mem.length);
    return { T, i0: idxNow(T, now), fam };
  }

  /* Verificação rápida (últimas ~2 h) dos determinísticos contra a chuva estimada pelo radar num raio de 15 km. */
  function verify(N, D) {
    if (!N || !D) return null;
    const obs = N.obs.filter(o => o.area != null); if (obs.length < 4) return null;
    let oSum = 0; const iv = [];
    for (let k = 1; k < obs.length; k++) { const dt = (obs[k].time - obs[k - 1].time) / 60000; if (dt <= 0 || dt > 20) continue; oSum += (obs[k].area + obs[k - 1].area) / 2 * dt / 60; iv.push([obs[k].time, dt]); }
    const hourIdx = t => { for (let j = 0; j < D.T.length; j++) if (D.T[j] - 3600e3 < t && t <= D.T[j]) return j; return -1; };
    const rows = [];
    for (const [m, label, fam] of DET) {
      const a = D.h['precipitation_' + m]; if (!a) continue; let s = 0, okc = 0;
      for (const [t, dt] of iv) { const j = hourIdx(t); if (j >= 0 && a[j] != null) { s += a[j] * dt / 60; okc++; } }
      if (!okc) continue;
      const err = Math.abs(Math.log1p(s) - Math.log1p(oSum)), skill = Math.exp(-1.5 * err);
      const verdict = oSum >= .5 && s >= .5 ? 'acertou a chuva' : oSum < .5 && s < .5 ? 'acertou o seco' : oSum >= .5 ? 'não viu a chuva' : 'chuva que não veio';
      rows.push({ m, label, fam, mod: s, obs: oSum, skill, w: 0.5 + skill, verdict });
    }
    return { rows, obs: oSum, mins: Math.round(iv.reduce((s, x) => s + x[1], 0)) };
  }

  /* Peso de uma família de ensemble num prazo: placar (aprendido em semanas) > verificação das últimas 2 h > 1. */
  function pesoFamilia(placar, verif) {
    return (name, leadH) => {
      const p = placar && placar.pesos && placar.pesos[name], w = p && p[banda(leadH)];
      if (Number.isFinite(w)) return w;
      const r = verif && verif.rows.find(r => r.fam === name); return r ? r.w : 1;
    };
  }
  const fontePeso = placar => placar && placar.pesos && Object.keys(placar.pesos).length ? 'placar' : 'radar 2h';

  /* Calibração das probabilidades horárias pela tabela de confiabilidade do placar (só se o robô liberou).
     cal(p, prazoH): o placar pode desligar a calibração numa banda de prazo em que ela piorou o BSS
     (calibracao.bandas_off, ex. ['12-24']); sem prazo ou sem esse campo (placar antigo), aplica como sempre.
     cal.ativa(prazoH) diz se a correção vale naquele prazo (o robô grava isso em painel_cal). */
  function calibra(placar) {
    const c = placar && placar.calibracao;
    if (!c || !c.aplicar || !Array.isArray(c.pontos) || c.pontos.length < 2) { const id = p => p; id.ativa = () => false; return id; }
    const P = [[0, 0], ...c.pontos.map(x => [x.prevista, x.corrigida]).sort((a, b) => a[0] - b[0]), [1, 1]];
    const off = Array.isArray(c.bandas_off) ? c.bandas_off : [], ativa = h => h == null || off.indexOf(banda(h)) < 0;
    const f = (p, h) => { if (!Number.isFinite(p) || !ativa(h)) return p; for (let i = 1; i < P.length; i++) if (p <= P[i][0]) { const [x0, y0] = P[i - 1], [x1, y1] = P[i]; return x1 > x0 ? y0 + (y1 - y0) * (p - x0) / (x1 - x0) : y1; } return p; };
    f.ativa = ativa; return f;
  }

  function wquant(items, q) { const s = items.filter(x => x.w > 0).sort((a, b) => a.v - b.v), tot = s.reduce((a, b) => a + b.w, 0); let acc = 0; for (const x of s) { acc += x.w; if (acc >= q * tot) return x.v; } return s.length ? s[s.length - 1].v : 0; }

  /* Combinação: radar projetado nas primeiras horas (peso exp(−prazo/120 min)), depois ensembles ponderados por família.
     rate = Nowcast.rate (dBZ → mm/h). peso(nome, prazoH) e cal(p) vêm de pesoFamilia/calibra. */
  function blend(E, N, peso, cal, rate) {
    if (!E) return null; peso = peso || (() => 1); cal = cal || (p => p);
    const famsAt = h => E.fam.map(f => ({ ...f, w: peso(f.name, h) }));
    const hours = [];
    for (let h = 1; h <= 24; h++) {
      const j = E.i0 + h; if (j >= E.T.length) break;
      const fams = famsAt(h), end = E.T[j], start = end - 3600e3; let sw = 0, sp = 0; const items = [];
      for (const f of fams) { const n = f.mem.length; const p = f.mem.filter(m => m[j] >= .2).length / n; sp += p * f.w; sw += f.w; for (const m of f.mem) items.push({ v: m[j], w: f.w / n }); }
      const pe = sp / sw, med = wquant(items, .5), p90 = wquant(items, .9);
      let pn = null, rn = null, w = 0;
      if (N && N.mv) { const pts = N.series.filter(s => s.p != null && N.time + s.t * 60000 > start && N.time + s.t * 60000 <= end);
        if (pts.length) { pn = Math.max(...pts.map(s => s.p)); rn = pts.reduce((a, s) => a + s.rate, 0) / pts.length * Math.min(1, pts.length * 5 / 60); const lead = ((start + end) / 2 - N.time) / 60000; w = Math.exp(-Math.max(0, lead) / 120); } }
      else if (N && h === 1) { pn = N.raining ? 1 : 0; w = 0.5; rn = N.raining ? rate(N.series[0].dbz) : 0; }
      const pb = w * (pn ?? 0) + (1 - w) * pe;
      hours.push({ h, start, end, pe, pn, w, pb, p: cal(pb, h), mm: w * (rn ?? 0) + (1 - w) * med, p90, med });
    }
    const win = k => {
      const fams = famsAt(k); let sw = 0, sp = 0; const j0 = E.i0 + 1, j1 = E.i0 + k;
      for (const f of fams) { const p = f.mem.filter(m => m.slice(j0, j1 + 1).some(v => v >= .2)).length / f.mem.length; sp += p * f.w; sw += f.w; }
      const pe = sp / sw; let pn = null, w = 0;
      if (N && N.mv) { const pts = N.series.filter(s => s.p != null && s.t <= k * 60); if (pts.length) pn = Math.max(...pts.map(s => s.p)); w = hours.slice(0, k).reduce((a, x) => a + x.w, 0) / k; }
      // a chance do radar não pode ser menor que a fração dos cenários de chegada que trazem chuva no período
      // (senão o topo dizia "chuva em 1h" e "próxima 1h: 26%" ao mesmo tempo)
      if (N && N.etaEns && N.etaEns.ate && !N.raining) pn = Math.max(pn ?? 0, N.etaEns.ate(k * 60 + (N.age || 0)));
      let p = w * (pn ?? 0) + (1 - w) * pe; if (k === 1) p = cal(p, 1); if (N && N.raining) p = Math.max(p, .97); return p;
    };
    const heavy = (() => { let sw = 0, sp = 0; for (const f of famsAt(12)) { const p = f.mem.filter(m => m.slice(E.i0 + 1, E.i0 + 13).reduce((a, b) => a + b, 0) >= 20).length / f.mem.length; sp += p * f.w; sw += f.w; } return sp / sw; })();
    const famTab = famsAt(3).map(f => { const P = (a, b) => f.mem.filter(m => m.slice(E.i0 + a, E.i0 + b + 1).some(v => v >= .2)).length / f.mem.length; const tot = f.mem.map(m => m.slice(E.i0 + 1, E.i0 + 25).reduce((a, b) => a + b, 0)).sort((a, b) => a - b);
      return { name: f.name, n: f.mem.length, w: f.w, p03: P(1, 3), p36: P(4, 6), p612: P(7, 12), p1224: P(13, 24), med24: tot[Math.floor(tot.length / 2)] }; });
    return { hours, p1: win(1), p3: win(3), p6: win(6), p12: win(12), heavy, famTab };
  }

  /* ---------- Frente D do PLANO (MODO SOMBRA: o robô grava e o placar confere; o site ainda não usa) ----------
     Variantes da chance hora a hora, calculadas em cima do resultado do blend (que NÃO muda):
     - radar: a chance do radar na hora, antes da mistura (pn do blend; null sem radar);
     - ens: a média ponderada das famílias de ensemble (pe do blend), antes da mistura;
     - d1: peso do radar aprendido por prazo (placar.combinacao.w_radar[prazo], publicado pelo verifica.py) no lugar de
       exp(−prazo/120 min); prazo sem peso aprendido usa o peso de sempre; placar sem combinacao.w_radar = null;
     - d2: só as D2_K melhores famílias na banda de prazo (BSS de 30 dias do placar.fontes, com ≥D2_MIN_N casos),
       média com os mesmos pesos por família e o mesmo peso do radar; menos de 2 famílias qualificadas = null.
     Tudo ANTES da calibração (comparar com painel_pb): a tabela de calibração foi ajustada no painel_pb e não vale
     para outra combinação; se uma variante ganhar, a calibração é refeita em cima dela. */
  const D2_K = 3, D2_MIN_N = 100;
  function wRadarAprendido(placar) {
    const w = placar && placar.combinacao && placar.combinacao.w_radar;
    return w && typeof w === 'object' && Object.keys(w).length ? w : null; // {} = nenhum prazo com amostra ainda
  }
  function melhoresFamilias(placar, b, k) {
    const F = placar && Array.isArray(placar.fontes) ? placar.fontes : null; if (!F) return null;
    const m = f => f['30d'] && f['30d'][b];
    const fs = F.filter(f => f.tipo === 'ens' && m(f) && Number.isFinite(m(f).bss) && m(f).n >= D2_MIN_N)
      .sort((x, y) => m(y).bss - m(x).bss).slice(0, k || D2_K).map(f => String(f.id).replace(/^ens_/, ''));
    return fs.length >= 2 ? fs : null;
  }
  function variantes(B, E, peso, placar) {
    if (!B || !E) return [];
    peso = peso || (() => 1);
    const wr = wRadarAprendido(placar), top = {};
    for (const b of BANDAS) top[b] = melhoresFamilias(placar, b);
    return B.hours.map(x => {
      const j = E.i0 + x.h, r = Number.isFinite(x.pn) ? x.pn : null;
      let d1 = null;
      if (wr) { const a = +wr[x.h], w = Number.isFinite(a) ? Math.min(1, Math.max(0, a)) : x.w; d1 = r == null ? x.pe : w * r + (1 - w) * x.pe; }
      let d2 = null; const fs = top[banda(x.h)];
      if (fs) {
        let sw = 0, sp = 0;
        for (const f of E.fam) if (fs.indexOf(f.name) >= 0) { const w = peso(f.name, x.h); sp += w * f.mem.filter(m => m[j] >= .2).length / f.mem.length; sw += w; }
        if (sw > 0) d2 = x.w * (r ?? 0) + (1 - x.w) * sp / sw;
      }
      return { h: x.h, end: x.end, radar: r, ens: x.pe, w: x.w, d1, d2, d2Fams: fs };
    });
  }

  G.Combina = { DET, ENSF, BANDAS, banda, detUrl, ensUrl, doOpenMeteo, extraOM, mergeExtra, juntaInpe, parseDet, parseEns, verify, pesoFamilia, fontePeso, calibra, blend,
    D2_K, D2_MIN_N, wRadarAprendido, melhoresFamilias, variantes };
})(globalThis);
