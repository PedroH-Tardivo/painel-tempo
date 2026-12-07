/* app.js — orquestra dados, cálculos e interface do painel. */
{
'use strict';
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = v => { const n = parseFloat(v); return Number.isFinite(n) ? n : null; };
const f1 = v => v == null || !Number.isFinite(v) ? '—' : (Math.round(v * 10) / 10).toLocaleString('pt-BR');
const f0 = v => v == null || !Number.isFinite(v) ? '—' : Math.round(v).toLocaleString('pt-BR');
const pct = p => p == null || !Number.isFinite(p) ? '—' : Math.round(p * 100) + '%';
const fx2 = w => '×' + w.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); // pesos: ×1,36
const tier = p => p == null ? ['—', 'mut'] : p < .15 ? ['improvável', 't0'] : p < .4 ? ['possível', 't1'] : p < .7 ? ['provável', 't2'] : ['muito provável', 't3'];
const intens = d => d >= 55 ? 'muito forte, provável granizo' : d >= 45 ? 'forte' : d >= 35 ? 'moderada a forte' : d >= 28 ? 'moderada' : d >= 20 ? 'fraca' : 'garoa';
const KT = 1.94384;
const COMP = ['N', 'NE', 'L', 'SE', 'S', 'SO', 'O', 'NO'];
const opp = d => COMP[(COMP.indexOf(d) + 4) % 8];
const DEF = { lat: -24.0458, lon: -52.3831, name: 'Campo Mourão', admin1: 'Paraná', cc: 'BR', geo: '4104303' };
const S = { status: {}, tz: 'America/Sao_Paulo', cacheLev: {} };

/* ---------------- local ---------------- */
function loadLoc() {
  const q = new URLSearchParams(location.search);
  const num = v => v == null ? NaN : +String(v).trim().replace(',', '.'); // aceita vírgula decimal (-24,04)
  const la = num(q.get('lat')), lo = num(q.get('lon'));
  if (Number.isFinite(la) && Number.isFinite(lo) && Math.abs(la) <= 90 && Math.abs(lo) <= 180) return { lat: la, lon: lo, name: q.get('nome') || 'Local escolhido', admin1: q.get('uf') || '', cc: q.get('cc') || 'BR', geo: q.get('geo') || null };
  try { const l = JSON.parse(localStorage.getItem('loc')); if (l && Number.isFinite(l.lat)) return l; } catch (e) {}
  return { ...DEF };
}
let LOC = loadLoc();
function saveLoc(l) {
  const mudou = !LOC || Math.abs(LOC.lat - l.lat) > 1e-4 || Math.abs(LOC.lon - l.lon) > 1e-4;
  LOC = l;
  if (mudou && typeof S !== 'undefined') { // nada do local anterior pode aparecer como se fosse deste (fonte que falhar fica vazia)
    for (const k of ['det', 'ens', 'wrf', 'stations', 'radar', 'sat', 'sev', 'blend', 'alerts', 'pluv', 'pluvPts']) S[k] = null;
    S.cacheLev = {}; S.levP = {}; S.wasRaining = undefined; S.tz = 'America/Sao_Paulo';
  }
  try { localStorage.setItem('loc', JSON.stringify(l)); } catch (e) {}
  const q = new URLSearchParams({ lat: l.lat.toFixed(4), lon: l.lon.toFixed(4), nome: l.name }); if (l.geo) q.set('geo', l.geo); if (l.admin1) q.set('uf', l.admin1);
  try { history.replaceState(null, '', '?' + q.toString() + location.hash); } catch (e) {}
}

/* ---------------- utilidades ---------------- */
const fmtT = ms => new Date(ms).toLocaleTimeString('pt-BR', { timeZone: S.tz, hour: '2-digit', minute: '2-digit' });
// "07:00" sozinho é ambíguo quando a hora é de amanhã (a chance olha 24 h à frente)
const diaTz = ms => new Date(ms).toLocaleDateString('pt-BR', { timeZone: S.tz });
const fmtTd = ms => fmtT(ms) + (diaTz(ms) !== diaTz(Date.now()) ? ' de amanhã' : '');
// Chegada da chuva: minutos arredondados (5 min até 1 h, 10 min depois) — o minuto exato seria precisão falsa.
const emQuanto = Narrativa.emQuanto;
const faixaChegada = N => N.etaEns && N.etaEns.p10 != null && N.etaEns.p90 - N.etaEns.p10 >= 10 ? `entre ${fmtT(N.time + N.etaEns.p10 * 60000)} e ${fmtT(N.time + N.etaEns.p90 * 60000)}` : null;
/* Frases do Resumo: regras em narrativa.js (iguais no site e no robô). Aqui só o que o gráfico usa. */
const forcaNome = d => Nowcast.FORCAS[Nowcast.forca(d)] + (d >= 55 ? ' (pode ter granizo)' : '');
const GRAU = { medido: 'medido', radar: 'visto no radar', previsao: 'previsão do radar' };
const narra = () => { const N = S.radar; if (!N) return null;
  return Narrativa.avalia({ N, raios: S.raios, topo: S.prod && S.prod.topo, estacoes: (S.stations || []).concat(S.pluvPts || []), agora: Date.now() }); };
// Gráfico do Resumo: intensidade no ponto, 1 h medida pelo radar + 2 h previstas (mediana dos 36 cenários).
const COR_FORCA = ['transparent', '#7cc8ff', '#2f8fff', '#ffb000', '#ff3b3b'];
function renderGrafico(N) {
  const el = $('rgraf'); if (!el) return;
  const fut = N && N.mv && N.cen ? N.cen.serie.filter(s => s.t <= 120) : null;
  const temChuva = fut && (N.raining || N.eta != null || fut.some(s => s.dbz >= 20));
  if (!temChuva) { el.hidden = true; el.innerHTML = ''; return; }
  el.hidden = false; // a largura do desenho acompanha a da tela, para o texto não ficar minúsculo no celular
  const W = Math.round(Math.max(300, Math.min(720, (el.clientWidth || 600) - 26))), estreito = W < 480;
  const past = N.obs.filter(o => N.time - o.time <= 60 * 60000 && o.time < N.time), H = 150, x0 = 4, x1 = W - 4, top = 10, base = 118;
  const X = ms => x0 + (ms - (N.time - 60 * 60000)) / (180 * 60000) * (x1 - x0), Y = d => base - Math.max(0, Math.min(55, d) - 12) / 43 * (base - top);
  const bar = (t0, t1, d, op, tip) => d >= 20 ? `<rect x="${X(t0).toFixed(1)}" y="${Y(d).toFixed(1)}" width="${Math.max(1, X(t1) - X(t0) - 1).toFixed(1)}" height="${(base - Y(d)).toFixed(1)}" rx="2" fill="${COR_FORCA[Nowcast.forca(d)]}" opacity="${op}"><title>${tip}</title></rect>` : '';
  const tip = (ms, d, r, prev) => `${fmtT(ms)}: ${d >= 20 ? `chuva ${forcaNome(d)}, ~${f1(r)} mm/h` : 'sem chuva'} (${prev ? 'previsão' : 'medido'})`;
  let g = '';
  const niveis = [[20, 'fraca'], [30, 'moderada'], [40, 'forte'], [50, 'muito forte']];
  for (const [d] of niveis) g += `<line x1="${x0}" x2="${x1}" y1="${Y(d)}" y2="${Y(d)}" stroke="#1f303d" stroke-dasharray="3 4"/>`;
  // quadros medidos (de 10 em 10 min) centrados na hora do quadro; o atual vai até a linha "agora"
  for (const o of past) g += bar(o.time - 5 * 60000, o.time + 5 * 60000, o.dbz2 ?? -1, 1, tip(o.time, o.dbz2 ?? -1, o.rate, false));
  g += bar(N.time - 5 * 60000, N.time, N.series[0].dbz, 1, tip(N.time, N.series[0].dbz, N.series[0].rate, false));
  for (const s of fut) if (s.t > 0) g += bar(N.time + (s.t - 5) * 60000, N.time + s.t * 60000, s.dbz, s.t <= 60 ? .9 : .45, tip(N.time + s.t * 60000, s.dbz, s.rate, true));
  for (const [d, nome] of niveis) g += `<text x="${x0 + 2}" y="${Y(d) - 3}" fill="#8aa2b2" font-size="11" paint-order="stroke" stroke="#0b1620" stroke-width="3">${nome}</text>`;
  const xa = X(N.time); g += `<line x1="${xa}" x2="${xa}" y1="${top - 6}" y2="${base}" stroke="#fff" stroke-width="1.5"/><text x="${xa + 4}" y="${top + 2}" fill="#fff" font-size="11" font-weight="700">${estreito ? 'agora' : 'radar das ' + fmtT(N.time)}</text>`;
  const xr = X(N.time + 60 * 60000); g += `<text x="${xr + 4}" y="${top + 2}" fill="#8aa2b2" font-size="11">${estreito ? 'menos certeza' : 'depois de 1 h: menos certeza'}</text><line x1="${xr}" x2="${xr}" y1="${top - 6}" y2="${base}" stroke="#8aa2b2" stroke-dasharray="2 3"/>`;
  for (let m = -60; m <= 120; m += 30) g += `<text x="${X(N.time + m * 60000)}" y="${H - 14}" fill="#8aa2b2" font-size="12" text-anchor="${m === -60 ? 'start' : m === 120 ? 'end' : 'middle'}">${fmtT(N.time + m * 60000)}</text>`;
  el.innerHTML = `<h3 class="rh3 tit">Força da chuva aqui: última hora e próximas 2 horas ${qbtn('ex-rgraf', 'Explicação do gráfico da força da chuva')}</h3>`
    + explica('ex-rgraf', `<p class="mut xs" style="margin:0">À esquerda da linha branca: medido pelo radar. À direita: previsão pelo movimento da chuva (o que está no meio de 36 cenários). O radar não vê chuva nascendo nem morrendo. <a class="comolink" href="#como-frases">como?</a></p>`)
    + `<svg viewBox="0 0 ${W} ${H - 4}" role="img" aria-label="Gráfico da força da chuva no ponto, medida na última hora e prevista para as próximas 2 horas">${g}</svg>`;
}
const fmtHH = ms => new Date(ms).toLocaleTimeString('pt-BR', { timeZone: S.tz, hour: '2-digit' }).slice(0, 2) + 'h';
const ep = (t, off) => Date.parse(t + ':00Z') - off * 1000;
async function getJ(url, ms = 25000, tries = 2) {
  const c = new AbortController(), to = setTimeout(() => c.abort(), ms);
  try { const r = await fetch(url, { cache: 'no-store', signal: c.signal }); if (!r.ok) { const e = new Error('HTTP ' + r.status); e.http = r.status; throw e; } return await r.json(); }
  catch (e) { // falha de rede ou 5xx/429: tenta mais uma vez após 2 s (o Open-Meteo às vezes oscila)
    if (tries > 1 && !(e.http && e.http < 500 && e.http !== 429)) { clearTimeout(to); await new Promise(r => setTimeout(r, 2000)); return getJ(url, ms, tries - 1); }
    throw e;
  }
  finally { clearTimeout(to); }
}
function setStatus(k, ok, note, time) { S.status[k] = { ok, note, time: time ?? Date.now() }; }
const normName = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const kmBetween = (a, b, c, d) => { const R = Math.PI / 180, x = (d - b) * R * Math.cos((a + c) / 2 * R), y = (c - a) * R; return 6371 * Math.hypot(x, y); };
// O robô só verifica Campo Mourão, as estações do INMET até 150 km e as cidades com pluviômetro do CEMADEN até 200 km (robo/pontos.py). Longe disso, o placar não vale para o local escolhido.
const ROBO = { lat: -24.0458, lon: -52.3831, nome: 'Campo Mourão', raio: 300 };
const roboKm = () => kmBetween(LOC.lat, LOC.lon, ROBO.lat, ROBO.lon);
const placarAqui = () => roboKm() <= ROBO.raio ? S.placar : null;
// Caixa do satélite e dos raios do robô (robo/satelite.py: lat −34…−16, lon −62…−42; raios com 2° de folga).
const naCaixaRobo = () => LOC.lat >= -36 && LOC.lat <= -14 && LOC.lon >= -64 && LOC.lon <= -40;
const dirTo = (a, b, c, d) => { const R = Math.PI / 180, e = (d - b) * Math.cos((a + c) / 2 * R), n = c - a; return COMP[Math.round(((Math.atan2(e, n) / R) + 360) % 360 / 45) % 8]; };
/* Satélite da NASA: às vezes o GIBS devolve um quadro todo preto (imagem que faltou), que a paleta lê como +56 °C. Aí o
   quadro de 20 min antes parece "quente" e toda nuvem fria vira "crescendo rápido" (esfriou 100 °C ou mais). Um topo
   de verdade não esfria mais de ~30 °C em 20 min: núcleos acima de 40 °C são descartados aqui (a correção de raiz
   — tratar o quadro preto como sem dado — é no nowcast.js). */
/* Rumo das nuvens crescendo (Nowcast.rumo): para onde cada núcleo anda e se passa por aqui. Vetor = movimento da chuva no
   radar; sem chuva no radar da região, o vento médio de 850/700/500/300 hPa do GFS (o mesmo pedido da sondagem). */
const NOME_DIR = { N: 'norte', NE: 'nordeste', L: 'leste', SE: 'sudeste', S: 'sul', SO: 'sudoeste', O: 'oeste', NO: 'noroeste' };
function ventoSite() {
  const L = S.cacheLev.gfs || S.cacheLev.ecmwf; if (!L || !L.T || !L.T.length) return null;
  let i = 0; for (let k = 1; k < L.T.length; k++) if (Math.abs(L.T[k] - Date.now()) < Math.abs(L.T[i] - Date.now())) i = k;
  const v = Nowcast.ventoGuia([850, 700, 500, 300].map(p => [(L.h['wind_speed_' + p + 'hPa'] || [])[i] * 3.6, (L.h['wind_direction_' + p + 'hPa'] || [])[i]]));
  return v && { ...v, modelo: L === S.cacheLev.gfs ? 'GFS' : 'ECMWF' };
}
const comRumo = lista => Nowcast.rumo(lista || [], LOC.lat, LOC.lon, { N: S.radar, vento: ventoSite() });
// hora em que a borda chega a 15 km (o núcleo está onde estava na imagem do satélite, t0)
const rumoHora = (r, t0) => t0 + r.eta * 60000; // r.eta = minuto da chegada aqui (borda no ponto ou maior aproximação)
function rumoCurto(r, t0) {
  if (!r || !r.classe) return '—';
  if (r.classe === 'perto') return 'já está perto';
  if (r.classe === 'vem') return rumoHora(r, t0) <= Date.now() ? 'vem: deve estar chegando' : `vem: ~${fmtT(rumoHora(r, t0))}`;
  if (r.classe === 'talvez') return `talvez (${Math.round(r.pVem * 9)} de 9), ~${fmtT(rumoHora(r, t0))}`;
  if (r.classe === 'parado') return 'quase parada';
  if (r.classe === 'passa') return `passa a ${r.passa} km ao ${r.lado}`;
  if (r.classe === 'longe') return 'longe (mais de 3 h)';
  return 'se afastando';
}
const rumoFonte = (r, vs) => !r || !r.fonte ? '' : r.fonte === 'radar' ? 'Deslocamento pelo movimento da chuva no radar' : `Deslocamento pelo vento médio entre ~1,5 e 9 km de altura (modelo ${vs && vs.modelo || 'GFS'}), porque não há chuva no radar da região para medir`;
// frequência conferida no placar (nowcast.cresc_rumo), só com ≥30 casos em ≥3 dias
function rumoPlacar(classe) {
  const R = S.placar && S.placar.nowcast && S.placar.nowcast.cresc_rumo, k = classe === 'passa' || classe === 'afasta' ? 'vai' : classe;
  const m = R && R.sem_aviso && R.sem_aviso[k];
  return m && m.casos >= 30 && m.dias >= 3 && m.freq_2h != null ? m : null;
}
const satLimpo = s => { if (s && s.cooling) { const n = s.cooling.length; s.cooling = s.cooling.filter(c => c.dbt <= 40); s.descartados = n - s.cooling.length; } return s; };
const cache = (k, ttlMs, fn) => async () => { try { const c = JSON.parse(localStorage.getItem(k)); if (c && Date.now() - c.t < ttlMs) return c.v; } catch (e) {} const v = await fn(); try { localStorage.setItem(k, JSON.stringify({ t: Date.now(), v })); } catch (e) {} return v; };

/* ---------------- definições de modelos ---------------- */
const { DET, ENSF } = Combina; // lista de modelos e combinação ficam em combina.js (iguais no site e no robô)
const LEV_GFS = [1000, 975, 950, 925, 900, 850, 800, 750, 700, 650, 600, 550, 500, 450, 400, 350, 300, 250, 200, 150, 100];
const LEV_EC = [1000, 925, 850, 700, 600, 500, 400, 300, 250, 200, 150, 100];
const ll = () => `latitude=${LOC.lat.toFixed(4)}&longitude=${LOC.lon.toFixed(4)}&timezone=auto`;

async function loadDet() {
  const extra = DET.filter(Combina.extraOM);
  // Modelos extras (passo de 3–6 h, às vezes lentos) vão em pedidos à parte: se falharem, os principais seguem.
  // O WRF do INPE (modelo brasileiro) vem do robô: só existe nos pontos dele (Campo Mourão, estações e cidades até 200 km).
  const [j, wrf, ...ex] = await Promise.all([getJ(Combina.detUrl(LOC.lat, LOC.lon, DET.filter(Combina.doOpenMeteo)), 40000),
    getJ(DADOS + 'inpe/wrf.json?t=' + Math.floor(Date.now() / 300000), 20000, 1).catch(() => null),
    ...extra.map(d => getJ(Combina.detUrl(LOC.lat, LOC.lon, [d]), 40000).catch(() => null))]);
  ex.forEach((e, k) => Combina.mergeExtra(j, e, extra[k][0]));
  S.tz = j.timezone || S.tz; S.det = Combina.parseDet(j, Date.now()); S.detEm = Date.now();
  S.wrf = Combina.juntaInpe(S.det, wrf, LOC.lat, LOC.lon, Date.now());
  const n = DET.filter(([m]) => (S.det.h['precipitation_' + m] || []).some(v => v != null)).length;
  setStatus('Modelos determinísticos', true, `${n} de ${DET.length} modelos · WRF do INPE: ${S.wrf ? `rodada das ${S.wrf.rodada.slice(11, 13)} UTC de ${S.wrf.rodada.slice(8, 10)}/${S.wrf.rodada.slice(5, 7)}` + (S.wrf.km > 1 ? ` (ponto ${S.wrf.nome}, ${f0(S.wrf.km)} km)` : '') : wrf ? 'só a até 10 km dos pontos do robô' : 'sem dado'}`);
}
async function loadEns() {
  const j = await getJ(Combina.ensUrl(LOC.lat, LOC.lon)); S.tz = j.timezone || S.tz;
  S.ens = Combina.parseEns(j, Date.now()); S.ensEm = Date.now();
  setStatus('Ensembles', true, S.ens.fam.map(f => f.name + ' ' + f.mem.length).join(' · '));
}
// Placar do robô (GitHub Actions): pesos por família/prazo, calibração e métricas. Sem ele, o painel usa o comportamento original.
const DADOS = (() => { const q = new URLSearchParams(location.search).get('dados'); // ?dados=caminho/local/ para testes (só caminho relativo)
  return q && /^[\w./-]+\/$/.test(q) && !q.includes('..') ? q : 'https://raw.githubusercontent.com/PedroH-Tardivo/painel-tempo/dados/'; })();
// Produtos do robô a cada ~10 min: GOES-19 banda 13 processado (direto da NOAA) e raios do GLM.
const PROD = 'https://raw.githubusercontent.com/PedroH-Tardivo/painel-tempo/produtos/';
async function loadProdutos() {
  const v = Math.floor(Date.now() / 60000);
  const [sat, ra] = await Promise.allSettled([getJ(PROD + 'satelite.json?t=' + v, 20000, 1), getJ(PROD + 'raios.json?t=' + v, 25000, 1)]);
  const topoAntes = S.prod && S.prod.topo; // a grade do topo só é lida de novo quando a imagem muda
  S.prod = { sat: sat.status === 'fulfilled' && sat.value.tempo ? sat.value : null, v };
  if (S.prod.sat) {
    const t = Date.parse(S.prod.sat.tempo); S.prod.sat.t = t;
    const ger = Date.parse(S.prod.sat.gerado);
    setStatus('Satélite do robô (GOES-19 direto da NOAA)', Date.now() - t < 90 * 60000, `imagem de ${Math.round((Date.now() - t) / 60000)} min atrás` + (Number.isFinite(ger) ? ` (robô rodou às ${fmtT(ger)})` : ''), t);
    S.prod.topo = topoAntes && topoAntes.tempo === t ? topoAntes : await topoGrade(S.prod.sat).catch(() => null);
    S.prod.topoAqui = S.prod.topo ? S.prod.topo.em(LOC.lat, LOC.lon) : null;
  } else setStatus('Satélite do robô (GOES-19 direto da NOAA)', false, sat.status === 'fulfilled' ? (sat.value.erro_satelite || 'sem imagem') : String(sat.reason));
  if (!naCaixaRobo()) { S.raios = null; setStatus('Raios (GOES-19 GLM)', true, 'não se aplica: o local escolhido fica fora da área do robô (Sul, SP, MS, sul de MG e GO)'); }
  else if (ra.status === 'fulfilled') {
    const agoraS = Date.now() / 1000, lst = (ra.value.raios || []).filter(r => agoraS - r[2] <= 1800);
    const perto = lst.map(r => ({ la: r[0], lo: r[1], t: r[2] * 1000, d: kmBetween(LOC.lat, LOC.lon, r[0], r[1]) })).filter(r => r.d <= 400);
    const r15 = perto.filter(r => Date.now() - r.t <= 15 * 60000).sort((a, b) => a.d - b.d);
    S.raios = { lista: perto, n50: perto.filter(r => r.d <= 50).length, perto15: r15[0] || null, maisPerto: perto.slice().sort((a, b) => a.d - b.d)[0] || null, gerado: Date.parse(ra.value.gerado) };
    setStatus('Raios (GOES-19 GLM)', Date.now() - S.raios.gerado < 60 * 60000, `${S.raios.n50} raio(s) a até 50 km em 30 min`, S.raios.gerado);
  } else { S.raios = null; setStatus('Raios (GOES-19 GLM)', false, String(ra.reason)); }
}
// Temperatura do topo da nuvem (temp.png do robô, °C = valor/1,5 − 110), lida inteira uma vez por imagem: o Resumo
// procura o topo mais frio perto da chuva que vem (narrativa.js), não só no ponto.
function topoGrade(sat) {
  return new Promise((res, rej) => {
    const im = new Image(); im.crossOrigin = 'anonymous';
    im.onload = () => { try {
      const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(im, 0, 0);
      res(Narrativa.topoGrade(g.getImageData(0, 0, im.width, im.height).data, im.width, im.height, sat.caixa, sat.t));
    } catch (e) { rej(e); } };
    im.onerror = rej; im.src = PROD + 'satelite/temp.png?t=' + sat.t;
  });
}
/* Pluviômetros (CEMADEN + ANA): só chegam pelo robô (a senha do CEMADEN não pode vir para o site). O robô grava a chuva
   de cada hora fechada em obs/AAAA/MM/DD.csv (alvo = fim da hora, UTC; mm = mediana dos pluviômetros; detalhe = cada um,
   "(x)" = fora da mediana por parecer travado em zero). Uma hora pode ser regravada quando chega um aparelho atrasado:
   vale a última linha. Nomes das estações da ANA vêm do pontos.json (`ana`). Vale para o ponto do robô a até 15 km daqui. */
const NOME_PLUV = { '24075240': 'Simepar' };
const POS_PLUV = { '24075240': [-24.073, -52.404] }; // estação do Simepar em Campo Mourão (pelo PED do CEMADEN)
async function loadPluv() {
  S.pluv = null; S.pluvPts = null; const K = 'Pluviômetros CEMADEN e ANA (pelo robô)';
  const pts = (await getJ(DADOS + 'pontos.json?t=' + Math.floor(Date.now() / 3600000), 20000, 1)).pontos || [];
  const p = pts.map(x => ({ ...x, d: kmBetween(LOC.lat, LOC.lon, x.lat, x.lon) })).sort((a, b) => a.d - b.d)[0];
  const aqui = p && p.d <= 15;
  const dia = ms => new Date(ms).toISOString().slice(0, 10).replace(/-/g, '/'), v = Math.floor(Date.now() / 300000);
  const txts = await Promise.all([Date.now() - 864e5, Date.now()].map(ms => fetch(DADOS + 'obs/' + dia(ms) + '.csv?t=' + v).then(r => r.ok ? r.text() : '').catch(() => '')));
  const linhas = txts.join('\n').split('\n');
  /* Cidades com pluviômetro (Campo Mourão e as do CEMADEN; nas do INMET a estação já entra por S.stations): a última hora
     de cada uma vai para a frase "por onde essa chuva passou" (narrativa.js). Fica de fora a cidade daqui (já tem a linha própria). */
  const ultC = new Map(), cid = new Map(pts.filter(x => x.tipo !== 'inmet').map(x => [x.id, x]));
  for (const l of linhas) {
    const c = l.split(','); if (c[2] !== 'cemaden' || !cid.has(c[1])) continue;
    const t = Date.parse(c[0].replace('Z', ':00Z')), mm = num(c[3]); if (!Number.isFinite(t) || mm == null) continue;
    const u = ultC.get(c[1]); if (!u || t >= u.t) ultC.set(c[1], { t, mm, n: String(c[4] || '').split(' ').filter(Boolean).filter(x => !/\(x\)$/.test(x)).length });
  }
  // todas as cidades com pluviômetro (mapa e "com chuva agora"); a frase "por onde passou" não usa a cidade daqui
  S.pluvCid = [...ultC].map(([id, u]) => { const x = cid.get(id); return { id, nome: x.nome, la: x.lat, lo: x.lon, d: kmBetween(LOC.lat, LOC.lon, x.lat, x.lon), t: u.t, rain: u.mm, gust: NaN, fonte: 'pluv', n: u.n }; });
  S.pluvPts = S.pluvCid.filter(x => !(aqui && x.id === p.id));
  // posição de cada aparelho (mapa): ANA pelo pontos.json (robô, desde a versão 5), Simepar conhecida
  for (const x of pts) for (const a of x.ana || []) if (a && a.cod && Number.isFinite(a.lat) && Number.isFinite(a.lon)) POS_PLUV[a.cod] = [a.lat, a.lon];
  if (!aqui) { setStatus(K, true, 'só perto dos pontos do robô (Campo Mourão, estações do INMET até 150 km e cidades com pluviômetro do CEMADEN até 200 km)'); return; }
  for (const a of p.ana || []) if (a && a.cod && !NOME_PLUV[a.cod]) NOME_PLUV[a.cod] = 'ANA ' + String(a.nome || '').replace(/\s+/g, ' ').trim();
  const porT = new Map();
  for (const l of linhas) {
    const c = l.split(','); if (c[2] !== 'cemaden' || c[1] !== p.id) continue;
    const t = Date.parse(c[0].replace('Z', ':00Z')), mm = num(c[3]); if (!Number.isFinite(t) || mm == null) continue;
    const est = String(c[4] || '').split(' ').filter(Boolean).map(x => { const m = x.match(/^([^:]+):([\d.]+)(\(x\))?$/); return m ? { cod: m[1], mm: +m[2], fora: !!m[3] } : null; }).filter(Boolean);
    porT.set(t, { t, mm, est }); // regravada: a última linha vale
  }
  const horas = [...porT.values()].sort((a, b) => a.t - b.t);
  const ult = horas.slice(-6);
  S.pluv = ult.length ? { ponto: p, horas: ult } : null;
  if (!S.pluv) { setStatus(K, false, `sem horas gravadas para ${p.nome} hoje`); return; }
  const t = ult[ult.length - 1].t;
  setStatus(K, Date.now() - t < 3 * 3600000, `${p.nome}: hora até ${fmtT(t)} (${ult[ult.length - 1].est.length} pluviômetro(s))`, t);
}
const nomePluv = c => NOME_PLUV[c] ? `${NOME_PLUV[c]} (${c})` : c;
// Frase do topo (HTML já escapado): "Pluviômetros de Campo Mourão: 12,6 mm entre 14h e 15h (o do Simepar marcou 10 mm)".
function frasePluv() {
  const PV = S.pluv, uh = PV && PV.horas[PV.horas.length - 1];
  if (!uh || Date.now() - uh.t > 3 * 3600000) return '';
  const ok = uh.est.filter(e => !e.fora), sim = ok.find(e => e.cod === '24075240');
  const quando = `entre ${fmtHH(uh.t - 3600000)} e ${fmtHH(uh.t)}`;
  const quem = ok.length > 1 ? `${ok.length} pluviômetros de ${esc(PV.ponto.nome)}` : `Pluviômetro de ${esc(PV.ponto.nome)}`;
  const txt = uh.mm > 0 ? `${quem[0].toUpperCase() + quem.slice(1)}: <b>${f1(uh.mm)} mm</b> de chuva ${quando}${ok.length > 1 ? ' (valor do meio)' : ''}` : `${quem[0].toUpperCase() + quem.slice(1)}: <b>sem chuva</b> ${quando}`;
  return txt + (sim && ok.length > 1 && uh.mm > 0 ? `; o do Simepar marcou ${f1(sim.mm)} mm` : '') + '.';
}
async function loadPlacar() {
  try { S.placar = await getJ(DADOS + 'placar.json?t=' + Math.floor(Date.now() / 300000), 20000, 1); }
  catch (e) { S.placar = null; setStatus('Placar do robô', true, 'ainda sem dados (o robô precisa de algumas horas)'); return; }
  setStatus('Placar do robô', true, `${(S.placar.casos || 0).toLocaleString('pt-BR')} casos verificados`, Date.parse(S.placar.gerado));
}
function loadLevels(model) { // um pedido em andamento por modelo × local (o controle de hora chamava várias vezes)
  const k = model + '|' + ll(); S.levP = S.levP || {};
  if (!S.levP[k]) S.levP[k] = loadLevels0(model).finally(() => { delete S.levP[k]; });
  return S.levP[k];
}
async function loadLevels0(model) {
  const lk = ll(), levs = model === 'ecmwf' ? LEV_EC : LEV_GFS, m = model === 'ecmwf' ? 'ecmwf_ifs025' : 'gfs_seamless';
  const v = levs.flatMap(p => [`temperature_${p}hPa`, `relative_humidity_${p}hPa`, `wind_speed_${p}hPa`, `wind_direction_${p}hPa`, `geopotential_height_${p}hPa`]).join(',');
  const j = await getJ(`https://api.open-meteo.com/v1/forecast?${ll()}&hourly=${v},surface_pressure,temperature_2m,dew_point_2m,wind_speed_10m,wind_direction_10m&wind_speed_unit=ms&models=${m}&forecast_hours=25`, 40000);
  const off = j.utc_offset_seconds || 0;
  const out = { h: j.hourly, levs, elev: j.elevation, T: j.hourly.time.map(t => ep(t, off)), an: [], lk };
  if (ll() !== lk) throw new Error('o local mudou'); // resposta atrasada de outra cidade
  S.cacheLev[model] = out; return out;
}
const analysisAt = (L, i) => { if (!L.an[i]) { try { L.an[i] = Thermo.fromOpenMeteo(L.h, i, L.levs, L.elev); } catch (e) { L.an[i] = { error: e.message }; } } return L.an[i]; };

const stationList = cache('inmetSt', 86400000, async () => (await getJ('https://apitempo.inmet.gov.br/estacoes/T')).filter(s => s.CD_SITUACAO === 'Operante').map(s => ({ c: s.CD_ESTACAO, n: s.DC_NOME, w: s.CD_WSI, la: +s.VL_LATITUDE, lo: +s.VL_LONGITUDE })));
async function loadStations() {
  const list = await stationList();
  const near = list.map(s => ({ ...s, d: kmBetween(LOC.lat, LOC.lon, s.la, s.lo) })).filter(s => s.d <= 260 && s.w).sort((a, b) => a.d - b.d).slice(0, 14);
  S.nearStationGeo = near[0] && String(near[0].w).split('-')[3]?.slice(0, 7);
  const res = await Promise.allSettled(near.map(s => getJ('https://apiprevmet3.inmet.gov.br/estacao/proxima/' + String(s.w).split('-')[3].slice(0, 7))));
  const seen = new Map();
  for (const r of res) {
    if (r.status !== 'fulfilled') continue; const e = r.value.estacao, d = r.value.dados; if (!e || !d || seen.has(e.CODIGO)) continue;
    const la = num(e.LATITUDE), lo = num(e.LONGITUDE); if (la == null) continue;
    const hr = String(d.HR_MEDICAO || '0000').padStart(4, '0'), t = Date.parse(`${d.DT_MEDICAO}T${hr.slice(0, 2)}:${hr.slice(2)}:00Z`);
    const ms = v => { const n = num(v); return n == null ? null : n * 3.6; };
    seen.set(e.CODIGO, { cod: e.CODIGO, nome: String(e.NOME || '').toLowerCase().replace(/(^|\s)\S/g, c => c.toUpperCase()), la, lo, d: kmBetween(LOC.lat, LOC.lon, la, lo), dir: dirTo(LOC.lat, LOC.lon, la, lo), t,
      temp: num(d.TEM_INS), dew: num(d.PTO_INS), gust: ms(d.VEN_RAJ), wind: ms(d.VEN_VEL), wdir: num(d.VEN_DIR), rain: num(d.CHUVA), p: num(d.PRE_INS) });
  }
  S.stations = [...seen.values()].sort((a, b) => a.d - b.d);
  setStatus('Estações INMET', S.stations.length > 0, S.stations.length + ' estações', S.stations[0]?.t);
}
async function resolveGeo() {
  if (LOC.geo || LOC.cc !== 'BR') return;
  try {
    const est = await cache('ibgeUF', 864e5 * 30, () => getJ('https://servicodados.ibge.gov.br/api/v1/localidades/estados'))();
    const uf = est.find(e => normName(e.nome) === normName(LOC.admin1));
    if (uf) {
      const mun = await cache('ibgeMun' + uf.sigla, 864e5 * 30, () => getJ(`https://servicodados.ibge.gov.br/api/v1/localidades/estados/${uf.sigla}/municipios`))();
      const m = mun.find(x => normName(x.nome) === normName(LOC.name)); if (m) { LOC.geo = String(m.id); saveLoc(LOC); return; }
    }
  } catch (e) { console.warn(e); }
  if (S.nearStationGeo) { LOC.geoApprox = true; LOC.geo = S.nearStationGeo; }
}
async function loadInmet() {
  const [av, pr] = await Promise.allSettled([getJ('https://apiprevmet3.inmet.gov.br/avisos/ativos'), LOC.geo ? getJ('https://apiprevmet3.inmet.gov.br/previsao/' + LOC.geo) : Promise.reject(new Error('sem código IBGE'))]);
  if (av.status === 'fulfilled') {
    const seen = new Set(), out = [], SEV = { 'Perigo Potencial': 1, 'Perigo': 2, 'Grande Perigo': 3 };
    for (const a of [...(av.value.hoje || []), ...(av.value.futuro || [])]) {
      if (!LOC.geo || !String(a.geocodes || '').split(',').includes(LOC.geo) || seen.has(a.id_aviso)) continue; seen.add(a.id_aviso);
      out.push({ id: a.id_aviso, ev: a.descricao, sev: a.severidade, lvl: SEV[a.severidade] || 1, ini: a.inicio, fim: a.fim, risco: (a.riscos || [])[0] || '' });
    }
    S.alerts = out.sort((x, y) => y.lvl - x.lvl); setStatus('Avisos INMET', true, out.length + ' aviso(s)');
  } else { S.alerts = null; setStatus('Avisos INMET', false, String(av.reason)); }
  S.prev = pr.status === 'fulfilled' ? pr.value[LOC.geo] : null;
}
const dataAviso = t => String(t || '').replace(/^\d{4}-(\d\d)-(\d\d)[ T](\d\d:\d\d).*$/, '$2/$1 $3'); // "2026-12-06 00:01" → "06/12 00:01"
const activeNow = a => { const n = Date.now(), i = Date.parse(String(a.ini).replace(' ', 'T') + ':00-03:00'), f = Date.parse(String(a.fim).replace(' ', 'T') + ':00-03:00'); return n >= i && n <= f; };

/* ---------------- verificação e combinação ---------------- */
function verify() { S.verif = Combina.verify(S.radar, S.det); }
function blend() {
  const P = placarAqui(); // pesos e calibração aprendidos em Campo Mourão só valem perto de lá
  S.blend = Combina.blend(S.ens, S.radar, Combina.pesoFamilia(P, S.verif), Combina.calibra(P), Nowcast.rate);
  if (S.blend) S.blend.fontePeso = Combina.fontePeso(P);
}

/* ---------------- severo ---------------- */
function severe() {
  const L = S.cacheLev.gfs; S.sev = null; if (!L) return;
  const A = []; for (let i = 0; i < Math.min(25, L.T.length); i++) A.push(analysisAt(L, i));
  const ok = A.filter(a => !a.error); if (!ok.length) return;
  const mx = (fn, n = 13) => Math.max(...A.slice(0, n).filter(a => !a.error).map(fn).filter(Number.isFinite));
  const mn = (fn, n = 13) => Math.min(...A.slice(0, n).filter(a => !a.error).map(fn).filter(Number.isFinite));
  const N = S.radar, D = S.det;
  const gust = D ? Math.max(...DET.slice(0, 6).flatMap(([m]) => (D.h['wind_gusts_10m_' + m] || []).slice(D.i0 + 1, D.i0 + 13)).filter(v => v != null)) : NaN;
  const muc = mx(a => a.mu.cape), mlc = mx(a => a.ml.cape), ship = mx(a => a.ship), scp = mx(a => a.scp), bwd = mx(a => a.bwd06) * KT, srh = mn(a => a.srh03), pw = mx(a => a.pw), fzl = mn(a => a.fzl), lr03 = mx(a => a.lr03);
  const echo = N ? N.max50 : -1, spd = N && N.spd;
  const R = [];
  // granizo
  let lv = 0, why = [];
  if (echo >= 55) { lv = 3; why.push(`eco de ${echo} dBZ a menos de 50 km`); }
  if (ship >= 1) { lv = Math.max(lv, 3); why.push(`SHIP ${f1(ship)}`); } else if (ship >= .5) { lv = Math.max(lv, 2); why.push(`SHIP ${f1(ship)}`); }
  if (muc >= 1500 && fzl < 4300 && bwd >= 24) { lv = Math.max(lv, 2); why.push(`CAPE ${f0(muc)} com isoterma de 0 °C a ${f0(fzl)} m`); }
  if (!why.length) why.push(`SHIP máx. ${f1(ship)}, CAPE máx. ${f0(muc)} J/kg`);
  R.push(['Granizo', lv, why.join('; ')]);
  // vento
  lv = 0; why = [];
  if (bwd >= 35 && mlc >= 1000) { lv = 3; why.push(`cisalhamento ${f0(bwd)} kt com CAPE ${f0(mlc)}`); }
  if (gust >= 70) { lv = Math.max(lv, 3); why.push(`rajada prevista ${f0(gust)} km/h`); } else if (gust >= 50) { lv = Math.max(lv, 2); why.push(`rajada prevista ${f0(gust)} km/h`); }
  if (bwd >= 25 && mlc >= 1000) { lv = Math.max(lv, 2); why.push(`cisalhamento ${f0(bwd)} kt`); }
  if (lr03 >= 7.5 && mlc >= 1000) { lv = Math.max(lv, 2); why.push(`gradiente 0–3 km ${f1(lr03)} °C/km`); }
  if (!why.length) why.push(`cisalhamento máx. ${f0(bwd)} kt, rajada máx. ${f0(gust)} km/h`);
  R.push(['Vento forte', lv, why.join('; ')]);
  // chuva intensa
  lv = 0; why = []; const heavy = S.blend ? S.blend.heavy : 0;
  if (pw >= 55 && spd != null && spd < 25) { lv = 3; why.push(`água precipitável ${f0(pw)} mm e chuva andando devagar (${spd} km/h)`); }
  if (pw >= 50) { lv = Math.max(lv, 2); why.push(`água precipitável ${f0(pw)} mm`); }
  if (heavy >= .3) { lv = Math.max(lv, 2); why.push(`${pct(heavy)} dos ensembles com ≥20 mm em 12h`); }
  if (!why.length) why.push(`água precipitável máx. ${f0(pw)} mm; ${pct(heavy)} de chance de ≥20 mm em 12h`);
  R.push(['Chuva intensa', lv, why.join('; ')]);
  // supercélula
  lv = 0; why = [];
  if (scp >= 4) { lv = 3; why.push(`SCP ${f1(scp)}`); } else if (scp >= 1) { lv = 2; why.push(`SCP ${f1(scp)}`); }
  if (srh <= -200 && mlc >= 1500) { lv = Math.max(lv, 2); why.push(`SRH 0–3 km ${f0(srh)} m²/s²`); }
  if (!why.length) why.push(`SCP máx. ${f1(scp)}, SRH 0–3 km mín. ${f0(srh)}`);
  R.push(['Supercélula / tornado', lv, why.join('; ')]);
  S.sev = { R, A, T: L.T };
}

/* ---------------- render: resumo para quem não é meteorologista ---------------- */
const median = a => { const v = a.filter(Number.isFinite).sort((x, y) => x - y); return v.length ? v[Math.floor(v.length / 2)] : null; };
function detAt(T, key) { const D = S.det; if (!D) return null; const j = D.T.indexOf(T); if (j < 0) return null; return DET.map(([m]) => (D.h[key + '_' + m] || [])[j]); }
const isDay = ms => { const h = +new Date(ms).toLocaleString('en-US', { timeZone: S.tz, hour: 'numeric', hour12: false }) % 24; return h >= 6 && h < 19; };
function skyIcon(T, p, mm) {
  const codes = (detAt(T, 'weather_code') || []).filter(Number.isFinite), thunder = codes.filter(c => c >= 95).length >= 3;
  if (p >= .5) return thunder || mm >= 5 ? ['⛈️', 'temporal'] : mm >= 2 ? ['🌧️', 'chuva'] : ['🌦️', 'chuva fraca'];
  if (p >= .3) return ['🌥️', 'pode chover'];
  const c = median(codes) ?? 2, day = isDay(T);
  return c <= 1 ? [day ? '☀️' : '🌙', day ? 'sol' : 'céu limpo'] : c <= 2 ? [day ? '⛅' : '☁️', 'algumas nuvens'] : c === 45 || c === 48 ? ['🌫️', 'neblina'] : ['☁️', 'nublado'];
}
function renderResumo() {
  const N = S.radar, B = S.blend, D = S.det;
  if (!B && !N) { $('rbig').textContent = 'Carregando…'; return; }
  const H = B ? B.hours : [];
  let icon = '🌤️', big = '', sub = '';
  const firstWet = H.find(h => h.p >= .5);
  if (N && N.raining) {
    const c = N.series[0].dbz; icon = c >= 45 ? '⛈️' : '🌧️'; big = 'Chovendo agora';
    sub = Narrativa.fraseFim(N, fmtT) || `Chuva ${forcaNome(c)}.`;
  } else if (N && N.eta != null) {
    const mins = Math.max(0, Math.round((N.time + N.eta * 60000 - Date.now()) / 60000)), fx = faixaChegada(N); icon = '🌦️';
    big = emQuanto(mins) ? `Chuva em cerca de ${emQuanto(mins)}` : 'A chuva está chegando';
    sub = `Deve começar por volta das ${fmtT(N.time + N.eta * 60000)}` + (fx ? ` (${fx}).` : '.');
  } else if (B && B.p3 >= .6) { icon = '🌧️'; big = 'Deve chover nas próximas horas'; sub = firstWet ? `Mais provável a partir das ${fmtTd(firstWet.start)}.` : ''; }
  else if (B && firstWet) { icon = '🌥️'; big = 'Seco agora, chuva mais tarde'; sub = `A chuva fica mais provável a partir das ${fmtTd(firstWet.start)}.`; }
  else if (B && B.p12 >= .25) { icon = '⛅'; big = 'Pouca chance de chuva'; sub = `Chance de ${pct(B.p12)} nas próximas 12 horas.`; }
  else { icon = isDay(Date.now()) ? '☀️' : '🌙'; big = 'Tempo seco'; sub = 'Sem chuva prevista nas próximas 12 horas.'; }
  // temperatura: mediana dos modelos (agora e próximas 24h)
  let tNow = null, tMax = null, tMin = null;
  if (D) { const col = k => D.h ? DET.map(([m]) => (D.h['temperature_2m_' + m] || [])[k]) : []; tNow = median(col(D.i0)); const fut = []; for (let k = D.i0; k <= D.i0 + 24 && k < D.T.length; k++) fut.push(median(col(k))); tMax = Math.max(...fut.filter(Number.isFinite)); tMin = Math.min(...fut.filter(Number.isFinite)); }
  $('ricon').textContent = icon; $('rbig').textContent = big; $('rsub').textContent = sub;
  // Céu vivo: a cor do topo da página acompanha o tempo de agora (cores no index.html, html[data-ceu])
  const dia = isDay(Date.now()), ceu = icon === '⛈️' ? 'temporal' : ['🌧️', '🌦️'].includes(icon) ? (dia ? 'chuva' : 'noitechuva') : !dia ? 'noite' : ['☀️', '⛅', '🌤️'].includes(icon) ? 'dia' : 'nublado';
  document.documentElement.dataset.ceu = ceu;
  const tc = document.querySelector('meta[name=theme-color]'); if (tc) tc.content = { dia: '#174f86', nublado: '#34485b', chuva: '#2a4054', temporal: '#3a3156', noite: '#13254a', noitechuva: '#1b2a3c' }[ceu];
  S.narr = narra(); const PA = placarAqui(), fr = S.narr ? Narrativa.frases(S.narr, { fmtT, talvez: PA && PA.nowcast && PA.nowcast.talvez && PA.nowcast.talvez.talvez }) : [];
  // 1ª linha: o que os pluviômetros da cidade mediram na última hora fechada (até 3 h), quando há
  const fp = frasePluv();
  $('rnarr').innerHTML = (fp ? `<li data-id="pluv">${fp} <span class="grau">${GRAU.medido}</span></li>` : '') + fr.map(f => `<li data-id="${esc(f.id)}">${esc(f.texto)} <span class="grau">${esc(GRAU[f.grau] || '')}</span></li>`).join(''); $('rnarr').hidden = !fr.length && !fp;
  renderGrafico(N);
  $('rtemp').innerHTML = tNow == null ? '' : `<b>${f0(tNow)}°</b><span>próximas 24h: máx ${f0(tMax)}° · mín ${f0(tMin)}°</span>`;
  // conselhos em linguagem simples
  const A = [], sev = S.sev ? Math.max(...S.sev.R.map(r => r[1])) : 0;
  const al = (S.alerts || []).filter(activeNow);
  const p6 = B ? B.p6 : (N && N.raining ? 1 : 0);
  if ((N && N.raining) || p6 >= .5) A.push(['☂️', 'Leve guarda-chuva', 'b-rain']); else if (p6 >= .25) A.push(['☂️', 'Talvez precise de guarda-chuva', 'b-maybe']); else A.push(['👍', 'Não precisa de guarda-chuva', 'b-ok']);
  if (sev >= 3) A.push(['⛔', 'Alto risco de temporal: evite áreas abertas e árvores', 'b-red']); else if (sev >= 2) A.push(['⚠️', 'Risco de temporal (raios, vento forte, granizo)', 'b-orange']);
  const R = S.raios && S.raios.perto15;
  if (R && R.d <= 15) A.push(['⚡', `Raios a ${f0(R.d)} km agora: fique em local fechado`, 'b-red']);
  else if (R && R.d <= 40) A.push(['⚡', `Raios a ${f0(R.d)} km nos últimos 15 min`, 'b-orange']);
  const alBy = new Map(); for (const a of al) if (!alBy.has(a.ev) || alBy.get(a.ev).lvl < a.lvl) alBy.set(a.ev, a); // um por tipo, o mais grave
  for (const a of [...alBy.values()].slice(0, 2)) A.push(['📢', `Alerta oficial do INMET: ${esc(a.ev)} (${esc(a.sev).toLowerCase()})`, a.lvl >= 2 ? 'b-orange' : 'b-yellow']);
  const gust = D ? median(DET.map(([m]) => Math.max(...(D.h['wind_gusts_10m_' + m] || []).slice(D.i0, D.i0 + 13).filter(v => v != null)))) : null;
  if (gust >= 60) A.push(['💨', `Ventania: rajadas perto de ${f0(gust)} km/h`, 'b-orange']); else if (gust >= 45) A.push(['💨', `Vento forte em rajadas (~${f0(gust)} km/h)`, 'b-yellow']);
  if (tMax >= 33) A.push(['🥵', 'Calor forte: beba água', 'b-orange']); else if (tMin <= 5) A.push(['🥶', 'Frio intenso: agasalhe-se', 'b-blue']);
  if (B && B.p12 < .15 && !(N && N.raining)) A.push(['👕', 'Bom para estender roupa', 'b-ok']);
  $('radv').innerHTML = A.map(([i, t, c]) => `<span class="adv ${c}"><span aria-hidden="true">${i}</span> ${t}</span>`).join('');
  // próximas 12 horas
  $('rhours').innerHTML = H.slice(0, 12).map(h => {
    const [ic, lbl] = skyIcon(h.end, h.p, h.mm), t = median(detAt(h.end, 'temperature_2m') || []);
    return `<div class="rh" title="${fmtT(h.start)}–${fmtT(h.end)}: ${lbl}, chance de chuva ${pct(h.p)}"><span class="rt">${fmtHH(h.start)}</span><span class="ri">${ic}</span><span class="rtemp">${f0(t)}°</span><span class="rp ${h.p >= .5 ? 'wet' : h.p >= .25 ? 'maybe' : ''}">${pct(h.p)}</span>${h.mm >= .5 ? `<span class="rmm">${f1(h.mm)} mm</span>` : '<span class="rmm"></span>'}</div>`;
  }).join('');
  // pluviômetros da cidade (CEMADEN, pelo robô): só a última hora fechada, se tiver até 3 h
  const PV = S.pluv, uh = PV && PV.horas[PV.horas.length - 1];
  $('rpluv').hidden = !(uh && Date.now() - uh.t <= 3 * 3600000);
  if (!$('rpluv').hidden) { const h6 = PV.horas.filter(h => uh.t - h.t < 6 * 3600000), s6 = h6.reduce((a, h) => a + h.mm, 0), n = uh.est.filter(e => !e.fora).length;
    $('rpluv').innerHTML = `Pluviômetros de ${esc(PV.ponto.nome)}: <b>${f1(uh.mm)} mm</b> entre ${fmtHH(uh.t - 3600000)} e ${fmtHH(uh.t)}` + (n === 2 ? ' (média de 2 aparelhos)' : n > 2 ? ` (valor do meio entre ${n} aparelhos)` : '') + `; ${f1(s6)} mm em ${h6.length} hora${h6.length === 1 ? '' : 's'} medida${h6.length === 1 ? '' : 's'} das últimas 6. <a href="#pluvtit">Ver cada um</a> · <a class="comolink" href="#como-pluv">como?</a>`; }
  // confiança: quanto mais longe de 50%, mais os modelos concordam
  const curto = []; // rodapé numa linha só; o texto inteiro fica no (i)
  if (H.length) {
    const c = H.slice(0, 12).reduce((a, h) => a + Math.abs(h.p - .5) * 2, 0) / Math.min(12, H.length);
    const [lv, tx] = c >= .65 ? ['alta', 'os modelos concordam entre si'] : c >= .35 ? ['média', 'há alguma divergência entre os modelos'] : ['baixa', 'os modelos discordam; vale acompanhar o radar'];
    const P = placarAqui(), pp = P && (P.fontes || []).find(f => f.id === 'painel'), m30 = pp && pp['30d'] && pp['30d'].todas;
    const onde = roboKm() <= 15 ? '' : `, em ${ROBO.nome} e arredores,`;
    $('rconf').innerHTML = `Confiança da previsão: <b>${lv}</b> — ${tx} (<a class="comolink" href="#como-confianca">como?</a>).` + (!P && S.placar ? ` <a href="#placar">Placar de acertos</a> (medido em ${ROBO.nome}/PR, longe daqui).`
      : m30 && m30.n >= 200 && m30.acerto != null ? ` Nos últimos 30 dias${onde} o painel acertou se ia chover ou não em <b>${pct(m30.acerto)}</b> das horas (${m30.n.toLocaleString('pt-BR')} horas, a maioria sem chuva: por isso o número é alto). <a href="#placar">Ver placar</a>.` : ` <a href="#placar">Placar de acertos</a> (ainda juntando dados).`);
  }
  if (H.length) curto.push(`Confiança: <b>${$('rconf').querySelector('b').textContent}</b>`);
  $('rcurto').innerHTML = curto.length ? curto.join(' · ') : 'Por que dizemos isso e como cada número é calculado';
}

/* F. Idade dos produtos do robô. O robô é disparado pelo Mac do dono (robo/mac): se o Mac dorme, satélite, raios e
   placar param de ser atualizados sem nenhum erro aparecer. Aviso no topo quando passam do normal:
   - satélite e raios (robo-produtos, a cada 5 min): mais de 20 min desde que o robô gerou o arquivo (`gerado`; a imagem
     do satélite em si já nasce com 15–30 min de atraso, por isso não serve de régua);
   - placar (robo-horario, a cada ~30 min, roda alguns minutos): mais de 60 min, ou seja, perdeu uma rodada inteira.
   Só conta o que vale para o local escolhido (satélite e raios dentro da área do robô; placar até 300 km). */
const IDADE_MAX = { prod: 20, placar: 60 }; // minutos
const fmtIdade = min => min < 90 ? `há ${min} min` : min < 48 * 60 ? `há ${Math.round(min / 60)} h` : `há ${Math.round(min / 1440)} dias`;
function renderIdade() {
  const el = $('ridade'); if (!el) return;
  const min = t => Math.round((Date.now() - t) / 60000), L = [];
  const olha = (nome, t, max) => { if (!Number.isFinite(t)) L.push([nome, '']); else if (min(t) > max) L.push([nome, fmtIdade(min(t))]); };
  if (naCaixaRobo() && S.prod) { // S.prod só existe depois da 1ª leitura (antes disso não há o que avisar)
    const ps = S.prod.sat; olha('satélite', ps ? Date.parse(ps.gerado) || ps.t : NaN, IDADE_MAX.prod);
    olha('raios', S.raios ? S.raios.gerado : NaN, IDADE_MAX.prod);
  }
  if (S.placar && roboKm() <= ROBO.raio) olha('placar de acertos', Date.parse(S.placar.gerado), IDADE_MAX.placar);
  // junta os de mesma idade: "satélite e raios sem atualizar há 45 min; placar de acertos sem atualizar há 2 h"
  const G = []; for (const [nome, id] of L) { const g = G.find(x => x[1] === id); if (g) g[0].push(nome); else G.push([[nome], id]); }
  const frase = G.map(([ns, id]) => ns.join(' e ') + (id ? ` sem atualizar ${id}` : ns.length > 1 ? ' indisponíveis' : ' indisponível')).join('; ');
  el.hidden = !L.length;
  el.innerHTML = L.length ? `<b>Atenção:</b> ${esc(frase)}. O radar e a previsão continuam ao vivo. <a href="#fontes">Ver fontes</a>` : '';
}

/* Detalhe técnico das frases do Resumo (narrativa.js): o que cada regra viu, mesmo quando a frase não aparece. */
function detalheNarrativa(A) {
  const L = []; if (!A || !A.aplica || !A.origem) return L;
  const O = A.origem, R = Narrativa.REGRAS;
  L.push(`Origem da chuva ${A.N.raining ? 'da próxima 1 h' : 'que chega (30 min após a chegada)'}: ${O.n} pixels ≥20 dBZ em ${O.nCen} cenários; centro a ${O.km} km para o ${O.dir}, máx. ${O.dbzMax} dBZ.`);
  for (const f of Narrativa.frases(A, { fmtT })) if (['raios', 'cb', 'tipo', 'passou'].includes(f.id)) L.push(`“${f.texto}” — ${f.detalhe}`);
  const r = A.raios;
  if (!r) L.push('Raios: sem dado do robô (GLM).');
  else if (r.velho) L.push(`Raios: dado do robô com ${r.idade} min (mais de ${R.raiosVelho}): a frase não sai, nem para dizer que não tem.`);
  else if (!r.ok) L.push(`Raios: nenhum a ≤${R.raiosKm} km da origem entre ${fmtT(r.de)} e ${fmtT(r.ate)}${r.dmin != null ? ` (o mais perto a ${f0(r.dmin)} km dela)` : ''}.`);
  if (A.cb && !A.cb.ok) L.push(`Nuvem de tempestade: ${A.cb.topoIdade == null ? 'sem imagem do satélite do robô' : A.cb.topoIdade > R.topoVelho ? `satélite do robô com ${A.cb.topoIdade} min (velho)` : !A.cb.nFortes ? `nenhum pixel ≥${R.topoDbz} dBZ na origem` : `topo mín. ${f0(A.cb.topoMin)} °C perto do eco ≥${R.topoDbz} dBZ (precisa ≤ ${R.topoFrio} °C)`}.`);
  if (A.tipo && !A.tipo.ok) L.push('Tipo: ' + Narrativa.detalheTipo(A.tipo));
  if (!A.passou) L.push('Estações do INMET: sem dado.');
  else if (!A.passou.lista.length) L.push(`Estações: nenhuma do INMET (com dado de até ${R.estVelho} min) a ≤${R.estKm} km do rastro de 60 min da chuva.`);
  else if (!A.passou.ok) L.push(`Estações perto do rastro, sem 1 mm na última hora: ${A.passou.lista.map(s => `${s.nome} (${s.rain == null ? 'sem dado de chuva' : f1(s.rain) + ' mm'})`).join(', ')}.`);
  return L.filter(Boolean);
}

/* ---------------- render: topo ---------------- */
function renderHero() {
  const N = S.radar, B = S.blend, sat = S.sat;
  $('title').textContent = LOC.name + (LOC.admin1 ? ' · ' + LOC.admin1 : '');
  let big = '—', cls = 'mut', sub = '', kick = '';
  if (N) kick = `Radar das ${fmtT(N.time)} (${N.age} min atrás)` + (N.age > 25 ? ' · imagem atrasada' : '');
  else kick = 'Radar indisponível agora: usando só modelos';
  if (N && N.raining) {
    const c = N.series[0].dbz; big = 'Chovendo agora'; cls = c >= 45 ? 't4' : 't3';
    const F = N.fimEns;
    sub = `${intens(c)} · ~${f1(Nowcast.rate(c))} mm/h · ` + (!N.mv || !F ? 'sem movimento definido' : F.pAcaba < .5 || !Number.isFinite(F.med) ? `só ${Math.round(F.pAcaba * 100)}% dos cenários acabam em 3 h` : `fim por volta das ${fmtT(N.time + F.med * 60000)}` + (F.p90 - F.p10 >= 10 ? ` (${fmtT(N.time + F.p10 * 60000)}–${Number.isFinite(F.p90) ? fmtT(N.time + F.p90 * 60000) : '3 h+'})` : ''));
  } else if (N && N.eta != null) {
    const d = Math.max(...N.series.filter(s => s.t >= N.eta && s.t <= N.eta + 20).map(s => s.dbz));
    const mins = Math.max(0, Math.round((N.time + N.eta * 60000 - Date.now()) / 60000));
    const fx = faixaChegada(N);
    big = emQuanto(mins) ? `Chuva em ~${emQuanto(mins)}` : 'Chuva chegando'; cls = 't3'; sub = `${intens(d)} · por volta das ${fmtT(N.time + N.eta * 60000)}${fx ? ` (${fx})` : ''} · vindo do ${opp(N.dirTo)}`;
  } else if (B) {
    const [t, c] = tier(B.p1); big = pct(B.p1); cls = c; sub = `chance de chuva na próxima hora · ${t}` + (N ? ' · radar limpo sobre você' : '');
  }
  $('vkick').textContent = kick; $('vbig').innerHTML = `<span class="${cls}">${esc(big)}</span>`; $('vsub').textContent = sub;
  const L = [];
  if (N) {
    if (!N.raining && N.near) L.push(`Chuva mais próxima: ${N.near.km} km para o ${N.near.dir} (${intens(N.near.dbz)}).`);
    if (N.mv) L.push(`A chuva na região anda para ${N.dirTo} a ~${N.spd} km/h` + (N.dir && N.dir.desvio != null ? ` (os ${N.nMov} campos de movimento ${N.dir.ok ? 'concordam' : 'discordam'}: desvio máx. ${N.dir.desvio}°).` : '.'));
    if (N.raining && N.desde) L.push(`Chove aqui (≥20 dBZ a ~2 km) desde o quadro das ${fmtT(N.desde.desde)}${N.desde.mais ? ' ou antes' : ''}: ~${f1(N.desde.mm)} mm pelo radar.`);
    if (N.raining && N.fimEns) L.push(`Fim: ${Math.round(N.fimEns.pAcaba * 100)}% dos ${N.fimEns.n} cenários param em 3 h` + (N.end != null ? ` (trajetória média: ${fmtT(N.time + N.end * 60000)}).` : '.'));
    if (N.cen && N.cen.pico) L.push(`${N.raining ? 'Pico da próxima hora' : 'Mais forte nos 30 min após a chegada'}: ${N.cen.pico.dbz} dBZ (mediana de ${N.cen.pico.n} cenários).`);
    if (!N.raining && N.eta == null && N.etaEns && N.etaEns.pChega >= 0.15) L.push(`Talvez chegue: em ${Math.round(N.etaEns.pChega * 100)}% dos cenários de movimento a chuva passa por aqui, por volta das ${fmtT(N.time + N.etaEns.med * 60000)}.`);
    const inc = (N.cells || []).filter(c => c.eta != null); if (inc.length) { const c = inc[0]; L.push(`Célula de ${c.dbz} dBZ (${c.trend || 'tendência indefinida'}) a ${c.km} km chega por volta das ${fmtT(N.time + c.eta * 60000)}.`); }
    if (N.acc1 >= .2) L.push(`Choveu ~${f1(N.acc1)} mm na última hora (estimativa do radar).`);
  }
  if (sat && sat.cooling.length) {
    const c = Nowcast.rumoPrincipal(comRumo(sat.cooling).filter(c => c.km <= 80 || ['vem', 'talvez'].includes(c.rumo.classe)));
    if (c) L.push(`Satélite: nuvem crescendo rápido a ${c.km} km para o ${c.dir} (topo ${c.bt} °C, esfriou ${c.dbt} °C em 20 min)` + (c.rumo.classe ? `; ${c.rumo.to && c.rumo.classe !== 'perto' ? `anda para ${c.rumo.to} a ~${c.rumo.spd} km/h, ` : ''}${rumoCurto(c.rumo, sat.time)}.` : '; sem dado de deslocamento.'));
  }
  if (S.verif && N && N.raining) { const miss = S.verif.rows.filter(r => r.verdict === 'não viu a chuva').map(r => r.label); if (miss.length >= 3) L.push(`Modelos que não previram esta chuva: ${miss.join(', ')}. Para as próximas 1–2h, vale o radar.`); }
  if (B) L.push(`Próximas 3h: ${pct(B.p3)} · 12h: ${pct(B.p12)}.`);
  if (S.dry) L.push(S.dry);
  $('vtxt').innerHTML = L.map(t => `<li>${esc(t)}</li>`).join('');
  const DN = detalheNarrativa(S.narr || narra()); $('vnarr').innerHTML = DN.map(t => `<li>${esc(t)}</li>`).join(''); $('vnarr').hidden = !DN.length;
  $('drywin').textContent = S.dry || '';
  const chips = [];
  for (const a of (S.alerts || []).filter(activeNow)) chips.push(`<span class="chip" style="background:${['', 'var(--y)', 'var(--o)', 'var(--r)'][a.lvl]};color:#111">INMET: ${esc(a.ev)} · ${esc(a.sev)}</span>`);
  if (sat && sat.deep) chips.push(`<span class="chip" style="background:#5a1640">Topos ≤ −65 °C a até 100 km (convecção profunda)</span>`);
  // estações do INMET e cidades com pluviômetro (última hora fechada, até 3 h) com chuva, da mais perto para a mais longe
  const wet = (S.stations || []).filter(s => s.rain > 0 && s.d <= 150).concat((S.pluvCid || []).filter(s => s.rain > 0 && s.d <= 150 && Date.now() - s.t <= 3 * 3600000)).sort((a, b) => a.d - b.d);
  if (wet.length) chips.push(`<span class="chip" style="background:#123a57">Com chuva na última hora: ${wet.slice(0, 4).map(s => esc(s.nome) + ' ' + f1(s.rain) + ' mm').join(', ')}${wet.length > 4 ? ` e mais ${wet.length - 4}` : ''}</span>`);
  if (S.raios && S.raios.maisPerto && S.raios.maisPerto.d <= 100) { const r = S.raios.maisPerto; chips.push(`<span class="chip" style="background:#4a3a08">⚡ Raio mais próximo: ${f0(r.d)} km, há ${Math.max(0, Math.round((Date.now() - r.t) / 60000))} min · ${S.raios.n50} a até 50 km em 30 min</span>`); }
  if (LOC.geoApprox) chips.push('<span class="chip">Avisos pelo município da estação mais próxima</span>');
  $('chips').innerHTML = chips.join('');
  const g = (v, lbl, c, sub, id) => `<div class="g"><div class="num ${c}">${v}</div><p><b>${lbl}</b><br>${sub}${id ? ` · <a class="comolink" href="#como-${id}">como?</a>` : ''}</p></div>`;
  const sev = S.sev ? Math.max(...S.sev.R.map(r => r[1])) : null, SV = ['baixo', 'baixo', 'moderado', 'alto'];
  $('gauges').innerHTML = B ? (
    g(pct(B.p1), 'Próxima 1h', tier(B.p1)[1], 'radar + ensembles', 'chance') + g(pct(B.p3), 'Próximas 3h', tier(B.p3)[1], 'chance de ≥0,2 mm', 'chance') + g(pct(B.p6), 'Próximas 6h', tier(B.p6)[1], 'chance de ≥0,2 mm', 'chance') +
    g(pct(B.p12), 'Próximas 12h', tier(B.p12)[1], `≥20 mm: ${pct(B.heavy)}`, 'chance') + g(N ? f1(N.acc1) + ' mm' : '—', 'Última hora', N && N.acc1 >= .2 ? 't1' : 'mut', N ? `radar · 2h: ${f1(N.acc2)} mm` : 'radar indisponível', 'mm') +
    g(sev == null ? '—' : `<span style="font-size:.72em">${SV[sev]}</span>`, 'Tempo severo', ['t0', 't0', 't2', 't4'][sev ?? 0], 'ver seção Tempo severo', 'severo')) : '<p class="mut">Carregando previsões…</p>';
}

/* ---------------- render: faixa no ponto ---------------- */
function renderStrip() {
  const N = S.radar; if (!N) { $('strip').innerHTML = ''; $('prow').innerHTML = ''; $('saxis').innerHTML = ''; $('nowmeta').textContent = 'Radar indisponível.'; return; }
  const past = N.obs.slice(0, -1).map(o => ({ t: o.time, d: o.dbz, p: null }));
  const fut = N.series.filter(s => s.t % 10 === 0).map(s => ({ t: N.time + s.t * 60000, d: s.dbz, p: s.p, now: s.t === 0, fut: s.t > 0 }));
  const cells = [...past, ...fut], n = cells.length;
  for (const id of ['strip', 'prow', 'saxis']) $(id).style.gridTemplateColumns = `repeat(${n},minmax(0,1fr))`;
  const col = d => d == null ? 'repeating-linear-gradient(45deg,#16242f 0 4px,#0f1a22 4px 8px)' : d < 15 ? '#16242f' : '#' + Nowcast.UB[Math.min(65, d)];
  $('strip').innerHTML = cells.map(c => `<i class="${c.now ? 'now' : ''}" style="background:${col(c.d)};opacity:${c.fut ? .85 : 1}" title="${fmtT(c.t)} · ${c.d == null ? 'sem estimativa' : c.d < 15 ? 'sem chuva' : c.d + ' dBZ, ' + intens(c.d)}${c.fut ? ' (projeção)' : ' (medido)'}"></i>`).join('');
  $('prow').innerHTML = cells.map(c => `<i style="background:${c.p == null ? 'transparent' : `rgba(255,${Math.round(212 - 120 * c.p)},0,${.15 + .85 * c.p})`}" title="${c.p == null ? '' : 'Chance ' + pct(c.p)}"></i>`).join('');
  const nowI = past.length;
  $('saxis').innerHTML = cells.map((c, i) => `<span>${(i - nowI) % 3 === 0 ? (i === nowI ? 'agora' : fmtT(c.t)) : ''}</span>`).join('');
  $('nowmeta').textContent = (N.mv ? `Movimento: para ${N.dirTo} a ~${N.spd} km/h. Chuva projetada nas próximas 3h: ~${f1(N.accNext)} mm.` : 'Sem chuva suficiente na região para medir o movimento.');
}

/* ---------------- mapa ---------------- */
// "menos movimento" ligado no aparelho: animações começam paradas
const MENOS_MOV = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
const M = { layers: {}, items: [], i: 0, play: !MENOS_MOV, hold: 0 };
const LAYERS = [['radar', 'Radar', true], ['proj', 'Projeção', true], ['sat', 'Satélite', true], ['cells', 'Células', true], ['raios', 'Raios', true], ['arrows', 'Setas', true], ['st', 'Estações', true]];
function initMap() {
  if (!window.L) { $('map').innerHTML = '<p class="err" style="padding:16px">Mapa indisponível (biblioteca não carregou).</p>'; return; }
  const m = L.map('map', { scrollWheelZoom: false, zoomControl: true }).setView([LOC.lat, LOC.lon], 7);
  // Fundo escuro da Esri (sem chave; a CARTO passou a exigir chave em 2026). Atenção: URL com {y} antes de {x}.
  const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/';
  L.tileLayer(ESRI + 'World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}', { maxZoom: 11, attribution: 'Esri, HERE, Garmin, © OpenStreetMap · Radar RainViewer · Satélite NOAA/NASA GIBS' }).addTo(m);
  for (const [n, z] of [['sat', 250], ['radar', 350], ['fut', 360], ['vec', 450], ['lbl', 640]]) { m.createPane(n); m.getPane(n).style.zIndex = z; if (n === 'lbl' || n === 'vec') m.getPane(n).style.pointerEvents = 'none'; }
  L.tileLayer(ESRI + 'World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}', { maxZoom: 11, pane: 'lbl' }).addTo(m);
  M.map = m; M.ui = {}; try { M.ui = JSON.parse(localStorage.getItem('mapLayers')) || {}; } catch (e) {}
  $('layers').innerHTML = LAYERS.map(([k, l, d]) => `<label><input type="checkbox" data-k="${k}" ${(M.ui[k] ?? d) ? 'checked' : ''}> ${l}</label>`).join('')
    + `<select id="satmode" aria-label="Tipo de imagem de satélite"><option value="geo">GeoColor (cor real)</option><option value="ir">Infravermelho (topo °C)</option><option value="robo">Infravermelho do robô (~10 min)</option></select>`;
  $('satmode').value = satMode();
  $('satmode').addEventListener('change', e => { M.ui.satmode = e.target.value; try { localStorage.setItem('mapLayers', JSON.stringify(M.ui)); } catch (er) {} buildSat(); applyLayers(); satLegend(); });
  $('layers').addEventListener('change', e => { const k = e.target.dataset.k; if (!k) return; M.ui[k] = e.target.checked; if (k === 'sat') satLegend(); try { localStorage.setItem('mapLayers', JSON.stringify(M.ui)); } catch (er) {} buildTimeline(); applyLayers(); });
  $('legend').style.background = 'linear-gradient(90deg,' + [15, 20, 25, 30, 35, 40, 45, 50, 55, 60].map(d => '#' + Nowcast.UB[d]).join(',') + ')';
  if (!M.play) $('tplay').textContent = 'Animar';
  $('tplay').addEventListener('click', () => { M.play = !M.play; $('tplay').textContent = M.play ? 'Pausar' : 'Animar'; });
  $('tslider').addEventListener('input', e => { M.play = false; $('tplay').textContent = 'Animar'; show(+e.target.value); });
  setInterval(() => { if (!M.play || !M.items.length) return;
    const nx = M.items[(M.i + 1) % M.items.length]; if (nx.kind === 'r' && M.map.hasLayer(nx.layer) && nx.layer.isLoading()) return; // espera o próximo quadro carregar
    const last = M.items.length - 1, nowI = M.items.findIndex(x => x.now); if ((M.i === last || M.i === nowI) && M.hold < 2) { M.hold++; return; } M.hold = 0; show((M.i + 1) % M.items.length); }, 650);
}
const on = k => M.ui[k] ?? LAYERS.find(x => x[0] === k)[2];
const satMode = () => M.ui.satmode === 'ir' ? 'ir' : M.ui.satmode === 'robo' && S.prod && S.prod.sat ? 'robo' : 'geo';
// Satélite no mapa: GeoColor (padrão, cor real de dia e nuvens/luzes à noite) ou IR banda 13. A análise numérica usa sempre a banda 13.
function buildSat() {
  (M.sat || []).forEach(s => s.layer.remove()); if ($('satmode')) $('satmode').value = satMode();
  if (satMode() === 'robo') { // imagem única do robô (GOES-19 direto da NOAA, Web Mercator)
    const ps = S.prod.sat, [la0, lo0, la1, lo1] = ps.caixa;
    M.sat = [{ time: ps.t, robo: true, layer: L.imageOverlay(PROD + 'satelite/ir.png?t=' + S.prod.v, [[la0, lo0], [la1, lo1]], { opacity: 0, pane: 'sat', interactive: false }) }];
    M.layers.sat = M.sat.map(r => r.layer); return;
  }
  const ir = satMode() === 'ir';
  M.sat = (M.satT || []).map(t => ({ time: t, layer: L.tileLayer(ir ? Nowcast.irTiles(t) : Nowcast.geoTiles(t), { opacity: 0, maxNativeZoom: ir ? 6 : 7, maxZoom: 11, pane: 'sat' }) }));
  M.layers.sat = M.sat.map(r => r.layer);
}
let irPal = null;
async function satLegend() {
  const el = $('satleg'); if (!el) return;
  if (!on('sat')) { el.innerHTML = ''; return; }
  const robo = satMode() === 'robo' ? ` Imagem do robô das ${fmtT(S.prod.sat.t)} (GOES-19 direto da NOAA, só nuvens; não anima).` : '';
  if (satMode() === 'geo') { el.innerHTML = '<span class="mut xs">Satélite GeoColor: de dia, cor real; à noite, nuvens altas em branco/cinza e nuvens baixas em azul sobre as luzes das cidades.</span>'; return; }
  try { irPal = irPal || await Nowcast.irPalette(); } catch (e) { el.innerHTML = '<span class="mut xs">Legenda do infravermelho indisponível.</span>'; return; }
  const lo = -90, hi = 40, P = irPal.filter(([, v]) => v >= lo && v <= hi), pct = v => ((v - lo) / (hi - lo) * 100).toFixed(1);
  const grad = P.filter((x, i) => i % 3 === 0).map(([c, v]) => `rgb(${c.join(',')}) ${pct(v)}%`).join(',');
  const ticks = [-80, -60, -40, -20, 0, 20, 40].map(v => `<span style="left:${pct(v)}%">${v.toLocaleString('pt-BR')}</span>`).join('');
  el.innerHTML = `<div class="sattit xs mut">Temperatura do topo da nuvem (°C) — quanto mais frio, mais alta e forte a nuvem; abaixo de −65 °C é convecção profunda.${robo}</div><div class="satbar" style="background:linear-gradient(90deg,${grad})"></div><div class="satticks xs">${ticks}</div>`;
}
function clearLayers() { for (const k in M.layers) { const v = M.layers[k]; (Array.isArray(v) ? v : [v]).forEach(l => l && l.remove()); } M.layers = {}; }
function renderMap() {
  if (!M.map) return; clearLayers(); const m = M.map, N = S.radar, rv = S.rv;
  const lk = LOC.lat.toFixed(3) + ',' + LOC.lon.toFixed(3); if (M.lk !== lk) { m.setView([LOC.lat, LOC.lon], 7, { animate: false }); M.lk = lk; }
  M.layers.rings = [25, 50, 100, 150].flatMap(r => [L.circle([LOC.lat, LOC.lon], { radius: r * 1000, color: '#7fd3ff', weight: 1, opacity: .55, fill: false, dashArray: '5 7', interactive: false, pane: 'vec' }).addTo(m),
    L.marker([LOC.lat + r / 111, LOC.lon], { interactive: false, pane: 'vec', icon: L.divIcon({ className: 'ringlbl', html: r + ' km', iconSize: [50, 14], iconAnchor: [25, 7] }) }).addTo(m)]);
  M.layers.here = L.circleMarker([LOC.lat, LOC.lon], { radius: 7, color: '#fff', weight: 2, fillColor: '#ff3b6b', fillOpacity: 1 }).bindTooltip(esc(LOC.name)).addTo(m);
  M.radar = (rv && rv.radar && rv.radar.past || []).slice(-13).map(f => ({ time: f.time * 1000, layer: L.tileLayer(`${rv.host}${f.path}/256/{z}/{x}/{y}/2/1_1.png`, { opacity: 0, maxNativeZoom: 7, maxZoom: 11, pane: 'radar' }) }));
  M.fut = N && N.future ? N.future.map(f => ({ time: N.time + f.t * 60000, layer: L.imageOverlay(f.url, [f.bounds[0], f.bounds[1]], { opacity: 0, pane: 'fut', interactive: false }) })) : [];
  M.satT = S.satTime ? [...new Set([...M.radar.map(r => Math.min(S.satTime, Math.floor(r.time / 600000) * 600000)), S.satTime])] : [];
  M.sat = []; buildSat(); satLegend();
  M.layers.rv = M.radar.map(r => r.layer); M.layers.fut = M.fut.map(r => r.layer);
  if (N) {
    M.layers.cells = (N.cells || []).flatMap(c => {
      const color = c.dbz >= 55 ? '#ff44ff' : c.dbz >= 50 ? '#ff3b3b' : c.dbz >= 45 ? '#ff8a00' : '#ffd400';
      return [L.polyline([[c.lat, c.lon], c.track], { color, weight: 2, dashArray: '4 5', pane: 'vec' }),
        L.circleMarker([c.lat, c.lon], { radius: 7, color: '#000', weight: 1, fillColor: color, fillOpacity: .95 }).bindTooltip(`${c.dbz} dBZ · ${c.trend || ''} · ${c.km} km ${c.dir} · para ${c.to || '?'} a ${c.spd} km/h${c.eta != null ? ' · chega ~' + fmtT(N.time + c.eta * 60000) : ''}`)];
    });
    M.layers.arrows = (N.arrows || []).flatMap(a => { const [la, lo] = a.from, [lb, lob] = a.to, ang = Math.atan2(lb - la, lob - lo), h = Math.hypot(lb - la, lob - lo) * .25;
      const h1 = [lb - h * Math.sin(ang - .45), lob - h * Math.cos(ang - .45)], h2 = [lb - h * Math.sin(ang + .45), lob - h * Math.cos(ang + .45)];
      return [L.polyline([a.from, a.to], { color: '#e7eef3', weight: 2, opacity: .85, pane: 'vec' }), L.polyline([h1, a.to, h2], { color: '#e7eef3', weight: 2, opacity: .85, pane: 'vec' })]; });
  }
  // nuvens crescendo (satélite da NASA): círculo vazado e, tracejado, onde estaria em 60 min
  if (S.sat) M.layers.nucleos = comRumo(S.sat.cooling).flatMap(c => { const r = c.rumo, cor = ['vem', 'perto', 'talvez'].includes(r.classe) ? '#ff6bd5' : '#7fe3ff';
      return [...(r.track && r.classe !== 'parado' ? [L.polyline([[c.lat, c.lon], r.track], { color: cor, weight: 2, dashArray: '2 6', pane: 'vec' })] : []),
        L.circleMarker([c.lat, c.lon], { radius: 8, color: cor, weight: 2, fill: false, pane: 'vec' }).bindTooltip(`Nuvem crescendo (satélite, ${fmtT(S.sat.time)}): topo ${c.bt} °C, esfriou ${c.dbt} °C · ${c.km} km ${c.dir}${r.to ? ` · para ${r.to} a ${r.spd} km/h` : ''} · ${esc(rumoCurto(r, S.sat.time))}`)]; });
  // raios dos últimos 30 min: cor pela idade
  M.layers.raios = (S.raios ? S.raios.lista : []).map(r => { const min = (Date.now() - r.t) / 60000, c = min <= 5 ? '#ffffff' : min <= 15 ? '#ffd400' : '#ff7a1a';
    return L.circleMarker([r.la, r.lo], { radius: min <= 5 ? 3.5 : 2.5, stroke: false, fillColor: c, fillOpacity: .9, pane: 'vec', interactive: false, renderer: M.canvas || (M.canvas = L.canvas({ pane: 'vec' })) }); });
  M.layers.st = (S.stations || []).map(s => L.circleMarker([s.la, s.lo], { radius: 5, weight: 2, color: '#0a1218', fillColor: s.rain > 0 ? '#38a8ff' : '#b9c7d1', fillOpacity: .95 })
    .bindTooltip(`${esc(s.nome)}: ${f1(s.temp)}°, orvalho ${f1(s.dew)}°, rajada ${f0(s.gust)} km/h, chuva ${f1(s.rain)} mm (${fmtT(s.t)})`));
  M.layers.st = M.layers.st.concat(marcasPluv());
  buildTimeline(); applyLayers();
}
/* Pluviômetros no mapa (camada "Estações"): losango. Cidade daqui: um por aparelho com posição conhecida (Simepar e ANA),
   com a última hora que cada um mandou; as outras cidades do CEMADEN: um por cidade, com o valor usado (mediana).
   Azul = choveu na última hora medida; cinza = seco; vazado = dado com mais de 3 h. */
function marcasPluv() {
  const mk = (la, lo, mm, t, tip) => { const velho = Date.now() - t > 3 * 3600000, cor = mm > 0 ? '#38a8ff' : '#b9c7d1';
    return L.marker([la, lo], { icon: L.divIcon({ className: 'pluvmk', html: `<i style="background:${velho ? 'transparent' : cor};border-color:${velho ? cor : '#0a1218'}"></i>`, iconSize: [12, 12], iconAnchor: [6, 6] }) })
      .bindTooltip(tip + ` (${velho ? 'dado antigo, ' : ''}hora até ${fmtT(t)})`); };
  const out = [], PV = S.pluv, aqui = PV && PV.ponto.id, ja = new Set();
  if (PV) for (const h of [...PV.horas].reverse()) for (const e of h.est) {
    if (ja.has(e.cod) || !POS_PLUV[e.cod]) continue; ja.add(e.cod);
    out.push(mk(POS_PLUV[e.cod][0], POS_PLUV[e.cod][1], e.mm, h.t, `Pluviômetro ${esc(nomePluv(e.cod))}, ${esc(PV.ponto.nome)}: ${f1(e.mm)} mm na hora${e.fora ? ' (fora da conta: parece travado em zero)' : ''}`));
  }
  for (const c of S.pluvCid || []) {
    if (c.id === aqui && ja.size) continue; // a cidade daqui já está aparelho por aparelho
    out.push(mk(c.la, c.lo, c.rain, c.t, `Pluviômetro${c.n > 1 ? 's' : ''} de ${esc(c.nome)}${c.n > 1 ? ` (valor do meio de ${c.n})` : ''}: ${f1(c.rain)} mm na hora`));
  }
  return out;
}
function buildTimeline() {
  M.items = [...(M.radar || []).map((r, k, a) => ({ ...r, kind: 'r', now: k === a.length - 1 })), ...(on('proj') ? (M.fut || []).map(f => ({ ...f, kind: 'f' })) : [])];
  $('tslider').max = Math.max(0, M.items.length - 1); const nowI = M.items.findIndex(x => x.now); show(nowI >= 0 ? nowI : 0);
}
function applyLayers() {
  const m = M.map; if (!m) return;
  const tog = (arr, v) => (arr || []).forEach(l => { if (v && !m.hasLayer(l)) l.addTo(m); if (!v && m.hasLayer(l)) l.remove(); });
  tog(M.layers.fut, on('radar') && on('proj'));
  tog(M.layers.cells, on('cells')); tog(M.layers.nucleos, on('cells')); tog(M.layers.raios, on('raios')); tog(M.layers.arrows, on('arrows')); tog(M.layers.st, on('st'));
  show(M.i);
}
function show(i) {
  if (!M.items.length) { $('tlab').textContent = 'sem radar'; return; } i = Math.min(i, M.items.length - 1); M.i = i; const it = M.items[i];
  // Só o quadro visível e o próximo ficam no mapa: o RainViewer limita ~300 tiles por rajada por IP.
  // Os tiles têm cache de 48 h, então voltar a um quadro já visto não gera nova requisição.
  const nx = M.items[(i + 1) % M.items.length], m = M.map;
  const keep = (list, want, vis) => (list || []).forEach(r => { const w = vis && want.includes(r.layer); if (w && !m.hasLayer(r.layer)) r.layer.addTo(m); if (!w && m.hasLayer(r.layer)) r.layer.remove(); });
  keep(M.radar, [it.layer, nx.layer], on('radar'));
  (M.radar || []).forEach(r => r.layer.setOpacity(r.layer === it.layer ? .85 : 0)); (M.fut || []).forEach(r => r.layer.setOpacity(r.time === it.time && it.kind === 'f' ? .9 : 0));
  if (M.sat && M.sat.length) {
    const satAt = x => x.kind === 'f' ? Math.max(...M.satT) : M.satT.filter(t => t <= x.time).pop() ?? M.satT[0];
    const st = M.sat[0].robo ? M.sat[0].time : satAt(it), sn = M.sat[0].robo ? st : satAt(nx);
    keep(M.sat, M.sat.filter(s => s.time === st || s.time === sn).map(s => s.layer), on('sat'));
    const so = satMode() === 'ir' ? .6 : satMode() === 'robo' ? .75 : .8; M.sat.forEach(s => s.layer.setOpacity(s.time === st ? so : 0));
  }
  $('tslider').value = i; const lab = $('tlab'); lab.className = it.kind === 'f' ? 'fut' : '';
  lab.textContent = fmtT(it.time) + (it.kind === 'f' ? ' · projeção' : it.now ? ' · último' : '');
}

/* ---------------- células e satélite ---------------- */
function renderCells() {
  const N = S.radar; if (!N) { $('cells').innerHTML = '<p class="err">Radar indisponível.</p>'; return; }
  if (!N.cells.length) { $('cells').innerHTML = `<p>Nenhuma célula forte (≥40 dBZ) num raio de ~250 km. Eco máximo a menos de 50 km: ${N.max50 < 15 ? 'nenhum' : N.max50 + ' dBZ'}.</p>`; return; }
  $('cells').innerHTML = '<table><thead><tr><th>Célula</th><th>Distância</th><th>Indo para</th><th>Tendência</th><th>Chega?</th></tr></thead><tbody>' + N.cells.map(c =>
    `<tr${c.eta != null ? ' class="wet"' : ''}><td>${c.dbz} dBZ · ${f0(c.areaKm2)} km²</td><td>${c.km} km ${c.dir}</td><td>${c.to ? c.to + ' ' + c.spd + ' km/h' : '—'}</td><td>${c.trend || '—'}</td><td>${c.eta != null ? '~' + fmtT(N.time + c.eta * 60000) : c.away ? 'se afastando' : 'passa a ' + c.closest + ' km'}</td></tr>`).join('') + '</tbody></table>';
}
function renderSat() {
  const s = S.sat; if (!s) { $('satbox').innerHTML = `<p class="err">Satélite indisponível agora${S.satErr ? ' (' + esc(S.satErr) + ')' : ''}.</p>`; return; }
  const head = `<p class="sm">Imagem das ${fmtT(s.time)} (${s.age} min). Topo sobre você: <b>${Number.isFinite(s.here) ? f0(s.here) + ' °C' : 'céu limpo/sem dado'}</b>. Topo mais frio até 25 km: ${f0(s.min25)} °C; até 100 km: ${f0(s.min100)} °C${s.deep ? ' (convecção profunda)' : ''}.</p>`;
  const ps = S.prod && S.prod.sat;
  let robo = '';
  const naCaixaSat = ps && LOC.lat >= ps.caixa[0] && LOC.lat <= ps.caixa[2] && LOC.lon >= ps.caixa[1] && LOC.lon <= ps.caixa[3];
  if (ps && !naCaixaSat) robo = '<p class="sm mut">Satélite do robô (GOES-19 direto da NOAA): só cobre o Sul, SP, MS e arredores; o local escolhido fica fora.</p>';
  else if (ps) {
    const cres = comRumo((ps.crescendo || []).map(c => ({ ...c, d: kmBetween(LOC.lat, LOC.lon, c.lat, c.lon) })).filter(c => c.d <= 150).sort((a, b) => a.d - b.d));
    const vemR = cres.filter(c => c.rumo.classe === 'vem' || c.rumo.classe === 'perto');
    const frio = (ps.topos_frios || []).some(c => kmBetween(LOC.lat, LOC.lon, c.lat, c.lon) <= 100);
    robo = `<p class="sm">Robô (GOES-19 direto da NOAA, imagem das ${fmtT(ps.t)}): ${cres.length ? `${cres.length} núcleo(s) crescendo a até 150 km, o mais perto a ${f0(cres[0].d)} km (${dirTo(LOC.lat, LOC.lon, cres[0].lat, cres[0].lon)}, topo ${f0(cres[0].topo)} °C, esfriou ${f0(cres[0].esfriou)} °C; ${rumoCurto(cres[0].rumo, ps.t)})${cres[0].rumo.fonte ? `; ${vemR.length ? `${vemR.length} vindo para cá ou já perto` : 'nenhum vindo para cá'}` : ''}` : 'nenhum núcleo crescendo a até 150 km'}${frio ? '; topos ≤ −65 °C a até 100 km' : ''}${Number.isFinite(S.prod.topoAqui) ? `; topo sobre você: ${f0(S.prod.topoAqui)} °C` : ''}.</p>`;
  }
  const vs = ventoSite(), cr = Nowcast.rumo(s.cooling, LOC.lat, LOC.lon, { N: S.radar, vento: vs });
  const p1 = cr.length ? cr.reduce((a, b) => b.km < a.km ? b : a) : null, pr = Nowcast.rumoPrincipal(cr);
  const onde = c => `a ${c.km} km (${NOME_DIR[c.dir] || c.dir})`, hora = r => rumoHora(r, s.time) <= Date.now() + 5 * 60000 ? 'deve estar chegando agora' : `por volta das ${fmtT(rumoHora(r, s.time))}`;
  const pl = pr && rumoPlacar(pr.rumo.classe), plTxt = pl ? ` Nos últimos 30 dias, nessa situação, choveu aqui em até 2 h em ${pct(pl.freq_2h)} das vezes (${f0(pl.casos)} casos).` : '';
  const semRumo = pr && !pr.rumo.fonte && pr.rumo.classe !== 'perto';
  const [vc, vt] = !p1 ? ['t0', 'Sem nuvens em rápido desenvolvimento num raio de 150 km.']
    : semRumo ? (p1.km <= 30 ? ['t3', `Nuvem em rápido desenvolvimento próxima, ${onde(p1)}. Sem dado de deslocamento agora: não dá para dizer se vem para cá.`]
      : ['t1', `O núcleo em desenvolvimento mais próximo está ${onde(p1)}. Sem dado de deslocamento agora: não dá para dizer se vem para cá.`])
    : pr.rumo.classe === 'perto' ? ['t3', `Nuvem em rápido desenvolvimento perto daqui, ${onde(pr)}. Há possibilidade de pancada de chuva em curto prazo.`]
    : pr.rumo.classe === 'vem' ? [rumoHora(pr.rumo, s.time) - Date.now() <= 60 * 60000 ? 't3' : 't2', `Nuvem em rápido desenvolvimento ${onde(pr)}, vindo para cá a ~${pr.rumo.spd} km/h: ${hora(pr.rumo)}. Se continuar crescendo, pode trazer pancada de chuva.`]
    : pr.rumo.classe === 'talvez' ? ['t2', `Nuvem em rápido desenvolvimento ${onde(pr)} pode passar perto daqui (em ${Math.round(pr.rumo.pVem * 9)} de 9 trajetórias possíveis), ${hora(pr.rumo)}.`]
    : pr.rumo.classe === 'parado' && pr.km <= 30 ? ['t2', `Nuvem em rápido desenvolvimento quase parada, ${onde(pr)}. Se crescer para os lados, pode dar pancada aqui.`]
    : ['t1', `Nenhuma vem para cá. A mais próxima, ${onde(p1)}, ${p1.rumo.classe === 'passa' ? `passa a ${p1.rumo.passa} km ao ${NOME_DIR[p1.rumo.lado] || p1.rumo.lado}` : p1.rumo.classe === 'parado' ? 'está quase parada' : p1.rumo.classe === 'longe' ? 'levaria mais de 3 h para passar perto daqui' : 'está se afastando'}.`];
  const th = (t, x) => `<th>${t}<span class="exp">${x}</span></th>`;
  const fonte = pr && pr.rumo.fonte ? `<p class="mut xs" style="margin:4px 0 0">${esc(rumoFonte(pr.rumo, vs))}. Tempestade nova não anda só com o vento: vale melhor para a próxima hora.</p>` : '';
  const vemAqui = c => c.rumo.classe === 'vem' || c.rumo.classe === 'perto' || c.rumo.classe === 'talvez';
  $('satbox').innerHTML = `<div class="veredito ${vc}"><p><b>Situação atual:</b> ${esc(vt + (pr && pr.rumo.fonte ? plTxt : ''))}</p>${fonte}</div>` + head + robo + (cr.length ? '<div class="scroll"><table><thead><tr>' + th('Onde', 'distância e direção') + th('Indo para', 'direção e velocidade') + th('Vem para cá?', 'passa a ≤15 km em até 3 h') + th('Topo', 'mais negativo = mais alta') + th('Esfriou', 'em 20 min; mais = sobe mais rápido') + th('Área', 'tamanho') + '</tr></thead><tbody>' + cr.map(c => `<tr${vemAqui(c) ? ' class="perto"' : ''}><td>${c.km} km ${c.dir}</td><td>${c.rumo.to ? c.rumo.to + ' ' + c.rumo.spd + ' km/h' : '—'}</td><td>${esc(rumoCurto(c.rumo, s.time))}</td><td>${c.bt} °C</td><td>${c.dbt} °C</td><td>${f0(c.areaKm2)} km²</td></tr>`).join('') + '</tbody></table></div><p class="mut xs">Linhas destacadas: vindo para cá, talvez vindo ou já perto. Horários contados a partir da imagem do satélite. Direções: N norte, S sul, L leste, O oeste (NE = nordeste e assim por diante).</p>' : '');
}

/* ---------------- previsão ---------------- */
function renderHourly() {
  const el = $('hourly'), B = S.blend; if (!B) { el.innerHTML = '<p class="err">Ensembles indisponíveis.</p>'; return; }
  const H = B.hours, W = el.clientWidth, Hh = el.clientHeight, pl = 36, pr = 40, pt = 14, pb = 28, n = H.length, bw = (W - pl - pr) / n;
  const y = p => pt + (1 - p) * (Hh - pt - pb), mx = Math.max(4, ...H.map(h => h.p90)), ym = v => pt + (1 - Math.min(v, mx) / mx) * (Hh - pt - pb);
  const col = p => p < .15 ? '#2b6a55' : p < .4 ? '#3b7fb0' : p < .7 ? '#d9b400' : '#ff8a00';
  let s = `<svg viewBox="0 0 ${W} ${Hh}" role="img" aria-label="Chance de chuva por hora">`;
  for (const p of [0, .25, .5, .75, 1]) s += `<line x1="${pl}" x2="${W - pr}" y1="${y(p)}" y2="${y(p)}" stroke="#1f303d"/><text x="${pl - 6}" y="${y(p) + 4}" fill="#8aa2b2" font-size="11" text-anchor="end">${p * 100}%</text>`;
  s += `<text x="${W - 2}" y="${pt - 2}" fill="#8aa2b2" font-size="11" text-anchor="end">${Math.round(mx)} mm</text>`;
  let line = '';
  H.forEach((h, i) => {
    const x = pl + i * bw;
    s += `<rect x="${x + 1}" y="${y(h.p)}" width="${Math.max(1, bw - 2)}" height="${y(0) - y(h.p)}" rx="2" fill="${col(h.p)}"${h.w > .05 ? ' stroke="#fff" stroke-width="1.2"' : ''}><title>${fmtHH(h.start)}–${fmtHH(h.end)}: ${pct(h.p)} (ensembles ${pct(h.pe)}${h.pn != null ? ', radar ' + pct(h.pn) + ', peso do radar ' + pct(h.w) : ''}) · mediana ${f1(h.med)} mm · cenário chuvoso ${f1(h.p90)} mm</title></rect>`;
    if (h.p90 >= .3) s += `<circle cx="${x + bw / 2}" cy="${ym(h.p90)}" r="2.6" fill="#fff" opacity=".85"/>`;
    line += `${i ? 'L' : 'M'}${x + bw / 2},${ym(h.mm)}`;
    if (i % (W < 560 ? 4 : 2) === 0) s += `<text x="${x + bw / 2}" y="${Hh - 9}" fill="#8aa2b2" font-size="11" text-anchor="middle">${fmtHH(h.start)}</text>`;
  });
  s += `<path d="${line}" fill="none" stroke="#9fdcff" stroke-width="2"/><line x1="${pl}" x2="${W - pr}" y1="${y(.5)}" y2="${y(.5)}" stroke="#e7eef3" stroke-dasharray="3 4" opacity=".45"/></svg>`;
  el.innerHTML = s;
}
function dryWindow() {
  const B = S.blend, N = S.radar; S.dry = ''; if (!B) return;
  const H = B.hours, dry = h => h && h.p < .25; let k = H.findIndex((h, i) => dry(h) && dry(H[i + 1]));
  if (k < 0) { S.dry = 'Sem janela seca de 2h confiável nas próximas 24h.'; return; }
  let e = k; while (e + 1 < H.length && dry(H[e + 1])) e++;
  const raining = N && N.raining, agora = k === 0 && !raining;
  // "de amanhã" quando o horário cai no outro dia (sem isso, "agora até ~03h" às 03:50 parecia erro)
  const diaDe = ms => new Date(ms).toLocaleDateString('pt-BR', { timeZone: S.tz }), am = ms => diaDe(ms) === diaDe(Date.now()) ? '' : ' de amanhã';
  if (e === H.length - 1) { S.dry = agora ? 'Sem chuva relevante prevista nas próximas 24 horas (chance abaixo de 25% em todas as horas).' : `Próxima janela seca: a partir das ${fmtHH(H[k].start)}${am(H[k].start)}, até o fim das próximas 24 horas.`; return; }
  S.dry = agora ? `Janela seca: agora até ~${fmtHH(H[e].end)}${am(H[e].end)}.` : `Próxima janela seca: ${fmtHH(H[k].start)}${am(H[k].start)} até ~${fmtHH(H[e].end)}${am(H[e].end)}.`;
}
function renderVerif() {
  const V = S.verif; if (!V) { $('verif').innerHTML = '<p class="mut">Sem radar suficiente para comparar agora.</p>'; return; }
  $('verif').innerHTML = `<p class="sm" style="margin:0 0 6px">Últimos ${V.mins} min: o radar mediu <b>${f1(V.obs)} mm</b>.</p><table><thead><tr><th>Modelo</th><th>Previu</th><th>Resultado</th><th>Peso</th></tr></thead><tbody>` +
    V.rows.sort((a, b) => b.skill - a.skill).map(r => `<tr><td>${r.label}</td><td>${f1(r.mod)} mm</td><td class="${r.verdict.startsWith('acertou') ? 't0' : 't3'}">${r.verdict}</td><td>${r.fam ? fx2(r.w) : '—'}</td></tr>`).join('') + '</tbody></table><p class="mut xs">Comparação de poucas horas num ponto: serve para ajustar pesos com moderação (de ×0,5 a ×1,5), não para eleger um modelo.</p>';
}
function renderEnsFam() {
  const B = S.blend; if (!B) { $('ensfam').innerHTML = '<p class="err">Indisponível.</p>'; return; }
  const c = p => `<td class="${tier(p)[1]}">${pct(p)}</td>`;
  $('ensfam').innerHTML = '<table><thead><tr><th>Ensemble</th><th>0–3h</th><th>3–6h</th><th>6–12h</th><th>12–24h</th><th>24h (mediana)</th></tr></thead><tbody>' +
    B.famTab.map(f => `<tr><td>${f.name} <span class="mut xs">${f.n} · ${fx2(f.w)}</span></td>${c(f.p03)}${c(f.p36)}${c(f.p612)}${c(f.p1224)}<td>${f1(f.med24)} mm</td></tr>`).join('') + '</tbody></table>';
}
function renderModels() {
  const D = S.det; if (!D) { $('models').innerHTML = '<p class="err">Modelos indisponíveis.</p>'; return; }
  const cols = [...Array(12)].map((_, k) => D.i0 + 1 + k).filter(j => j < D.T.length);
  const cell = v => { if (v == null) return '<td class="c mut">·</td>'; const a = Math.min(1, v / 8); return `<td class="c" style="background:${v < .1 ? 'transparent' : `rgba(56,168,255,${.18 + a * .75})`}">${v < .1 ? '<span class="mut">0</span>' : f1(v)}</td>`; };
  const sum = (a, j0, j1) => a.slice(j0, j1 + 1).reduce((s, v) => s + (v || 0), 0);
  let h = '<table class="heat"><thead><tr><th>Modelo</th>' + cols.map(j => `<th style="text-align:center">${fmtHH(D.T[j] - 3600e3)}</th>`).join('') + '<th>12h</th><th>24h</th><th>Trovoada?</th></tr></thead><tbody>';
  for (const [m, label] of DET) { const a = D.h['precipitation_' + m]; if (!a || a.every(v => v == null)) continue; const wc = D.h['weather_code_' + m] || [];
    h += `<tr><td>${label}</td>${cols.map(j => cell(a[j])).join('')}<td>${f1(sum(a, D.i0 + 1, D.i0 + 12))}</td><td>${f1(sum(a, D.i0 + 1, D.i0 + 24))}</td><td>${!wc.length ? '<span class="mut">—</span>' : wc.slice(D.i0 + 1, D.i0 + 13).some(v => v >= 95) ? 'sim' : 'não'}</td></tr>`; }
  $('models').innerHTML = h + '</tbody></table><p class="mut xs">Coluna = chuva na hora que começa no horário indicado.' + (S.wrf ? ` WRF 7 km (INPE) = modelo brasileiro, rodada das ${S.wrf.rodada.slice(11, 13)} UTC de ${S.wrf.rodada.slice(8, 10)}/${S.wrf.rodada.slice(5, 7)} (1 por dia; chega ~3h da manhã, horário de Brasília).` : '') + '</p>';
}

/* ---------------- placar do robô ---------------- */
const PL = { jan: '30d', banda: 'todas' };
const notaTxt = b => b == null ? '—' : (b > 0 ? '+' : '') + Math.round(b * 100);
const JAN_MIN = { n: 100, dias: 3 }; // abaixo disso a conferência das janelas é "amostra pequena"
const JAN_NOME = { 1: 'Próxima 1 h', 3: 'Próximas 3 h', 6: 'Próximas 6 h', 12: 'Próximas 12 h' };
/* (i) Janelas do topo: a chance de chover na próxima 1/3/6/12 h (o número grande), conferida pelo robô. */
function placarJanelas(P) {
  const J = P.janelas || {}, ks = [1, 3, 6, 12], m = k => J[k] && J[k][PL.jan];
  if (!ks.some(m)) return `<p class="sm">Ainda sem casos conferidos. O robô começou a gravar essas chances em 05/12/2026; cada uma só é conferida depois que o período inteiro passa e há medição de chuva em todas as horas.</p>`;
  const veredito = x => x.bss == null ? '' : x.bss >= .1 ? 'melhor que um palpite pela frequência média de chuva' : x.bss >= 0 ? 'quase igual a um palpite pela frequência média de chuva' : 'por enquanto pior que um palpite pela frequência média de chuva';
  const rumo = x => x.freq_prev < x.freq_obs - .05 ? 'subestimou a chuva' : x.freq_prev > x.freq_obs + .05 ? 'exagerou na chuva' : 'na medida, em média';
  const peq = x => x.n < JAN_MIN.n || (x.dias_chuva ?? 0) < JAN_MIN.dias;
  const li = ks.map(k => { const x = m(k); if (!x) return `<li><b>${JAN_NOME[k]}</b>: ainda sem casos conferidos.</li>`;
    return `<li><b>${JAN_NOME[k]}</b>: o painel deu em média <b>${pct(x.freq_prev)}</b> de chance e choveu em <b>${pct(x.freq_obs)}</b> das vezes (${rumo(x)}); ${veredito(x)}.${peq(x) ? ` <span class="t2">Amostra pequena (${x.n.toLocaleString('pt-BR')} casos, ${x.dias_chuva ?? 0} dia(s) com chuva): ainda não dá para concluir.</span>` : ''}</li>`; }).join('');
  const tab = `<div class="scroll"><table><thead><tr><th>Janela</th><th title="Brier skill score × 100">Nota</th><th>Chance média dita</th><th>Choveu</th><th>Acertou chove/não</th><th>Viu a chuva</th><th>Alarme falso</th><th>Casos</th><th>Dias com chuva</th></tr></thead><tbody>${ks.map(k => { const x = m(k);
    return x ? `<tr><td>${k} h</td><td>${notaTxt(x.bss)}</td><td>${pct(x.freq_prev)}</td><td>${pct(x.freq_obs)}</td><td>${pct(x.acerto)}</td><td>${pct(x.pod)}</td><td>${pct(x.far)}</td><td>${x.n.toLocaleString('pt-BR')}</td><td>${x.dias_chuva ?? '—'}</td></tr>` : `<tr><td>${k} h</td><td colspan="8" class="mut">sem casos</td></tr>`; }).join('')}</tbody></table></div>`;
  const conf = ks.filter(k => J[k] && (J[k].confiabilidade || []).length).map(k => J[k].confiabilidade.map((f, i) => `<tr><td>${i ? '' : k + ' h'}</td><td>${Math.round(f.de * 100)}–${Math.round(f.ate * 100)}%</td><td>${pct(f.prevista)}</td><td>${pct(f.observada)}</td><td>${f.n.toLocaleString('pt-BR')}</td></tr>`).join('')).join('');
  return `<ul class="sm erros" style="max-width:85ch">${li}</ul>` + dobra('janelas', 'Tabela técnica das janelas', tab + (conf ? `<p class="mut xs" style="margin:10px 0 4px">Confiabilidade (30 dias): quando a chance dita caiu em cada faixa, em quantas vezes choveu.</p><div class="scroll"><table><thead><tr><th>Janela</th><th>Faixa dita</th><th>Média dita</th><th>Choveu</th><th>Casos</th></tr></thead><tbody>${conf}</tbody></table></div>` : '')
    + `<p class="mut xs">Conferida nas horas cheias a partir da 1ª hora que começa depois da previsão (a hora em andamento não entra); evento = 0,2 mm ou mais em alguma hora do período; casos = previsões × pontos com medição em todas as horas do período.</p>`);
}
/* (ii) Temperatura e rajada: erro de cada fonte contra a estação do INMET do ponto. Devolve um cartão por variável. */
const TEMPO_MIN_N = 48; // horas conferidas por fonte abaixo das quais o ranking é "amostra pequena"
function placarTempo(P) {
  const T = P.tempo || {}, quando = (PL.jan === '7d' ? 'Últimos 7 dias' : 'Últimos 30 dias') + (PL.banda !== 'todas' ? `, previsões feitas com ${esc(PL.banda)} h de antecedência` : '');
  const VARS = [['t2m', 'Temperatura: quem erra menos', '°C', 1, ['prevê mais quente', 'prevê mais frio'], .3, 'temperatura no fim da hora'],
    ['rajada', 'Rajada de vento: quem erra menos', 'km/h', 0, ['prevê mais vento', 'prevê menos vento'], 2, 'rajada = a maior da hora']];
  return VARS.map(([k, tit, un, dec, [mais, menos], lim, regua]) => {
    const fmt = v => (dec ? f1(v) : f0(v)) + ' ' + un, r = v => Math.round(v * (dec ? 10 : 1));
    const fmtVies = v => r(v) === 0 ? fmt(0) : (v > 0 ? '+' : '') + fmt(v); // sem "-0 km/h"
    const tend = v => Math.abs(v) < lim ? 'sem tendência clara' : v > 0 ? mais : menos;
    const L = Object.entries(T[k] || {}).map(([id, f]) => ({ id, nome: f.nome, m: f[PL.jan] && f[PL.jan][PL.banda] })).filter(x => x.m && x.m.n).sort((a, b) => a.m.mae - b.m.mae);
    const cab = `<h3 style="margin-top:0">${tit} <a class="comolink" href="#como-temp">como?</a></h3><p class="mut xs" style="margin:0 0 8px">${quando}. Previsão de cada modelo × o que a estação do INMET do ponto mediu (${regua}). Erro médio = quanto errou, para mais ou para menos: quanto menor, melhor.</p>`;
    if (!L.length) return cab + `<p class="sm">Ainda sem horas conferidas${PL.banda !== 'todas' ? ' neste prazo' : ''}. O robô começou a conferir em 05/12/2026.</p>`;
    const best = L.filter(x => x.id !== 'painel')[0], pn = L.find(x => x.id === 'painel'), nMax = Math.max(...L.map(x => x.m.n));
    const frase = [best ? `Quem menos errou foi <b>${esc(best.nome)}</b> (erro médio de ${fmt(best.m.mae)}).` : '',
      pn ? `Este painel (mediana dos modelos, o número mostrado no site) errou em média <b>${fmt(pn.m.mae)}</b> e ${tend(pn.m.vies)}${best && pn.m.mae <= best.m.mae ? ', melhor que qualquer modelo sozinho' : ''}.` : '',
      nMax < TEMPO_MIN_N ? `<span class="t2">Amostra pequena (${nMax} horas conferidas): ainda não dá para dizer quem é melhor.</span>` : ''].filter(Boolean).join(' ');
    return cab + `<p class="sm">${frase}</p><div class="scroll"><table><thead><tr><th>Fonte</th><th>Erro médio</th><th title="previsto − medido, em média">Viés</th><th>Horas</th></tr></thead><tbody>${L.map(x => `<tr${x.id === 'painel' ? ' class="wet"' : ''}><td>${esc(x.id === 'painel' ? 'Este painel' : x.nome)}${best && x.id === best.id ? ' <span class="selo">menor erro</span>' : ''}</td><td>${fmt(x.m.mae)}</td><td title="${tend(x.m.vies)}">${fmtVies(x.m.vies)}</td><td>${x.m.n.toLocaleString('pt-BR')}</td></tr>`).join('')}</tbody></table></div>`
      + `<p class="mut xs">Viés positivo: ${mais}; negativo: ${menos.replace('prevê ', '')}. Linha azul: este painel. A hora que estava em andamento quando a previsão saiu não entra.</p>`;
  });
}
/* Efeito da calibração nas previsões reais (calibracao.efeito): nota sem × com a correção, por prazo. */
function placarEfeito(C) {
  const E = C && C.efeito; if (!E) return '';
  const off = C.bandas_off || [];
  const L = Combina.BANDAS.filter(b => E[b]).map(b => { const e = E[b];
    return `<tr><td>${b} h</td><td>${notaTxt(e.bss_antes)}</td><td>${notaTxt(e.bss_depois)}</td><td>${e.n.toLocaleString('pt-BR')} <span class="mut xs">(${e.horas_chuva} h com chuva, ${e.dias_chuva} dia(s))</span></td><td>${off.includes(b) ? '<span class="t3">desligada: piorou</span>' : C.aplicar ? 'ligada' : 'desligada'}</td></tr>`; });
  return L.length ? `<p class="mut xs" style="margin:12px 0 4px">A correção ajuda? Nota das previsões reais em que ela estava ligada, sem e com a correção. Com poucos dias de chuva o resultado ainda muda muito; ela só é desligada num prazo com ≥100 casos e ≥10 horas com chuva em ≥3 dias.</p><div class="scroll"><table><thead><tr><th>Prazo</th><th>Nota sem</th><th>Nota com</th><th>Casos</th><th>Situação</th></tr></thead><tbody>${L.join('')}</tbody></table></div>` : '';
}
const ABERTO = {}; // blocos dobráveis que são redesenhados: lembra quais estavam abertos
// (o ontoggle inline antigo procurava ABERTO no escopo global, que não existe: dava ReferenceError e nunca lembrava)
const dobra = (k, titulo, html) => `<details class="ajuda" data-dobra="${k}" ${ABERTO[k] ? 'open' : ''}><summary>${titulo}</summary><div>${html}</div></details>`;
document.addEventListener('toggle', e => { const k = e.target && e.target.dataset && e.target.dataset.dobra; if (k) ABERTO[k] = e.target.open; }, true); // "toggle" não sobe: escuta na captura
// Desenhos que medem a largura da caixa: dentro de um bloco fechado ela mede 0, então redesenha ao abrir.
document.addEventListener('toggle', e => { const d = e.target; if (!d.open || !d.querySelector) return;
  if (d.querySelector('#calfig') && S.placar) try { drawCal($('calfig'), S.placar.calibracao); } catch (er) {} }, true);

/* Explicações: cada bloco tem um botão "?" (aria-controls = painel .explica) que mostra o "Como interpretar" e a legenda
   técnica juntos; tudo começa fechado. A chave "Explicações" do topo abre ou fecha todas e fica guardada no aparelho.
   EXP[id] guarda a escolha de cada painel (vale também para os que o JS redesenha, como o do gráfico do Resumo). */
let EXP_TODAS = false; try { EXP_TODAS = localStorage.getItem('explicacoes') === '1'; } catch (e) {}
const EXP = {};
function expAberta(id) { return id in EXP ? EXP[id] : EXP_TODAS; }
function setExplica(b, on) { const p = document.getElementById(b.getAttribute('aria-controls')); if (!p) return; p.hidden = !on; b.setAttribute('aria-expanded', on ? 'true' : 'false'); }
function aplicaExplica(root) { (root || document).querySelectorAll('.qbtn[aria-controls]').forEach(b => setExplica(b, expAberta(b.getAttribute('aria-controls')))); }
function qbtn(id, rotulo) { return `<button class="qbtn" type="button" aria-expanded="${expAberta(id)}" aria-controls="${id}" aria-label="${rotulo}">?</button>`; }
function explica(id, html) { return `<div class="explica" id="${id}"${expAberta(id) ? '' : ' hidden'}>${html}</div>`; }
function marcaExplicaTodas() { const b = $('btnExplica'); if (!b) return; b.textContent = EXP_TODAS ? 'Explicações: à mostra' : 'Explicações: escondidas'; b.setAttribute('aria-pressed', EXP_TODAS ? 'true' : 'false'); b.classList.toggle('on', EXP_TODAS); }
document.addEventListener('click', e => { const b = e.target.closest && e.target.closest('.qbtn[aria-controls]'); if (!b) return;
  const id = b.getAttribute('aria-controls'), on = b.getAttribute('aria-expanded') !== 'true'; EXP[id] = on; setExplica(b, on); });
// Link para algo dentro de um bloco fechado (ex.: "Ver cada um" dos pluviômetros): abre o caminho antes de rolar.
function revela(el) { for (let p = el; p && p !== document.body; p = p.parentElement) {
  if (p.tagName === 'DETAILS' && !p.open && p !== el) p.open = true;
  if (p.classList && p.classList.contains('explica') && p.hidden) { const b = document.querySelector(`.qbtn[aria-controls="${p.id}"]`); EXP[p.id] = true; if (b) setExplica(b, true); else p.hidden = false; } } }
document.addEventListener('click', e => { const a = e.target.closest && e.target.closest('a[href^="#"]'); if (!a) return;
  const h = a.getAttribute('href'); if (h.length < 2 || h.startsWith('#como-')) return; // os "como?" são do como.js
  const el = document.getElementById(h.slice(1)); if (el) revela(el); });
function renderPlacar() {
  const P = S.placar, el = $('placarbox'); if (!el) return;
  const d = roboKm(), aviso = d <= 15 ? ''
    : d <= ROBO.raio ? `<p class="sm">📍 O placar é medido em <b>${ROBO.nome}</b>, nas estações do INMET até 150 km e em cidades com pluviômetro até 200 km de lá (o local escolhido fica a ${f0(d)} km). Os pesos aprendidos são usados aqui porque o clima é parecido, mas não foram conferidos neste ponto.</p>`
    : `<p class="sm b-orange" style="padding:8px 10px;border:1px solid;border-radius:8px">📍 Este placar é de <b>${ROBO.nome}/PR</b> e arredores, a ${f0(d)} km do local escolhido. Por isso os pesos e a calibração do robô <b>não</b> estão sendo usados aqui: a previsão deste local usa a verificação das últimas 2 h contra o radar daqui.</p>`;
  if (!P || !P.casos) {
    $('nowbox').innerHTML = '<p class="mut">Ainda sem casos verificados.</p>';
    el.innerHTML = aviso + `<p>O robô já está guardando as previsões e medindo a chuva${P ? ` (atualizado às ${fmtT(Date.parse(P.gerado))})` : ''}. O primeiro placar aparece depois que as horas previstas passarem; ele só fica confiável depois de algumas semanas com chuva.</p>`; return;
  }
  // pontos principais um a um; as cidades do CEMADEN (só para o placar) resumidas numa linha
  const vtxt = p => Object.entries(p.verdade || {}).map(([f, n]) => `${esc(f)}: ${n}`).join(', ') || 'sem casos';
  const cids = (P.pontos || []).filter(p => p.tipo === 'cemaden'), cComCaso = cids.filter(p => Object.keys(p.verdade || {}).length);
  const pts = (P.pontos || []).filter(p => p.tipo !== 'cemaden').map(p => `${esc(p.nome)} (${vtxt(p)})`).join(' · ')
    + (cids.length ? ` · mais ${cids.length} cidades com pluviômetro do CEMADEN até 200 km (${cComCaso.length} já com horas verificadas)` : '');
  // erro da chegada por prazo ("disse 120 min: errou quanto?")
  const porPrazo = l => (l || []).map(b => `${b.de}–${b.ate} min: ${f0(b.erro_mediano_min)} min de erro, em média chega ${b.vies_min >= 0 ? f0(b.vies_min) + ' min depois' : f0(-b.vies_min) + ' min antes'}${b.na_faixa != null ? `, ${pct(b.na_faixa)} na faixa` : ''} (${b.casos})`).join('; ');
  const bt = (k, v, l) => `<button type="button" class="tab" data-pl="${k}" data-v="${v}" aria-pressed="${PL[k] === v}">${l}</button>`;
  const nota = m => m && m.bss != null ? Math.round(m.bss * 100) : null;
  const fontes = (P.fontes || []).map(f => ({ f, m: f[PL.jan] && f[PL.jan][PL.banda] })).filter(x => x.m && x.m.n >= 5).sort((a, b) => (b.m.bss ?? -9) - (a.m.bss ?? -9));
  const bar = v => v == null ? '' : `<span class="plbar"><i style="width:${Math.max(2, Math.min(100, (v + 100) / 2))}%;background:${v >= 20 ? 'var(--ok)' : v >= 0 ? 'var(--y)' : 'var(--r)'}"></i></span>`;
  const linhas = fontes.map(({ f, m }) => `<tr${f.id === 'painel' ? ' class="wet"' : ''}><td>${esc(f.nome)}${f.tipo === 'ens' && !/^ensemble/i.test(f.nome) ? ' <span class="mut xs">ensemble</span>' : f.tipo === 'det' ? ' <span class="mut xs">modelo</span>' : ''}</td><td>${nota(m) == null ? '—' : (nota(m) > 0 ? '+' : '') + nota(m)} ${bar(nota(m))}</td><td>${pct(m.acerto)}</td><td>${pct(m.pod)}</td><td>${pct(m.far)}</td><td>${m.mae_mm == null ? '—' : f1(m.mae_mm) + ' mm'}</td><td class="wrap">${esc(f.tendencia || '—')}</td><td>${m.n.toLocaleString('pt-BR')}</td></tr>`).join('');
  const fams = Object.keys(P.pesos_detalhe || {}).sort();
  const pesos = fams.length ? `<table><thead><tr><th>Família</th>${Combina.BANDAS.map(b => `<th>${b} h</th>`).join('')}</tr></thead><tbody>${fams.map(f => `<tr><td>${esc(f)}</td>${Combina.BANDAS.map(b => { const w = P.pesos[f] && P.pesos[f][b], d = P.pesos_detalhe[f][b]; return `<td>${w ? fx2(w) : '<span class="mut">×1 (poucos casos)</span>'}${d ? ` <span class="mut xs">${Math.round(d.confianca * 100)}%</span>` : ''}</td>`; }).join('')}</tr>`).join('')}</tbody></table>` : '<p class="mut">Ainda sem casos suficientes: o painel usa a verificação das últimas 2 h contra o radar.</p>';
  const N = P.nowcast || {};
  let nc = `<ul class="sm erros"><li>Chove ou não na próxima 1 h: ${N.casos_1h ? `acertou <b>${pct(N.acerto_1h)}</b> (${N.casos_1h.toLocaleString('pt-BR')} casos)` : 'ainda sem casos'}.</li><li>Horário de chegada da chuva: ${N.casos_chegada ? `erro típico de <b>${f0(N.chegada_erro_mediano_min)} min</b>; em média a chuva chega ${N.chegada_vies_min >= 0 ? f0(N.chegada_vies_min) + ' min depois' : f0(-N.chegada_vies_min) + ' min antes'} do previsto (${N.casos_chegada} casos, ${N.chegada_falso_alarme} alarme(s) falso(s))` : 'ainda sem casos'}.</li>`
    + (N.chegada_por_prazo && N.chegada_por_prazo.length ? `<li>Chegada por prazo (radar): quanto antes avisou e quanto errou (entre parênteses, nº de casos).<ul>${porPrazo(N.chegada_por_prazo).split('; ').map(x => `<li>${x}</li>`).join('')}</ul></li>` : '')
    + `<li>Chegada conferida <b>no chão</b> (pluviômetros do CEMADEN a até 5 km do ponto): ${N.chao_casos ? `erro típico de <b>${f0(N.chao_erro_mediano_min)} min</b>, em média ${N.chao_vies_min >= 0 ? f0(N.chao_vies_min) + ' min depois' : f0(-N.chao_vies_min) + ' min antes'} do previsto${N.chao_na_faixa != null ? `, ${pct(N.chao_na_faixa)} dentro da faixa` : ''} (${N.chao_casos} casos, ${N.chao_falso_alarme} sem chuva no pluviômetro)${N.chao_por_prazo && N.chao_por_prazo.length > 1 ? `. Por prazo: ${porPrazo(N.chao_por_prazo)}` : ''}` : `ainda sem casos${N.chao_pontos ? ` (${N.chao_pontos} pontos com pluviômetro perto)` : ''}`}${N.chao_casos_sem_horario ? `. Choveu no pluviômetro em até 2 h sem o site dar horário: ${N.chao_chuva_sem_aviso} de ${N.chao_casos_sem_horario}` : ''}. <a class="comolink" href="#como-chao">como?</a></li>`
    + `<li>A chuva caiu dentro da faixa mostrada ("entre 12:00 e 12:40"): ${N.chegada_casos_faixa ? `<b>${pct(N.chegada_na_faixa)}</b> das vezes (${N.chegada_casos_faixa} casos; a meta é ~80%)` : 'ainda sem casos'}.</li>`
    + `<li>Chuva que veio sem aviso (o site não deu horário e choveu em até 2 h): ${N.casos_sem_horario ? `${N.chuva_sem_aviso} de ${N.casos_sem_horario} casos` : 'ainda sem casos'}.</li>`
    + `<li>"Deve parar por volta das…": ${N.fim_casos_faixa ? `parou dentro da faixa <b>${pct(N.fim_na_faixa)}</b> das vezes (${N.fim_casos_faixa} casos; meta ~80%)` + (N.fim_casos_erro ? `; erro típico de ${f0(N.fim_erro_mediano_min)} min, em média ${N.fim_vies_min >= 0 ? f0(N.fim_vies_min) + ' min depois' : f0(-N.fim_vies_min) + ' min antes'} do previsto` : '') : 'ainda sem casos'}${N.fim_mais3h_casos ? `. "Mais de 3 horas": certo em ${pct(N.fim_mais3h_acerto)} (${N.fim_mais3h_casos} casos)` : ''}.</li>`
    + `<li>Força da chuva (fraca, moderada, forte, muito forte) no momento mais forte: ${N.forca_casos ? `acertou a classe em <b>${pct(N.forca_acerto)}</b> e errou por no máximo uma classe em ${pct(N.forca_ate1classe)} (${N.forca_casos} casos)` : 'ainda sem casos'}.</li>`
    + `<li>"Esta chuva tem raios": ${N.raios_casos_aviso ? `houve raio a até 15 km em <b>${pct(N.raios_aviso_certo)}</b> das vezes (${N.raios_casos_aviso} avisos)` : 'ainda sem casos'}${N.raios_casos_sem_aviso ? `. Trovoada sem aviso (chovia ou a chuva vinha, o site não falou de raios e houve raio a até 15 km): ${N.raios_trovoada_sem_aviso} de ${N.raios_casos_sem_aviso} casos` : ''}${N.raios_trovoadas ? `; ${pct(N.raios_trovoadas_avisadas)} das ${N.raios_trovoadas} trovoadas foram avisadas` : ''}. <a class="comolink" href="#como-tipo">como?</a></li></ul>`;
  nc = nc.replace(/<li>((?:[^<]|<\/?b>)+?):(?= )/g, '<li><b>$1</b>:');
  const liErro = e => `<li><span class="${e.tipo.startsWith('não') ? 't3' : 't1'}">${esc(e.tipo)}</span> — ${esc(e.texto)}</li>`, lista = (P.erros || []).slice(0, 15);
  const erros = lista.length ? `<ul class="sm erros">${lista.slice(0, 3).map(liErro).join('')}</ul>` + (lista.length > 3 ? dobra('erros', `Ver mais ${lista.length - 3} erros`, `<ul class="sm erros">${lista.slice(3).map(liErro).join('')}</ul>`) : '') : '<p class="mut sm">Nenhum erro grande registrado na janela.</p>';
  // à vista só 3 números; o placar inteiro fica num bloco fechado
  const fp = (P.fontes || []).find(f => f.id === 'painel'), m30 = fp && fp['30d'] && fp['30d'].todas;
  const melhorDe = jan => (P.fontes || []).filter(f => f.id !== 'painel' && f[jan] && f[jan].todas && f[jan].todas.n >= 50 && f[jan].todas.bss != null).sort((a, b) => b[jan].todas.bss - a[jan].todas.bss)[0];
  const mjan = melhorDe('7d') ? '7d' : '30d', mf = melhorDe(mjan);
  const caixa = (num, txt) => `<div><div class="num">${num}</div><p>${txt}</p></div>`;
  const destaque = `<div class="destaque">`
    + caixa(m30 && m30.acerto != null ? pct(m30.acerto) : '—', `das horas o painel acertou se ia chover ou não (30 dias${m30 ? `, ${m30.n.toLocaleString('pt-BR')} horas, a maioria sem chuva` : ''})`)
    + caixa(m30 ? notaTxt(m30.bss) : '—', 'nota do painel em 30 dias (0 = igual a chutar pela frequência média de chuva; 100 = perfeito)')
    + caixa(mf ? esc(mf.nome) : '—', mf ? `acerta mais ${mjan === '7d' ? 'nos últimos 7 dias' : 'nos últimos 30 dias'} (nota ${notaTxt(mf[mjan].todas.bss)}), entre os modelos e ensembles` : 'quem acerta mais: ainda sem casos suficientes')
    + `</div>`;
  el.innerHTML = aviso + destaque + dobra('placar-todo', 'Ver o placar completo: cada fonte, a chance do topo, temperatura, rajada, pesos e calibração', `<p class="sm">${P.casos.toLocaleString('pt-BR')} horas verificadas (${(P.casos_chuva || 0).toLocaleString('pt-BR')} com chuva) nos últimos ${P.janela_dias} dias${P.horas_sem_eco ? ` (${P.horas_sem_eco} horas de pluviômetro ficaram de fora: marcaram chuva fraca sem nenhum eco no radar, provável defeito do aparelho)` : ''}. Atualizado às ${fmtT(Date.parse(P.gerado))}. Pesos e calibração em uso agora: <b>${S.blend && S.blend.fontePeso === 'placar' ? 'aprendidos pelo robô' : 'verificação de 2 h contra o radar'}</b>${placarAqui() && P.calibracao && P.calibracao.aplicar ? ', com calibração das probabilidades' + ((P.calibracao.bandas_off || []).length ? ` (menos no prazo de ${P.calibracao.bandas_off.map(esc).join(', ')} h, onde ela piorou a nota)` : '') : ''}.</p>
    <div class="tabs">${bt('jan', '7d', '7 dias')}${bt('jan', '30d', '30 dias')} <span style="width:12px"></span>${bt('banda', 'todas', 'Todos os prazos')}${Combina.BANDAS.map(b => bt('banda', b, b + ' h')).join('')}</div>
    <div class="scroll"><table><thead><tr><th>Fonte</th><th title="Brier skill score × 100: 0 = igual a chutar a frequência média; 100 = perfeito">Nota</th><th>Acertou chove/não</th><th title="Das horas que choveram, quantas foram previstas">Viu a chuva</th><th title="Das vezes que disse que ia chover, quantas não choveu">Alarme falso</th><th>Erro (mm)</th><th>Tendência</th><th>Casos</th></tr></thead><tbody>${linhas || '<tr><td colspan="8" class="mut">Sem casos nesta seleção.</td></tr>'}</tbody></table></div>
    <div class="card" style="margin-top:14px"><h3 style="margin-top:0">A chance do topo acerta? <a class="comolink" href="#como-chance">como?</a></h3><p class="mut xs" style="margin:0 0 8px">Os números grandes do topo (chance de chover na próxima 1, 3, 6 e 12 horas) são guardados pelo robô e conferidos depois com a chuva medida (${PL.jan === '7d' ? 'últimos 7 dias' : 'últimos 30 dias'}).</p>${placarJanelas(P)}</div>
    <div class="grid2" style="margin-top:14px">${placarTempo(P).map(h => `<div class="card">${h}</div>`).join('')}</div>
    <div class="grid2" style="margin-top:14px">
      <div class="card"><h3 style="margin-top:0">Peso de cada família agora</h3><p class="mut xs" style="margin:0 0 8px">De ×0,5 a ×1,5 conforme o acerto (casos recentes valem mais; meia-vida de ${P.meia_vida_dias} dias). O % é a confiança no peso, que cresce com o nº de casos.</p><div class="scroll">${pesos}</div></div>
      <div class="card"><h3 style="margin-top:0">O painel está calibrado?</h3><p class="mut xs" style="margin:0 0 8px">Se o painel diz 30%, deveria chover em ~30% dessas horas (linha tracejada). ${P.calibracao && P.calibracao.aplicar ? 'A correção já está ligada.' : 'A correção só é ligada com casos suficientes (' + esc((P.calibracao || {}).regra || '') + ').'}</p><div class="fig" id="calfig" style="height:240px"></div><div class="chaves"><span><i class="bola" style="--c:#38a8ff"></i>frequência observada (ponto maior = mais casos)</span><span><i class="trac" style="--c:#8aa2b2"></i>calibração ideal</span><span><i class="linha" style="--c:#ffd400"></i>correção calculada pelo robô</span></div><p class="mut xs">Pontos <b>abaixo</b> da linha tracejada indicam que a chance foi superestimada; <b>acima</b>, subestimada.</p><div class="scroll" id="caltab"></div>${placarEfeito(P.calibracao)}</div>
    </div>
    ${dobra('verdade', 'Detalhes técnicos: de onde vem a chuva “de verdade”', `<p class="mut sm">Verdade usada em cada ponto: ${pts}. "Nota" é o Brier skill score: acima de 0 a fonte é melhor que chutar a frequência média de chuva; perto de 100 é quase perfeita. ${esc(P.nota || '')}</p>`)}`);
  el.querySelectorAll('[data-pl]').forEach(b => b.addEventListener('click', () => { PL[b.dataset.pl] = b.dataset.v; renderPlacar(); }));
  const nDest = `<div class="destaque">`
    + caixa(N.casos_1h ? pct(N.acerto_1h) : '—', `acerto de "chove ou não na próxima 1 h" olhando o radar${N.casos_1h ? ` (${N.casos_1h.toLocaleString('pt-BR')} casos)` : ''}`)
    + caixa(N.casos_chegada ? `${f0(N.chegada_erro_mediano_min)} min` : '—', `erro típico do horário de chegada da chuva${N.casos_chegada ? ` (${N.casos_chegada} casos)` : ''}`)
    + caixa(N.chegada_casos_faixa ? pct(N.chegada_na_faixa) : '—', 'das vezes a chuva caiu dentro da faixa mostrada (meta ~80%)')
    + `</div>`;
  $('nowbox').innerHTML = nDest + dobra('acertos-todo', 'Ver todas as conferências: chegada, fim, força, raios, milímetros, métodos em teste e erros', `<h3>Previsão de curtíssimo prazo pelo radar (nowcast)</h3><p class="mut sm">Quanto o painel acerta quando diz, olhando o radar, o que vai acontecer nas próximas horas.</p>${nc}${placarRadarMm(P.radar_mm)}${placarSombra(N, P.combinacao)}<h3>Quando o painel errou feio</h3>${erros}`);
  drawCal($('calfig'), P.calibracao);
}
// Milímetros do radar × pluviômetros (Fase 3, só conferência): o site ainda usa a média a ~4 km ("~X mm até agora").
function placarRadarMm(R) {
  const M = R && R.metodos; if (!M || !M.media || !M.media.n) return '';
  const nome = { media: 'Radar como o site usa (média a ~4 km)', maximo: 'Radar pelo ponto mais forte a ~4 km', ajustado: 'Radar corrigido pelos pluviômetros das últimas 6 h' };
  const lin = Object.keys(nome).filter(k => M[k] && M[k].n).map(k => { const m = M[k]; return `<tr${k === 'media' ? ' class="wet"' : ''}><td>${nome[k]}</td><td>${f1(m.mae)} mm</td><td>${m.vies >= 0 ? '+' : '−'}${f1(Math.abs(m.vies))} mm</td><td>${m.horas_fortes ? `${m.fortes_vistas} de ${m.horas_fortes}` : '—'}</td></tr>`; }).join('');
  return `<h3>Milímetros: o radar acerta quanto choveu?</h3><p class="mut sm">Chuva estimada pelo radar em cada hora comparada com os pluviômetros e estações no mesmo ponto (${M.media.n.toLocaleString('pt-BR')} horas com chuva, ${M.media.dias} dia(s); as mesmas horas para as três contas). O site ainda usa a primeira; as outras estão em teste. <a class="comolink" href="#como-mm">como?</a></p><div class="scroll"><table><thead><tr><th>Conta</th><th title="Erro médio por hora">Erro médio</th><th title="Em média o radar dá a mais (+) ou a menos (−)">Desvio médio</th><th title="Horas com 5 mm ou mais no pluviômetro em que o radar também deu 5 mm ou mais">Chuva forte vista</th></tr></thead><tbody>${lin}</tbody></table></div>`;
}
// Frente D (sombra): outras formas de juntar radar e ensembles na chance hora a hora, nas mesmas horas (BSS × 100).
function placarComb(C) {
  const Sb = C && C.sombra; if (!Sb || !Sb.painel_pb || !Object.keys(Sb.painel_pb).length) return '';
  const NOME = { painel_pb: 'Atual, antes da calibração', painel: 'Atual (o que o site mostra)', d2: 'Só as 3 melhores famílias', d1: 'Peso do radar aprendido', ens: 'Só os ensembles', radar: 'Só o radar' };
  const nt = m => m && m.bss != null ? (m.bss > 0 ? '+' : '') + Math.round(m.bss * 100) : '—';
  const bs = Combina.BANDAS.filter(b => Sb.painel_pb[b]);
  const lin = Object.keys(NOME).filter(k => Sb[k] && bs.some(b => Sb[k][b])).map(k => `<tr${k === 'painel' ? ' class="wet"' : ''}><td>${NOME[k]}</td>${bs.map(b => { const m = Sb[k][b]; return `<td>${m ? nt(m) + (m.painel_pb ? ` <span class="mut xs">(atual ${nt(m.painel_pb)})</span>` : '') : '—'}</td>`; }).join('')}</tr>`).join('');
  const mf = Sb.melhor_familia || {}, best = bs.some(b => mf[b]) ? `<tr><td>Melhor família sozinha</td>${bs.map(b => `<td>${mf[b] ? `${nt(mf[b])} <span class="mut xs">${esc(String(mf[b].fonte).replace(/^ens_/, ''))}</span>` : '—'}</td>`).join('')}</tr>` : '';
  const n = Sb.painel_pb[bs[0]];
  return `<p class="mut xs" style="margin:14px 0 6px">Chance de chuva hora a hora juntando radar e simulações de outros jeitos (nota = quanto acerta melhor que chutar a frequência média, ×100; entre parênteses, a atual nas mesmas horas). ${n ? `${n.n.toLocaleString('pt-BR')} horas no prazo de ${bs[0].replace('-', '–')} h, ${n.dias_chuva || 0} dia(s) com chuva.` : ''}</p><div class="scroll"><table><thead><tr><th>Como junta</th>${bs.map(b => `<th>${b.replace('-', '–')} h</th>`).join('')}</tr></thead><tbody>${lin}${best}</tbody></table></div>`;
}
// Métodos em teste (modo sombra): o robô grava junto com o atual e o placar compara nas mesmas rodadas.
// O site só passa a usar um método depois do aceite do PLANO.md. Chaves novas aparecem sozinhas (nome genérico).
const SOMBRA_NOMES = { atual: 'Atual (o que o site mostra)', estab: 'Velocidade estabilizada (últimos 60 min)', k11: 'Velocidade ×1,1', k12: 'Velocidade ×1,2', cel: 'Células crescendo/enfraquecendo', dec: 'Eco fraco se desfazendo' };
function placarSombra(N, C) {
  const Sb = N && N.sombra, Nc = N && N.nasce, NP = N || {}, hc = placarComb(C); if (!Sb && !Nc && !hc && !NP.cresc_rumo) return '';
  const f0 = v => v == null ? '—' : Math.round(v).toLocaleString('pt-BR'), pc = v => v == null ? '—' : Math.round(v * 100) + '%';
  const vies = v => v == null ? '—' : v >= 0 ? `${f0(v)} min depois` : `${f0(-v)} min antes`;
  let h = '';
  if (Sb) {
    const tab = (titulo, R) => {
      const ks = Object.keys(R || {}).filter(k => R[k] && typeof R[k] === 'object');
      if (!ks.some(k => R[k].casos || R[k].casos_sem_horario)) return `<p class="mut sm">${titulo}: ainda sem casos conferidos.</p>`;
      return `<p class="sm" style="margin:10px 0 4px"><b>${titulo}</b></p><div class="scroll"><table><thead><tr><th>Método</th><th title="Erro mediano do horário de chegada">Erro típico</th><th>Em média chega</th><th title="A chuva caiu dentro da faixa mostrada (meta ~80%)">Na faixa</th><th title="Disse que chegava e não choveu">Alarme falso</th><th title="Começos de chuva que nenhuma rodada avisou / começos conferidos">Sem aviso</th><th>Casos</th></tr></thead><tbody>${ks.map(k => { const m = R[k]; return `<tr${k === 'atual' ? ' class="wet"' : ''}><td>${esc(SOMBRA_NOMES[k] || k)}</td><td>${m.erro_mediano_min == null ? '—' : f0(m.erro_mediano_min) + ' min'}</td><td>${vies(m.vies_min)}</td><td>${m.casos_faixa ? pc(m.na_faixa) : '—'}</td><td>${f0(m.falso_alarme)}</td><td>${m.eventos ? `${f0(m.sem_aviso_eventos_nenhum)} de ${f0(m.eventos)}` : '—'}</td><td>${f0(m.casos)}</td></tr>`; }).join('')}</tbody></table></div>`;
    };
    h += `<p class="mut xs" style="margin:0 0 6px">Horário de chegada da chuva por outros métodos, conferido nas mesmas rodadas (${f0(Sb.rodadas)} rodada${Sb.rodadas === 1 ? '' : 's'}${Sb.desde ? ` desde ${fmtT(Date.parse(Sb.desde))} de ${new Date(Date.parse(Sb.desde)).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })}` : ''}).</p>`
      + tab('Conferido no radar', Sb.radar) + tab('Conferido no chão (pluviômetros a até 5 km)', Sb.chao);
    const C3 = Sb.c3; // células crescendo/enfraquecendo: começou depois, então tem a sua própria comparação com o atual
    if (C3 && (C3.radar || C3.chao)) h += `<p class="mut xs" style="margin:14px 0 6px">Chegada levando em conta células de tempestade crescendo ou enfraquecendo no caminho (${f0(C3.rodadas)} rodada${C3.rodadas === 1 ? '' : 's'}; em ${f0(C3.difere)} o horário mudou).</p>`
      + tab('Conferido no radar', C3.radar) + tab('Conferido no chão (pluviômetros a até 5 km)', C3.chao);
  }
  if (Nc && (Nc.radar || Nc.hora)) {
    const NN = { p60: 'Atual (chance do radar em 60 min)', p_nasce: 'Chuva nascendo (regra)', p_nasce_lg: 'Chuva nascendo (logística)', comb: 'Atual + chuva nascendo' };
    const tab = (titulo, R) => !R || !R.casos ? `<p class="mut sm">${titulo}: ainda sem casos.</p>`
      : `<p class="sm" style="margin:10px 0 4px"><b>${titulo}</b> — ${f0(R.casos)} casos sem aviso do radar, choveu em ${f0(R.eventos)} (${pc(R.freq_obs)}), em ${f0(R.dias)} dia(s)</p><div class="scroll"><table><thead><tr><th>Chance usada</th><th title="Brier skill score × 100 contra a frequência da amostra">Nota</th><th title="Vezes com chance ≥50%">Avisos</th><th>Alarme falso</th><th title="Choveu e a chance ficou abaixo de 50%">Choveu sem aviso</th></tr></thead><tbody>${Object.keys(NN).filter(k => R[k]).map(k => { const m = R[k]; return `<tr${k === 'p60' ? ' class="wet"' : ''}><td>${NN[k]}</td><td>${m.bss == null ? '—' : (m.bss > 0 ? '+' : '') + Math.round(m.bss * 100)}</td><td>${f0(m.avisos)}</td><td>${f0(m.alarme_falso)}</td><td>${f0(m.sem_aviso)}</td></tr>`; }).join('')}</tbody></table></div>`;
    h += `<p class="mut xs" style="margin:14px 0 6px">Chuva que nasce perto sem o radar avisar: quando o radar não mostra chuva vindo, qual a chance de chover em 60 min (eco fraco perto, eco crescendo, nuvem esfriando no satélite).</p>`
      + tab('Choveu no radar (≥20 dBZ a ~2 km)', Nc.radar) + tab('Choveu na hora seguinte (pluviômetro ou estação)', Nc.hora);
    const NV = { p_nasce: 'Chuva nascendo (regra de hoje)', p_nasce_vem: 'Só nuvem que vem para cá (regra)', p_nasce_lg: 'Chuva nascendo (logística)', p_nasce_lg_vem: 'Só nuvem que vem para cá (logística)' };
    const tabV = (titulo, R) => !R || !R.casos ? '' : `<p class="sm" style="margin:10px 0 4px"><b>${titulo}</b> — ${f0(R.casos)} casos desde 06/12, choveu em ${f0(R.eventos)}, ${f0(R.dias)} dia(s); em ${f0(R.difere)} a chance mudou</p><div class="scroll"><table><thead><tr><th>Chance usada</th><th>Nota</th><th>Avisos</th><th>Alarme falso</th><th>Choveu sem aviso</th></tr></thead><tbody>${Object.keys(NV).filter(k => R[k]).map(k => { const m = R[k]; return `<tr${k === 'p_nasce' ? ' class="wet"' : ''}><td>${NV[k]}</td><td>${m.bss == null ? '—' : (m.bss > 0 ? '+' : '') + Math.round(m.bss * 100)}</td><td>${f0(m.avisos)}</td><td>${f0(m.alarme_falso)}</td><td>${f0(m.sem_aviso)}</td></tr>`; }).join('')}</tbody></table></div>`;
    if ((Nc.radar && Nc.radar.vem) || (Nc.hora && Nc.hora.vem)) h += `<p class="mut xs" style="margin:14px 0 6px">A mesma chance, mas contando a nuvem crescendo no satélite só quando ela não passa de lado nem vai embora.</p>` + tabV('Choveu no radar', Nc.radar && Nc.radar.vem) + tabV('Choveu na hora seguinte', Nc.hora && Nc.hora.vem);
  }
  const CR = NP.cresc_rumo;
  if (CR && CR.todas && Object.keys(CR.todas).length) {
    const GN = { vem: 'Vinha para cá', perto: 'Já estava perto', talvez: 'Talvez viesse', parado: 'Quase parada a ≤50 km', vai: 'Passava de lado ou se afastava', longe: 'Longe (mais de 3 h para passar perto)', nenhum: 'Nenhuma nuvem crescendo perto', sem_rumo: 'Sem dado de deslocamento' };
    const linhas = T => Object.keys(GN).filter(k => T && T[k]).map(k => { const m = T[k]; return `<tr${k === 'vem' ? ' class="wet"' : ''}><td>${GN[k]}</td><td>${pc(m.freq_1h)}</td><td>${pc(m.freq_2h)}</td><td>${f0(m.casos)}</td><td>${f0(m.dias)}</td></tr>`; }).join('');
    const tabR = (titulo, T) => !T || !Object.keys(T).length ? '' : `<p class="sm" style="margin:10px 0 4px"><b>${titulo}</b></p><div class="scroll"><table><thead><tr><th>Nuvem crescendo (satélite)</th><th>Choveu em 1 h</th><th>Em 2 h</th><th>Casos</th><th>Dias</th></tr></thead><tbody>${linhas(T)}</tbody></table></div>`;
    h += `<p class="mut xs" style="margin:14px 0 6px">Nuvem crescendo vindo para cá chove mais aqui do que a que passa de lado? Rodadas sem chuva no ponto, chuva conferida no radar (≥20 dBZ a ~2 km).</p>` + tabR('Sem aviso do radar (nenhuma chegada prevista em 2 h)', CR.sem_aviso) + tabR('Todas as rodadas', CR.todas);
  }
  h += hc;
  return dobra('sombra', 'Métodos em teste (o site ainda não usa)', `<p class="mut sm" style="margin-top:0">O robô grava estas previsões junto com as do site e o placar compara. Um método só passa a valer no site quando acerta mais, em vários dias de chuva, sem aumentar o alarme falso. <a class="comolink" href="#como-sombra">como?</a></p>` + h);
}
function drawCal(el, C) {
  if (!el || !C) return; const W = el.clientWidth || 320, H = el.clientHeight || 240, pl = 34, pb = 26, pt = 8, pr = 8;
  const X = v => pl + v * (W - pl - pr), Y = v => H - pb - v * (H - pb - pt), mx = Math.max(1, ...(C.faixas || []).map(f => f.n));
  let g = `<line x1="${X(0)}" y1="${Y(0)}" x2="${X(1)}" y2="${Y(1)}" stroke="#8aa2b2" stroke-dasharray="4 4"/>`;
  for (const v of [0, .25, .5, .75, 1]) g += `<text x="${X(v)}" y="${H - 8}" fill="#8aa2b2" font-size="11" text-anchor="${v === 1 ? 'end' : v === 0 ? 'start' : 'middle'}">${v * 100}%</text><text x="${pl - 4}" y="${Y(v) + 4}" fill="#8aa2b2" font-size="11" text-anchor="end">${v * 100}%</text>`;
  for (const f of C.faixas || []) g += `<circle cx="${X(f.prevista)}" cy="${Y(f.observada)}" r="${3 + 6 * Math.sqrt(f.n / mx)}" fill="#38a8ff" fill-opacity=".75"><title>Painel disse ~${Math.round(f.prevista * 100)}%: choveu em ${Math.round(f.observada * 100)}% (${f.n} casos)</title></circle>`;
  if ((C.pontos || []).length) g += `<polyline fill="none" stroke="#ffd400" stroke-width="2" points="${[[0, 0], ...C.pontos.map(p => [p.prevista, p.corrigida]), [1, 1]].map(([a, b]) => X(a) + ',' + Y(b)).join(' ')}"><title>Correção aplicada</title></polyline>`;
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Confiabilidade: chance dita × frequência observada">${g}<text x="${X(.03)}" y="${pt + 11}" fill="#8aa2b2" font-size="11">↑ quanto choveu de verdade</text><text x="${X(.97)}" y="${Y(.17)}" fill="#8aa2b2" font-size="11" text-anchor="end">chance que o painel deu →</text></svg>`;
  const t = $('caltab'); if (!t) return;
  t.innerHTML = (C.faixas || []).length ? `<table><thead><tr><th>Previsão do painel</th><th>Frequência observada</th><th>Avaliação</th><th>Casos</th></tr></thead><tbody>${C.faixas.map(f => { const d = f.observada - f.prevista; return `<tr><td>~${Math.round(f.prevista * 100)}%</td><td>${Math.round(f.observada * 100)}%</td><td class="${Math.abs(d) <= .1 ? 't0' : 't3'}">${Math.abs(d) <= .1 ? 'adequada' : d < 0 ? 'superestimou' : 'subestimou'}</td><td>${f.n.toLocaleString('pt-BR')}</td></tr>`; }).join('')}</tbody></table>` : '';
}

/* ---------------- severo: render ---------------- */
function renderSevere() {
  const V = S.sev; if (!V) { $('risks').innerHTML = '<p class="err">Perfil vertical indisponível.</p>'; $('sevtab').innerHTML = ''; return; }
  const LV = [['baixo', 't0'], ['baixo', 't0'], ['moderado', 't2'], ['alto', 't4']];
  $('risks').style.gridTemplateColumns = 'repeat(auto-fit,minmax(220px,1fr))';
  $('risks').innerHTML = V.R.map(([n, l, w]) => `<div class="risk"><b>${n}</b><div class="lv ${LV[l][1]}">${LV[l][0]}</div><p>${esc(w)} · <a class="comolink" href="#como-severo">como?</a></p></div>`).join('');
  const A = V.A, cols = A.map((a, i) => i);
  const rows = [
    ['MLCAPE', a => a.ml.cape, v => v >= 2500 ? 3 : v >= 1000 ? 2 : v >= 500 ? 1 : 0, f0], ['MUCAPE', a => a.mu.cape, v => v >= 2500 ? 3 : v >= 1000 ? 2 : v >= 500 ? 1 : 0, f0],
    ['MLCIN', a => a.ml.cin, v => v <= -150 ? 3 : v <= -75 ? 2 : v <= -25 ? 1 : 0, f0], ['LI', a => a.ml.li, v => v <= -6 ? 3 : v <= -4 ? 2 : v <= -2 ? 1 : 0, f1],
    ['Cisalh. 0–6 km (kt)', a => a.bwd06 * KT, v => v >= 40 ? 3 : v >= 30 ? 2 : v >= 20 ? 1 : 0, f0], ['SRH 0–3 km (LM)', a => a.srh03, v => v <= -250 ? 3 : v <= -150 ? 2 : v <= -75 ? 1 : 0, f0],
    ['SCP', a => a.scp, v => v >= 4 ? 3 : v >= 1 ? 2 : v >= .5 ? 1 : 0, f1], ['SHIP', a => a.ship, v => v >= 1.5 ? 3 : v >= 1 ? 2 : v >= .5 ? 1 : 0, f1],
    ['Água precip. (mm)', a => a.pw, v => v >= 55 ? 3 : v >= 50 ? 2 : v >= 40 ? 1 : 0, f0], ['Isoterma 0 °C (m)', a => a.fzl, () => 0, f0], ['K', a => a.K, v => v >= 35 ? 3 : v >= 30 ? 2 : v >= 25 ? 1 : 0, f0]
  ];
  const bg = ['transparent', 'rgba(255,212,0,.18)', 'rgba(255,138,0,.32)', 'rgba(255,59,59,.42)'];
  $('sevtab').innerHTML = '<table class="heat"><thead><tr><th>Parâmetro</th>' + cols.map(i => `<th style="text-align:center">${fmtHH(V.T[i])}</th>`).join('') + '</tr></thead><tbody>' +
    rows.map(([lbl, fn, cl, fm]) => `<tr><td>${lbl}</td>${A.map(a => { if (a.error) return '<td class="c mut">·</td>'; const v = fn(a); return Number.isFinite(v) ? `<td class="c" style="background:${bg[cl(v)]}">${fm(v)}</td>` : '<td class="c mut">·</td>'; }).join('')}</tr>`).join('') + '</tbody></table>';
}

/* ---------------- sondagem ---------------- */
async function renderSounding() {
  const model = $('smodel').value, hi = +$('shour').value;
  let Lv = S.cacheLev[model];
  try { if (!Lv) { $('skewt').innerHTML = '<p class="mut" style="padding:12px">Carregando perfil…</p>'; Lv = await loadLevels(model); if ($('smodel').value !== model || +$('shour').value !== hi) return; } } catch (e) { $('skewt').innerHTML = `<p class="err" style="padding:12px">Perfil indisponível: ${esc(e.message)}</p>`; return; }
  const i = Math.min(hi, Lv.T.length - 1), A = analysisAt(Lv, i);
  $('shlab').textContent = fmtT(Lv.T[i]) + (i === 0 ? ' (agora)' : ` (+${i}h)`);
  if (A.error) { $('skewt').innerHTML = `<p class="err" style="padding:12px">${esc(A.error)}</p>`; return; }
  drawSkewT($('skewt'), A); drawHodo($('hodo'), A);
  // faixas só para leitura rápida: [limite, palavra, cor]; vale a primeira em que o valor fica abaixo do limite
  const faixa = (v, F) => Number.isFinite(v) ? F.find(f => v < f[0]) || F[F.length - 1] : null;
  const CAPE = [[300, 'desprezível', 't0'], [1000, 'fraca', 't1'], [2500, 'moderada', 't2'], [Infinity, 'elevada', 't4']];
  const CIN = [[-150, 'inibição forte', 't0'], [-75, 'inibição moderada', 't1'], [-25, 'inibição fraca', 't2'], [Infinity, 'inibição desprezível', 't2']];
  const LI = [[-6, 'muito instável', 't4'], [-4, 'bem instável', 't3'], [-2, 'instável', 't2'], [0, 'pouco instável', 't1'], [Infinity, 'estável', 't0']];
  const KI = [[20, 'baixo', 't0'], [30, 'médio', 't1'], [Infinity, 'alto', 't2']], TOT = [[44, 'baixo', 't0'], [50, 'médio', 't1'], [Infinity, 'alto', 't2']];
  const LR = [[6, 'fraco', 't0'], [7, 'médio', 't1'], [Infinity, 'forte', 't2']];
  const PW = [[30, 'pouca umidade', 't0'], [40, 'umidade média', 't1'], [50, 'muita umidade', 't2'], [Infinity, 'umidade altíssima', 't3']];
  const CIS = [[20, 'fraco', 't0'], [40, 'moderado', 't2'], [Infinity, 'forte', 't3']];
  const SRH = [[-150, 'giro alto', 't3'], [-75, 'giro moderado', 't2'], [Infinity, 'pouco giro', 't0']];
  const SCPf = [[.5, 'sem sinal', 't0'], [1, 'pequeno', 't1'], [4, 'possível', 't2'], [Infinity, 'favorável', 't4']];
  const EHIf = [[1, 'baixo', 't0'], [2, 'moderado', 't2'], [Infinity, 'alto', 't4']], SHIPf = [[.5, 'baixo', 't0'], [1, 'pequeno', 't2'], [Infinity, 'favorável', 't4']];
  const cape = faixa(A.mu.cape, CAPE), cin = faixa(A.ml.cin, CIN), cis = faixa(A.bwd06 * KT, CIS);
  if (cape && cis) { const pouca = A.mu.cape < 300, forte = A.mu.cape >= 1000;
    const concl = pouca ? 'condições pouco favoráveis a tempestades, por falta de energia na atmosfera. Isso não exclui chuva.' : !forte ? 'há energia disponível; pancadas e trovoadas isoladas são possíveis.' : A.bwd06 * KT >= 40 ? 'energia e variação do vento elevadas; ambiente favorável a tempestades fortes e organizadas.' : 'energia significativa; tempestades fortes são possíveis, em geral de curta duração.';
    $('sresumo').innerHTML = `<div class="veredito ${pouca ? 't0' : !forte ? 't1' : A.bwd06 * KT >= 40 ? 't4' : 't2'}"><p><b>Avaliação para o horário selecionado:</b> ${concl}</p><p class="sm">Energia: <b>${cape[1]}</b> · Inibição: <b>${cin ? cin[1].replace('inibição ', '') : 'sem dado'}</b> · Variação do vento com a altura: <b>${cis[1]}</b>. Estimativa indicativa, que não substitui os avisos oficiais do INMET.</p></div>`; }
  else $('sresumo').innerHTML = '';
  const kv = (v, l, x, n, F) => { const f = F && faixa(n, F); return `<div><b>${v}</b><span>${l}</span>${x ? `<small>${x}</small>` : ''}${f ? `<em class="${f[2]}">${f[1]}</em>` : ''}</div>`; }, gr = t => `<h4>${t}</h4>`, lm = A.bunk && A.bunk.lm;
  const lmDir = lm ? COMP[Math.round(((Math.atan2(lm[0], lm[1]) * 180 / Math.PI) + 360) % 360 / 45) % 8] : '—';
  $('sparams').innerHTML = [gr('Energia para tempestade'),
    kv(f0(A.sb.cape), 'SBCAPE J/kg', 'CAPE da parcela de superfície', A.sb.cape, CAPE), kv(f0(A.ml.cape), 'MLCAPE J/kg', 'CAPE da camada misturada', A.ml.cape, CAPE), kv(f0(A.mu.cape), 'MUCAPE J/kg', 'CAPE da parcela mais instável', A.mu.cape, CAPE), kv(f0(A.ml.cin), 'MLCIN J/kg', 'inibição convectiva', A.ml.cin, CIN),
    kv(f1(A.ml.li), 'LI (ML)', 'índice de levantamento: negativo indica instabilidade', A.ml.li, LI), kv(f0(A.K), 'K', 'potencial de temporais', A.K, KI), kv(f0(A.TT), 'Total Totals', 'potencial de temporais', A.TT, TOT),
    kv(f1(A.lr75), 'Gradiente 700–500 °C/km', 'taxa de resfriamento com a altura', A.lr75, LR), kv(f1(A.lr03), 'Gradiente 0–3 km °C/km', 'taxa de resfriamento em baixos níveis', A.lr03, LR),
    gr('Alturas e umidade'),
    kv(f0(A.ml.lclH), 'LCL (ML) m', 'base da nuvem'), kv(f0(A.ml.lfcH), 'LFC (ML) m', 'nível de convecção livre'), kv(f0(A.ml.elH), 'EL (ML) m', 'nível de equilíbrio (topo aproximado)'),
    kv(f0(A.pw) + ' mm', 'Água precipitável', 'umidade total acima de você', A.pw, PW), kv(f0(A.fzl), 'Isoterma 0 °C m', 'altura do 0 °C'), kv(f0(A.wbz), 'Bulbo úmido 0 °C m', 'onde o granizo começa a derreter'), kv(f0(A.h20), 'Isoterma −20 °C m', 'região onde o granizo cresce'),
    gr('Vento e rotação'),
    kv(f0(A.bwd01 * KT) + ' / ' + f0(A.bwd06 * KT), 'Cisalh. 0–1 / 0–6 km kt', 'mudança do vento com a altura', A.bwd06 * KT, CIS), kv(f0(A.srh01) + ' / ' + f0(A.srh03), 'SRH 0–1 / 0–3 (LM)', 'giro: mais negativo favorece rotação', A.srh03, SRH), kv(lm ? `para ${lmDir} ${f0(Math.hypot(...lm) * KT)} kt` : '—', 'Bunkers LM', 'deslocamento esperado de supercélula'),
    gr('Índices combinados'),
    kv(f1(A.scp), 'SCP (HS)', 'supercélula', A.scp, SCPf), kv(f1(A.ehi), 'EHI 0–3', 'energia + rotação (tornado)', A.ehi, EHIf), kv(f1(A.ship), 'SHIP', 'granizo grande se > 1', A.ship, SHIPf)].join('');
}
function drawSkewT(el, A) {
  const W = el.clientWidth, H = el.clientHeight, l = 40, r = 84, t = 10, b = 24, pw = W - l - r, ph = H - t - b, pT = 100, pB = 1050;
  const y = p => t + ph * (Math.log(p) - Math.log(pT)) / (Math.log(pB) - Math.log(pT));
  const Tmin = -40, Tmax = 50, x = (T, p) => l + pw * (T - Tmin) / (Tmax - Tmin) + (ph - (y(p) - t)) * 0.95;
  const path = pts => pts.filter(q => Number.isFinite(q[0]) && Number.isFinite(q[1])).map((q, i) => `${i ? 'L' : 'M'}${x(q[0], q[1]).toFixed(1)},${y(q[1]).toFixed(1)}`).join('');
  let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Diagrama Skew-T"><defs><clipPath id="ck"><rect x="${l}" y="${t}" width="${pw}" height="${ph}"/></clipPath></defs><g clip-path="url(#ck)">`;
  for (let T = -120; T <= 50; T += 10) s += `<path d="${path([[T, pB], [T, pT]])}" stroke="${T === 0 ? '#5f8aa6' : '#1d2d39'}" stroke-width="${T === 0 ? 1.4 : 1}"/>`;
  for (let th = 250; th <= 480; th += 10) { const pts = []; for (let p = pB; p >= pT; p -= 25) pts.push([th * Math.pow(p / 1000, Thermo.KAP) - Thermo.K0, p]); s += `<path d="${path(pts)}" stroke="#3a2a1c" fill="none"/>`; }
  for (let T0 = -12; T0 <= 36; T0 += 4) { const pts = [[T0, 1000]]; let T = T0; for (let p = 1000; p > 200; p -= 20) { T = Thermo.moist(T, p, p - 20); pts.push([T, p - 20]); } s += `<path d="${path(pts)}" stroke="#1d3a2a" fill="none" stroke-dasharray="4 3"/>`; }
  for (const w of [2, 4, 7, 10, 16, 24]) { const pts = []; for (let p = pB; p >= 600; p -= 25) { const e = w / 1000 * p / (0.622 + w / 1000), lg = Math.log(e / 6.112); pts.push([243.5 * lg / (17.67 - lg), p]); } s += `<path d="${path(pts)}" stroke="#23383a" fill="none" stroke-dasharray="1 4"/>`; }
  const pr = A.pr, ml = A.ml;
  if (ml.cape > 0 && ml.lfcP && ml.elP) { const up = [], dn = []; ml.P.forEach((p, k) => { if (p <= ml.lfcP && p >= ml.elP) { up.push([ml.T[k], p]); const ie = pr.P.indexOf(p); if (ie >= 0) dn.push([pr.T[ie], p]); } }); if (up.length > 1) s += `<path d="${path(up)}L${path(dn.reverse()).slice(1)}Z" fill="rgba(255,138,0,.28)" stroke="none"/>`; }
  s += `<path d="${path(pr.P.map((p, k) => [pr.Td[k], p]))}" stroke="#3ddc97" stroke-width="2.4" fill="none"/>`;
  s += `<path d="${path(pr.P.map((p, k) => [pr.T[k], p]))}" stroke="#ff4d4d" stroke-width="2.4" fill="none"/>`;
  s += `<path d="${path(A.mu.P.map((p, k) => [A.mu.T[k], p]))}" stroke="#ffd400" stroke-width="1.4" fill="none" stroke-dasharray="5 4" opacity=".8"/>`;
  s += `<path d="${path(ml.P.map((p, k) => [ml.T[k], p]))}" stroke="#ffffff" stroke-width="1.6" fill="none" stroke-dasharray="6 4"/>`;
  for (const [p, lab] of [[ml.lclP, 'LCL'], [ml.lfcP, 'LFC'], [ml.elP, 'EL']]) if (p) s += `<text x="${l + 6}" y="${y(p) - 3}" fill="#e7eef3" font-size="11">${lab} ${Math.round(p)} hPa</text><line x1="${l}" x2="${l + 30}" y1="${y(p)}" y2="${y(p)}" stroke="#e7eef3"/>`;
  s += '</g>';
  for (const p of [1000, 925, 850, 700, 500, 400, 300, 250, 200, 150, 100]) { if (p > pr.P[0] + 30) continue; const hk = Thermo.interpP(pr, pr.H, p); s += `<text x="${l - 4}" y="${y(p) + 4}" fill="#8aa2b2" font-size="11" text-anchor="end">${p}</text>${Number.isFinite(hk) ? `<text x="${l + pw + 4}" y="${y(p) + 4}" fill="#8298a8" font-size="10">${(hk / 1000).toFixed(1)} km</text>` : ''}`; }
  for (let T = -30; T <= 40; T += 10) s += `<text x="${x(T, pB)}" y="${H - 6}" fill="#8aa2b2" font-size="11" text-anchor="middle">${T}°</text>`;
  // vento: setas no lado direito
  const raw = pr.raw.filter(q => q.p >= 150);
  for (const q of raw) { const sp = Math.hypot(q.u, q.v); if (!(sp >= 0)) continue; const X = l + pw + 60, Y = y(q.p), L2 = Math.min(18, 4 + sp * 1.1), a = Math.atan2(q.v, q.u);
    s += `<line x1="${X}" y1="${Y}" x2="${X + L2 * Math.cos(a)}" y2="${Y - L2 * Math.sin(a)}" stroke="#9fdcff" stroke-width="1.6"/><circle cx="${X}" cy="${Y}" r="1.6" fill="#9fdcff"/><text x="${X + 2}" y="${Y + 11}" fill="#8298a8" font-size="9">${Math.round(sp * KT)}</text>`; }
  s += `<rect x="${l}" y="${t}" width="${pw}" height="${ph}" fill="none" stroke="#2a3d4b"/></svg>`;
  el.innerHTML = s;
}
function drawHodo(el, A) {
  const W = el.clientWidth, H = el.clientHeight, c = [W / 2, H / 2], pr = A.pr;
  const pts = []; for (let h = 0; h <= 10000; h += 250) { const u = Thermo.interpH(pr, pr.U, h), v = Thermo.interpH(pr, pr.V, h); if (Number.isFinite(u)) pts.push([h, u * KT, v * KT]); }
  const mxs = Math.max(20, ...pts.map(p => Math.hypot(p[1], p[2])), ...(A.bunk ? [Math.hypot(...A.bunk.lm) * KT, Math.hypot(...A.bunk.rm) * KT] : []));
  const R = Math.min(W, H) / 2 - 18, ring = mxs > 60 ? 20 : 10, top = Math.ceil(mxs / ring) * ring, sc = R / top, P = (u, v) => [c[0] + u * sc, c[1] - v * sc];
  let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Hodógrafo">`;
  for (let k = ring; k <= top; k += ring) s += `<circle cx="${c[0]}" cy="${c[1]}" r="${k * sc}" fill="none" stroke="#1f303d"/><text x="${c[0] + k * sc + 2}" y="${c[1] - 2}" fill="#8298a8" font-size="10">${k} kt</text>`;
  s += `<line x1="${c[0] - R}" x2="${c[0] + R}" y1="${c[1]}" y2="${c[1]}" stroke="#1f303d"/><line y1="${c[1] - R}" y2="${c[1] + R}" x1="${c[0]}" x2="${c[0]}" stroke="#1f303d"/>`;
  const segCol = h => h < 1000 ? '#ff4d4d' : h < 3000 ? '#ff8a00' : h < 6000 ? '#3ddc97' : '#38a8ff';
  for (let k = 1; k < pts.length; k++) { const a = P(pts[k - 1][1], pts[k - 1][2]), b = P(pts[k][1], pts[k][2]); s += `<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" stroke="${segCol(pts[k - 1][0])}" stroke-width="2.6" stroke-linecap="round"/>`; }
  for (const h of [0, 1000, 3000, 6000, 9000]) { const q = pts.find(p => p[0] === h); if (q) { const a = P(q[1], q[2]); s += `<text x="${a[0] + 4}" y="${a[1] - 4}" fill="#e7eef3" font-size="10">${h / 1000}</text>`; } }
  if (A.bunk) for (const [k, lab, col] of [['lm', 'LM', '#ff3b6b'], ['rm', 'RM', '#8aa2b2']]) { const a = P(A.bunk[k][0] * KT, A.bunk[k][1] * KT); s += `<circle cx="${a[0]}" cy="${a[1]}" r="4" fill="${col}"/><text x="${a[0] + 6}" y="${a[1] + 4}" fill="${col}" font-size="11" font-weight="700">${lab}</text>`; }
  el.innerHTML = s + `<text x="8" y="16" fill="#8aa2b2" font-size="11">Hodógrafo (kt)</text></svg>`;
}

/* ---------------- oficiais ---------------- */
function renderOfficial() {
  const A = S.alerts, C = ['', 'var(--y)', 'var(--o)', 'var(--r)'];
  $('alerts').innerHTML = !LOC.geo ? '<p class="mut">Avisos do INMET só para locais no Brasil.</p>' : A == null ? '<p class="err">Avisos indisponíveis agora.</p>' : !A.length ? '<p>Nenhum aviso ativo.</p>' :
    A.map(a => `<div class="alert" style="border-color:${C[a.lvl]}"><b>${esc(a.ev)} · ${esc(a.sev)}</b> <span class="mut sm">${activeNow(a) ? 'em vigor' : 'futuro'} · ${esc(dataAviso(a.ini))} → ${esc(dataAviso(a.fim))}</span><div class="sm">${esc(a.risco)}</div></div>`).join('');
  const r = S.prev;
  if (!r) $('inmetprev').innerHTML = '<p class="mut">Indisponível para este local.</p>';
  else { const rows = []; for (const [d, v] of Object.entries(r).slice(0, 3)) { const parts = v.manha ? [['Manhã', v.manha], ['Tarde', v.tarde], ['Noite', v.noite]] : [['Dia', v]]; for (const [p, x] of parts) if (x) rows.push(`<tr><td>${esc(d.slice(0, 5))} ${p}</td><td class="wrap">${esc(x.resumo)}</td><td>${esc(x.temp_min)}–${esc(x.temp_max)} °C</td></tr>`); }
    $('inmetprev').innerHTML = `<div class="scroll"><table><tbody>${rows.join('')}</tbody></table></div>`; }
  const PV = S.pluv;
  $('pluvbox').hidden = !PV;
  if (PV) {
    const cods = [...new Set(PV.horas.flatMap(h => h.est.map(e => e.cod)))];
    $('pluvnome').textContent = `Pluviômetros de ${PV.ponto.nome} (CEMADEN e ANA)`;
    $('pluv').innerHTML = `<table><thead><tr><th>Hora</th><th>Valor usado</th>${cods.map(c => `<th>${esc(nomePluv(c))}</th>`).join('')}</tr></thead><tbody>` +
      PV.horas.slice().reverse().map(h => `<tr class="${h.mm > 0 ? 'wet' : ''}"><td>${fmtHH(h.t - 3600000)}–${fmtHH(h.t)}</td><td><b>${f1(h.mm)} mm</b></td>${cods.map(c => { const e = h.est.find(x => x.cod === c); return `<td>${e ? f1(e.mm) + ' mm' + (e.fora ? ' <span class="mut" title="fora da mediana: parece travado em zero">(x)</span>' : '') : '—'}</td>`; }).join('')}</tr>`).join('') + '</tbody></table>';
  }
  const L2 = S.stations;
  $('stations').innerHTML = !L2 || !L2.length ? '<p class="err">Estações indisponíveis.</p>' : '<table><thead><tr><th>Estação</th><th>Dist.</th><th>Hora</th><th>Temp</th><th>Orvalho</th><th>Vento/rajada</th><th>Chuva 1h</th><th>Pressão</th></tr></thead><tbody>' +
    L2.map(s => `<tr class="${s.rain > 0 ? 'wet' : ''}"><td>${esc(s.nome)}</td><td>${Math.round(s.d)} km ${s.dir}</td><td>${fmtT(s.t)}</td><td>${f1(s.temp)}°</td><td>${f1(s.dew)}°</td><td>${f0(s.wind)}/${f0(s.gust)} km/h</td><td>${s.rain == null ? '—' : f1(s.rain) + ' mm'}</td><td>${f1(s.p)}</td></tr>`).join('') + '</tbody></table>';
}

/* ---------------- mais mapas ---------------- */
const WT = [['Radar', 'radar', 'radar', 7], ['Satélite', 'satellite', 'satellite', 6], ['Trovoadas (ECMWF)', 'thunder', 'ecmwf', 6], ['CAPE', 'cape', 'ecmwf', 6], ['Chuva prevista', 'rain', 'ecmwf', 6], ['Vento', 'wind', 'ecmwf', 6]];
const wurl = ([, o, p, z]) => `https://embed.windy.com/embed.html?type=map&location=coordinates&metricRain=mm&metricTemp=%C2%B0C&metricWind=km%2Fh&zoom=${z}&overlay=${o}&product=${p}&level=surface&lat=${LOC.lat}&lon=${LOC.lon}&marker=true`;
function initExtras() {
  $('wtabs').innerHTML = WT.map((w, i) => `<button class="tab" type="button" data-i="${i}" aria-pressed="${i === 0}">${w[0]}</button>`).join('');
  $('wtabs').addEventListener('click', e => { const b = e.target.closest('[data-i]'); if (!b) return; for (const x of $('wtabs').children) x.setAttribute('aria-pressed', x === b); $('wframe').src = wurl(WT[+b.dataset.i]); });
  let si = 0, hold = 0, simPausa = MENOS_MOV; const sp = $('simepar'); sp.tabIndex = 0; sp.title = 'Toque para pausar ou animar';
  const togSim = () => { simPausa = !simPausa; sp.setAttribute('aria-label', `Animação do mosaico de radar do Simepar (Paraná), ${simPausa ? 'pausada' : 'animando'}; toque para ${simPausa ? 'animar' : 'pausar'}`); };
  sp.addEventListener('click', togSim); sp.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); togSim(); } }); simPausa = !simPausa; togSim();
  setInterval(() => { const im = $('simepar').children; if (!im.length || simPausa) return; if (si === im.length - 1 && hold < 3) { hold++; return; } hold = 0; si = (si + 1) % im.length; for (let k = 0; k < im.length; k++) im[k].classList.toggle('on', k === si); }, 700);
}
function renderExtras() {
  const sel = $('wtabs').querySelector('[aria-pressed=true]'); $('wframe').src = wurl(WT[sel ? +sel.dataset.i : 0]);
  renderImgs();
  $('lnkBlitz').href = `https://map.blitzortung.org/#7/${LOC.lat.toFixed(2)}/${LOC.lon.toFixed(2)}`;
}
function renderImgs() { // mosaico Simepar e GOES da NOAA: imagens prontas, trocadas a cada 10 min na origem
  const bust = '?t=' + Math.floor(Date.now() / 60000);
  $('simepar').innerHTML = [8, 7, 6, 5, 4, 3, 2, 1].map(n => `<img alt="" referrerpolicy="no-referrer" src="https://lb01.simepar.br/riak/pgw-radar/product${n}.jpeg${bust}">`).join('');
  $('goesimg').style.backgroundImage = `url("https://cdn.star.nesdis.noaa.gov/GOES19/ABI/SECTOR/ssa/13/1800x1080.jpg${bust}")`;
}
function renderStatus() {
  const E = Object.entries(S.status), ruins = E.filter(([, v]) => !v.ok).map(([k]) => esc(k));
  $('status').innerHTML = `<p class="sm" style="margin:0"><b>${E.length - ruins.length} de ${E.length}</b> fontes ok agora${ruins.length ? `; com problema: <span class="t3">${ruins.join(', ')}</span>` : ''}.</p>` + dobra('status', 'Ver o estado de cada fonte', '<div class="scroll"><table><thead><tr><th>Fonte</th><th>Estado</th><th>Dado de</th><th>Detalhe</th></tr></thead><tbody>' + Object.entries(S.status).map(([k, v]) =>
    `<tr><td>${esc(k)}</td><td><span class="dot" style="background:${v.ok ? 'var(--ok)' : 'var(--o)'}"></span>${v.ok ? 'ok' : 'falhou'}</td><td>${v.time ? fmtT(v.time) : '—'}</td><td class="wrap">${esc(v.note || '')}</td></tr>`).join('') + '</tbody></table></div>');
}

/* ---------------- alertas ---------------- */
const AL = (() => { try { return JSON.parse(localStorage.getItem('alerts')) || { on: false, min: 30 }; } catch (e) { return { on: false, min: 30 }; } })();
let audio = null;
function saveAL() { try { localStorage.setItem('alerts', JSON.stringify(AL)); } catch (e) {} $('btnAlert').textContent = AL.on ? `Alertas: ${AL.min} min` : 'Alertas: desligados'; $('btnAlert').classList.toggle('on', AL.on); }
function beep() { try { audio = audio || new (window.AudioContext || window.webkitAudioContext)(); const o = audio.createOscillator(), g = audio.createGain(); o.frequency.value = 880; o.connect(g); g.connect(audio.destination); g.gain.setValueAtTime(.001, audio.currentTime); g.gain.exponentialRampToValueAtTime(.3, audio.currentTime + .02); g.gain.exponentialRampToValueAtTime(.001, audio.currentTime + .6); o.start(); o.stop(audio.currentTime + .65); } catch (e) {} }
function notify(title, body) {
  beep();
  try { if ('Notification' in window && Notification.permission === 'granted') { if (navigator.serviceWorker && navigator.serviceWorker.controller) navigator.serviceWorker.ready.then(r => r.showNotification(title, { body, icon: 'icon-192.png' })); else new Notification(title, { body, icon: 'icon-192.png' }); } } catch (e) {}
  document.title = '⚠ ' + title; setTimeout(() => { document.title = 'Tempo Agora'; }, 60000);
}
function checkAlerts() {
  if (!AL.on) return; const N = S.radar, out = [];
  let sent = {}; try { sent = JSON.parse(localStorage.getItem('alSent')) || {}; } catch (e) {}
  const fire = (key, t, b) => { if (sent[key] && Date.now() - sent[key] < 45 * 60000) return; sent[key] = Date.now(); out.push([t, b]); };
  if (N && !N.raining && N.eta != null) { const mins = Math.round((N.time + N.eta * 60000 - Date.now()) / 60000); if (mins <= AL.min) fire('eta' + Math.round((N.time + N.eta * 60000) / 1800000), `Chuva em ~${Math.max(0, mins)} min`, `${LOC.name}: ${intens(Math.max(...N.series.filter(s => s.t >= N.eta && s.t <= N.eta + 20).map(s => s.dbz)))}, vindo do ${opp(N.dirTo)}.`); }
  if (N && N.raining && S.wasRaining === false) fire('start' + Math.round(N.time / 1800000), 'Começou a chover', `${LOC.name}: ${intens(N.series[0].dbz)}.`);
  if (N) for (const c of N.cells.filter(c => c.dbz >= 50 && c.eta != null && c.eta <= 60)) fire('cell' + Math.round(c.lat * 10) + Math.round(c.lon * 10), `Célula forte (${c.dbz} dBZ) chegando`, `Por volta das ${fmtT(N.time + c.eta * 60000)} · ${c.trend || ''}.`);
  for (const a of (S.alerts || []).filter(a => a.lvl >= 2 && activeNow(a))) fire('inmet' + a.id, `INMET: ${a.ev} (${a.sev})`, a.risco.slice(0, 140));
  // só o que vem para cá em até 1 h, já está perto ou está quase parado a ≤30 km (sem vetor: a ≤30 km, como antes)
  if (S.sat) for (const c of comRumo(S.sat.cooling)) { const r = c.rumo;
    const vem = r.classe === 'vem' && rumoHora(r, S.sat.time) - Date.now() <= 60 * 60000, perto = r.classe === 'perto' || ((r.classe === 'parado' || !r.fonte) && c.km <= 30);
    if (vem || perto) fire('sat' + Math.round(S.sat.time / 1800000), 'Tempestade se formando perto', `Nuvem crescendo rápido a ${c.km} km (${c.dir})${vem ? `, vindo para cá (${rumoCurto(r, S.sat.time).replace('vem: ', '')})` : ''}.`); }
  if (S.raios && S.raios.perto15 && S.raios.perto15.d <= 20) fire('raio' + Math.round(Date.now() / 1800000), `Raios a ${f0(S.raios.perto15.d)} km`, `${LOC.name}: descargas nos últimos 15 min. Procure abrigo.`);
  try { localStorage.setItem('alSent', JSON.stringify(sent)); } catch (e) {}
  for (const [t, b] of out.slice(0, 2)) notify(t, b);
}

/* ---------------- ciclo principal ---------------- */
let busy = false, deNovo = false;
async function loadAll() {
  if (busy) { deNovo = true; return; } // ex.: trocou de local durante uma atualização: refaz quando ela acabar
  deNovo = false; busy = true; $('upd').textContent = 'Atualizando…';
  try {
    S.wasRaining = S.radar ? S.radar.raining : undefined;
    const rvP = getJ('https://api.rainviewer.com/public/weather-maps.json').then(r => { S.rv = r; setStatus('Radar (RainViewer)', true, (r.radar.past || []).length + ' quadros', (r.radar.past.slice(-1)[0] || {}).time * 1000); return r; });
    const radarP = rvP.then(rv => Nowcast.radar(rv, LOC.lat, LOC.lon)).then(n => { S.radar = n; setStatus('Nowcast (radar)', true, n.mv ? `movimento ${n.dirTo} ${n.spd} km/h` : 'pouca chuva para medir movimento', n.time); }, e => { S.radar = null; setStatus('Nowcast (radar)', false, e.message); });
    const satP = Nowcast.satellite(LOC.lat, LOC.lon).then(satLimpo).then(s => { S.sat = s; S.satTime = s.time; setStatus('Satélite GOES-19 IR (NASA GIBS)', true, `${s.cooling.length} núcleo(s) crescendo` + (s.descartados ? ` (${s.descartados} descartado(s): a imagem de 20 min antes veio sem dado)` : ''), s.time); }, e => { S.sat = null; S.satErr = e.message; setStatus('Satélite GOES-19 IR (NASA GIBS)', false, e.message); });
    // A sondagem do GFS às vezes leva até 80 s (2 tentativas de 40 s): não segura o Resumo. Espera no máximo 8 s
    // depois do resto; se chegar depois, refaz o risco de tempo severo e os blocos que o usam.
    let levOk = false;
    const levP = loadLevels('gfs').then(() => { levOk = true; setStatus('Perfil vertical GFS', true, '21 níveis'); }).catch(e => setStatus('Perfil vertical GFS', false, e.message));
    const tasks = [
      // falhou: com mais de 90 min, o dado velho sai (senão "próxima 1 h" mostraria horas que já passaram)
      loadDet().catch(e => { if (Date.now() - (S.detEm || 0) > 90 * 60000) { S.det = null; S.wrf = null; } setStatus('Modelos determinísticos', false, e.message); }),
      loadEns().catch(e => { if (Date.now() - (S.ensEm || 0) > 90 * 60000) S.ens = null; setStatus('Ensembles', false, e.message); }),
      loadStations().catch(e => setStatus('Estações INMET', false, e.message)), loadPlacar(), loadPluv().catch(e => { S.pluv = null; setStatus('Pluviômetros CEMADEN e ANA (pelo robô)', false, e.message); }), loadProdutos().catch(e => console.warn(e)),
      rvP.catch(e => setStatus('Radar (RainViewer)', false, e.message)), radarP, satP
    ];
    delete S.cacheLev.ecmwf;
    await Promise.all(tasks);
    await Promise.race([levP, new Promise(r => setTimeout(r, 8000))]);
    const levTarde = !levOk;
    await resolveGeo(); await loadInmet().catch(e => setStatus('Avisos INMET', false, e.message));
    for (const f of [verify, blend, dryWindow, severe]) try { f(); } catch (e) { console.error(e); }
    for (const f of [renderResumo, renderHero, renderPlacar, renderStrip, renderMap, renderCells, renderSat, renderHourly, renderVerif, renderEnsFam, renderModels, renderSevere, renderOfficial, renderExtras, renderStatus, renderComoApp]) try { f(); } catch (e) { console.error(f.name, e); }
    if (levTarde && $('smodel').value === 'gfs') $('skewt').innerHTML = '<p class="mut" style="padding:12px">Carregando perfil…</p>'; // o pedido já está em andamento
    else renderSounding().catch(e => console.error(e));
    if (levTarde) levP.then(() => {
      renderStatus(); if (!levOk) { renderSounding().catch(e => console.error(e)); return; }
      try { severe(); } catch (e) { console.error(e); }
      for (const f of [renderResumo, renderHero, renderSevere, renderComoApp]) try { f(); } catch (e) { console.error(f.name, e); }
      renderSounding().catch(e => console.error(e));
    });
    checkAlerts();
    S.ultimaCompleta = Date.now(); S.ultimaVigia = Date.now(); S.ultimoSat = Date.now(); mostraHora();
  } finally { busy = false; if (deNovo) setTimeout(loadAll, 0); }
}

/* Ao vivo, com o site aberto:
   - a cada 1 min: RainViewer (quadro novo → refaz nowcast e células) e satélite/raios do robô;
   - a cada 5 min: satélite da NASA, estações e avisos do INMET, mosaico Simepar e imagem da NOAA;
   - a cada 15 min: tudo (modelos, ensembles, sondagem, placar), que muda no máximo de hora em hora.
   Só redesenha quando chega dado novo. Também confere quando a aba/celular volta a ficar visível. */
const lastFrame = rv => ((rv && rv.radar && rv.radar.past) || []).slice(-1)[0]?.time || 0;
function mostraHora() { // também a cada vigia: o aviso de dado atrasado precisa aparecer mesmo sem nada novo chegando
  try { renderIdade(); } catch (e) { console.error(e); }
  const bad = Object.values(S.status).filter(v => !v.ok).length;
  $('upd').textContent = `Atualizado às ${fmtT(S.ultimaCompleta || Date.now())} · radar conferido às ${fmtT(S.ultimaVigia || Date.now())} (ao vivo: radar e raios a cada 1 min)` + (bad ? ` · ${bad} fonte(s) com problema` : '');
}
async function vigia() {
  if (busy || document.hidden) return;
  if (Date.now() - (S.ultimaCompleta || 0) > 15 * 60000) return loadAll();
  busy = true;
  try {
    const rv = await getJ('https://api.rainviewer.com/public/weather-maps.json', 15000, 1).catch(() => null);
    const novoRadar = rv && lastFrame(rv) > lastFrame(S.rv);
    const antes = S.raios && S.raios.gerado, satAntes = S.prod && S.prod.sat && S.prod.sat.t;
    await loadProdutos().catch(e => console.warn(e));
    const novoProd = (S.raios && S.raios.gerado) !== antes || (S.prod && S.prod.sat && S.prod.sat.t) !== satAntes;
    let novoSat = false, novoMedio = false;
    if (Date.now() - (S.ultimoSat || 0) > 5 * 60000) { // a cada 5 min: satélite da NASA (imagem nova a cada 10 min), estações e avisos do INMET, imagens
      S.ultimoSat = Date.now(); novoMedio = true;
      await Promise.allSettled([loadStations().catch(e => setStatus('Estações INMET', false, e.message)), loadInmet().catch(e => setStatus('Avisos INMET', false, e.message))]);
      renderImgs();
      await Nowcast.satellite(LOC.lat, LOC.lon).then(satLimpo).then(x => { novoSat = x.time !== S.satTime; S.sat = x; S.satTime = x.time; setStatus('Satélite GOES-19 IR (NASA GIBS)', true, `${x.cooling.length} núcleo(s) crescendo` + (x.descartados ? ` (${x.descartados} descartado(s): a imagem de 20 min antes veio sem dado)` : ''), x.time); }).catch(() => {});
    }
    if (novoRadar) {
      S.wasRaining = S.radar ? S.radar.raining : undefined; S.rv = rv;
      setStatus('Radar (RainViewer)', true, (rv.radar.past || []).length + ' quadros', lastFrame(rv) * 1000);
      await Nowcast.radar(rv, LOC.lat, LOC.lon).then(n => { S.radar = n; setStatus('Nowcast (radar)', true, n.mv ? `movimento ${n.dirTo} ${n.spd} km/h` : 'pouca chuva para medir movimento', n.time); }, e => setStatus('Nowcast (radar)', false, e.message));
    }
    if (novoRadar || novoProd || novoSat) {
      for (const f of [verify, blend, dryWindow, severe]) try { f(); } catch (e) { console.error(e); }
      for (const f of [renderResumo, renderHero, renderStrip, renderMap, renderCells, renderSat, renderHourly, renderVerif, renderSevere, renderStatus, renderComoApp]) try { f(); } catch (e) { console.error(f.name, e); }
      checkAlerts();
    }
    if (novoMedio) { for (const f of [renderOfficial, renderResumo, renderStatus]) try { f(); } catch (e) { console.error(f.name, e); } if (!(novoRadar || novoProd || novoSat)) { try { renderMap(); } catch (e) {} checkAlerts(); } }
    S.ultimaVigia = Date.now(); mostraHora();
  } finally { busy = false; if (deNovo) setTimeout(loadAll, 0); }
}

// Seção "Como cada número é calculado" (como.js)
function renderComoApp() { if (typeof renderComo === 'function') renderComo({ S, $, esc, f0, f1, pct, fmtT, fmtHH, DET, placarAqui, nomePluv }); }

/* ---------------- eventos ---------------- */
const abre = d => { if (d.showModal) d.showModal(); else d.setAttribute('open', ''); }; // showModal: Safari 15.4+
const fecha = d => { if (d.close) d.close(); else d.removeAttribute('open'); };
function initUI() {
  $('btnRefresh').addEventListener('click', loadAll);
  $('btnExplica').addEventListener('click', () => { EXP_TODAS = !EXP_TODAS; for (const k in EXP) delete EXP[k];
    try { localStorage.setItem('explicacoes', EXP_TODAS ? '1' : '0'); } catch (e) {} marcaExplicaTodas(); aplicaExplica(); });
  marcaExplicaTodas(); aplicaExplica();
  // Mais mapas: "Ampliar" faz daquele o mapa grande (os outros dois ficam menores, lado a lado); a escolha fica guardada
  const ampliaMapa = (k, foco) => { const alvo = document.querySelector(`.mapa[data-mapa="${k}"]`); if (!alvo) return;
    document.querySelectorAll('.mapa').forEach(m => m.classList.toggle('grande', m === alvo));
    try { localStorage.setItem('mapaGrande', k); } catch (e) {} if (foco) { alvo.tabIndex = -1; alvo.focus({ preventScroll: true }); alvo.scrollIntoView({ block: 'nearest' }); } }; // o botão some no grande: o foco vai para o cartão
  $('mapas3').addEventListener('click', e => { const b = e.target.closest('[data-amplia]'); if (b) ampliaMapa(b.dataset.amplia, true); });
  try { const k = localStorage.getItem('mapaGrande'); if (k) ampliaMapa(k, false); } catch (e) {}
  // aberto direto num endereço com âncora (ex.: …#pluvtit): abre os blocos fechados do caminho (os #como- ficam com o como.js)
  if (/^#[\w-]+$/.test(location.hash) && !location.hash.startsWith('#como-')) { const el = document.getElementById(location.hash.slice(1)); if (el) revela(el); }
  const dlg = $('dlgLoc');
  $('btnLoc').addEventListener('click', () => { abre(dlg); $('locQ').focus(); });
  $('btnClose').addEventListener('click', () => fecha(dlg));
  $('locForm').addEventListener('submit', async e => {
    e.preventDefault(); const q = $('locQ').value.trim(); if (!q) return; $('results').innerHTML = '<p class="mut">Buscando…</p>';
    try { const j = await getJ(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=8&language=pt`);
      const R = j.results || []; $('results').innerHTML = R.length ? R.map((r, i) => `<button type="button" data-i="${i}">${esc(r.name)} · ${esc(r.admin1 || '')} · ${esc(r.country_code || '')}</button>`).join('') : '<p>Nada encontrado.</p>';
      $('results').onclick = ev => { const b = ev.target.closest('[data-i]'); if (!b) return; const r = R[+b.dataset.i]; saveLoc({ lat: r.latitude, lon: r.longitude, name: r.name, admin1: r.admin1 || '', cc: r.country_code || '', geo: null }); fecha(dlg); loadAll(); };
    } catch (er) { $('results').innerHTML = `<p class="err">${esc(er.message)}</p>`; }
  });
  $('btnGps').addEventListener('click', () => { if (!navigator.geolocation) return; $('results').innerHTML = '<p class="mut">Pegando sua localização…</p>';
    navigator.geolocation.getCurrentPosition(p => { saveLoc({ lat: p.coords.latitude, lon: p.coords.longitude, name: 'Minha localização', admin1: '', cc: 'BR', geo: null }); fecha(dlg); loadAll(); }, er => { $('results').innerHTML = `<p class="err">${esc(er.message)}</p>`; }, { enableHighAccuracy: true, timeout: 15000 }); });
  $('btnCM').addEventListener('click', () => { saveLoc({ ...DEF }); fecha(dlg); loadAll(); });
  const da = $('dlgAlert');
  $('btnAlert').addEventListener('click', () => { $('alOn').checked = AL.on; $('alMin').value = String(AL.min); abre(da); });
  $('alOn').addEventListener('change', async e => { AL.on = e.target.checked; if (AL.on) { beep(); try { if ('Notification' in window && Notification.permission === 'default') await Notification.requestPermission(); } catch (er) {} } saveAL(); });
  $('alMin').addEventListener('change', e => { AL.min = +e.target.value; saveAL(); });
  $('alTest').addEventListener('click', () => notify('Teste de alerta', 'Se você ouviu o bipe, está funcionando.'));
  $('alClose').addEventListener('click', () => fecha(da));
  $('smodel').addEventListener('change', () => renderSounding());
  $('shour').addEventListener('input', () => renderSounding());
  // desenhos com a largura medida na hora (gráfico do Resumo, chance hora a hora, sondagem, calibração): refaz ao girar o celular
  let rt; window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => {
    for (const f of [() => renderGrafico(S.radar), renderHourly, renderSounding, () => S.placar && drawCal($('calfig'), S.placar.calibracao)]) try { f(); } catch (e) {} }, 200); });
  saveAL();
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
}

initUI(); initMap(); initExtras(); loadAll(); setInterval(vigia, 60000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) vigia(); }); // celular voltando da tela bloqueada
}
