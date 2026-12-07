// robo/previsao.mjs — registra o que cada fonte previu, incluindo o PRÓPRIO painel.
// Roda o nowcast.js e o combina.js do site (mesmo código) em Node, com @napi-rs/canvas no lugar do navegador.
//
// Uso: node robo/previsao.mjs <pasta da branch dados>
// Lê:  pontos.json, placar.json (se existir)
// Grava (CSV por dia UTC, só acrescenta):
//   previsoes/AAAA/MM/DD.csv  emissão × alvo × ponto, uma coluna por fonte (mm e/ou probabilidade de ≥0,2 mm);
//                             painel_cal = calibração ligada nesse prazo; na linha prazo=1, as janelas do topo
//                             (painel_j1/j3/j6/j12 = chance de chover na próxima 1/3/6/12 h, como o site mostra);
//                             no fim, a frente D em sombra (mix_ens_p, radar_p, d1_p, d2_p; Combina.variantes)
//   previsoes_tempo/AAAA/MM/DD.csv  temperatura 2 m (°C) e rajada (km/h) de cada determinístico e do painel (mediana),
//                             só nos pontos com estação do INMET (tipo 'inmet') e só nas emissões de 3 em 3 h
//   radar/AAAA/MM/DD.csv      chuva estimada pelo radar em cada quadro sobre cada ponto (raios de ~4 e 15 km)
//   nowcast/AAAA/MM/DD.csv    o que o nowcast disse em cada rodada (chovendo, chegada, fim, chance em 60 min, fim e força pelos cenários)
//                             e as frases do Resumo que o placar confere (narrativa.js): "tem raios" e o tipo de chuva;
//                             no fim, os sinais de chuva nascendo (Nowcast.sinais: células vindo, topos esfriando, raios, eco fraco)
//                             e a chegada em sombra (B1: velocidade estabilizada, ×1,1 e ×1,2; C3: tendência das células e
//                             decaimento do eco fraco nos cenários), que o site ainda não usa
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createCanvas, loadImage } from '@napi-rs/canvas';

const DADOS = path.resolve(process.argv[2] || 'dados');
const UA = 'Mozilla/5.0 (compatible; robo-meteo/1.0)';
const agora = Date.now();

/* ---------- navegador mínimo para o nowcast.js ---------- */
async function baixar(url, tentativas = 3) {
  for (let k = 0; k < tentativas; k++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30000) });
      if (r.ok) return Buffer.from(await r.arrayBuffer());
      if (r.status < 500 && r.status !== 429) return null;
    } catch (e) { /* tenta de novo */ }
    await new Promise(r => setTimeout(r, 1500 * (k + 1)));
  }
  return null;
}
const cacheTiles = new Map(); // pontos vizinhos usam os mesmos tiles: baixa uma vez só
class ImagemNode {
  set src(url) {
    if (!cacheTiles.has(url)) cacheTiles.set(url, baixar(url));
    cacheTiles.get(url).then(b => b ? loadImage(b) : null).then(img => {
      if (!img) throw new Error('sem imagem');
      this._img = img; this.width = img.width; this.height = img.height; this.onload && this.onload();
    }).catch(() => this.onerror && this.onerror());
  }
}
globalThis.Image = ImagemNode;
globalThis.document = {
  createElement() {
    let w = 300, h = 150, cv = null;
    return {
      get width() { return w; }, set width(v) { w = v; }, get height() { return h; }, set height(v) { h = v; },
      getContext() {
        cv = cv || createCanvas(w, h); const ctx = cv.getContext('2d'), draw = ctx.drawImage.bind(ctx);
        ctx.drawImage = (im, ...a) => draw(im._img || im, ...a); return ctx;
      },
      toDataURL() { return ''; }
    };
  }
};
const require = createRequire(import.meta.url);
require('../nowcast.js'); require('../combina.js'); require('../narrativa.js');
const { Nowcast, Combina, Narrativa } = globalThis;

/* ---------- utilidades ---------- */
const iso = ms => new Date(ms).toISOString().slice(0, 16) + 'Z';
const arquivoDoDia = (pasta, ms) => { const d = new Date(ms).toISOString(); return path.join(DADOS, pasta, d.slice(0, 4), d.slice(5, 7), d.slice(8, 10) + '.csv'); };
const r1 = v => v == null || !Number.isFinite(v) ? '' : (Math.round(v * 10) / 10).toString();
const r2 = v => v == null || !Number.isFinite(v) ? '' : (Math.round(v * 100) / 100).toString();
function acrescentar(arq, cab, linhas) {
  if (!linhas.length) return;
  fs.mkdirSync(path.dirname(arq), { recursive: true });
  let alvo = arq;
  if (fs.existsSync(arq)) {
    const primeira = fs.readFileSync(arq, 'utf8').split('\n', 1)[0];
    if (primeira !== cab) { // lista de modelos mudou no meio do dia: abre arquivo novo
      let k = 2; do { alvo = arq.replace(/\.csv$/, `_${k++}.csv`); } while (fs.existsSync(alvo) && fs.readFileSync(alvo, 'utf8').split('\n', 1)[0] !== cab);
    }
  }
  const novo = !fs.existsSync(alvo);
  fs.appendFileSync(alvo, (novo ? cab + '\n' : '') + linhas.join('\n') + '\n');
}
// lê o arquivo do dia e os irmãos _2, _3… (abertos quando o cabeçalho muda), para não repetir linhas
const irmaos = arq => { const d = path.dirname(arq), b = path.basename(arq, '.csv'); return fs.existsSync(d) ? fs.readdirSync(d).filter(f => f === b + '.csv' || new RegExp(`^${b}_\\d+\\.csv$`).test(f)).map(f => path.join(d, f)) : []; };
const chavesExistentes = (arq, n) => { const s = new Set(); for (const f of irmaos(arq)) if (fs.existsSync(f)) for (const l of fs.readFileSync(f, 'utf8').split('\n').slice(1)) if (l) s.add(l.split(',').slice(0, n).join(',')); return s; };
async function json(url, tentativas = 3) { const b = await baixar(url, tentativas); if (!b) throw new Error('falhou: ' + url.slice(0, 90)); return JSON.parse(b.toString('utf8')); }
const lista = x => Array.isArray(x) ? x : [x];

/* ---------- entrada ---------- */
const pontos = JSON.parse(fs.readFileSync(path.join(DADOS, 'pontos.json'), 'utf8')).pontos;
let placar = null; try { placar = JSON.parse(fs.readFileSync(path.join(DADOS, 'placar.json'), 'utf8')); } catch (e) { /* ainda não há */ }
let wrf = null; try { wrf = JSON.parse(fs.readFileSync(path.join(DADOS, 'inpe', 'wrf.json'), 'utf8')); } catch (e) { /* robo/inpe.py ainda não rodou */ }
const { DET, ENSF } = Combina;

/* ---------- por ponto: quem recebe previsão dos modelos nesta rodada ---------- */
// chegada em sombra (B1, Nowcast.radar com sombra: true), no fim do nowcast/*.csv: eta_estab (+ faixa e fração de
// cenários que chegam) com a velocidade estabilizada pelos pares de quadros dos últimos ~60 min, o vetor estabilizado
// no ponto (km/h e de onde vem), quantos campos de movimento entraram, e a chegada com a velocidade ×1,1 e ×1,2
const SOMBRA = ['eta_estab', 'eta_estab_p10', 'eta_estab_p90', 'estab_p_chega', 'estab_vel_kmh', 'estab_dir_graus', 'estab_campos', 'eta_k11', 'eta_k12'];
// C2 (sombra): chance de chuva sem aviso em 60 min (Nowcast.pNasce / pNasceLog), vazio quando o nowcast já avisa
const NASCE = ['p_nasce', 'p_nasce_lg'];
// Rumo das nuvens crescendo (06/12/2026; Nowcast.SINAIS_VEM, no fim do nowcast/*.csv): vem para cá, talvez, passa de lado,
// se afasta; e a C2 em sombra contando só a nuvem que não passa de lado nem vai embora (Nowcast.pNasceVem / pNasceLogVem)
const NASCE_VEM = ['p_nasce_vem', 'p_nasce_lg_vem', 'rumo_v']; // rumo_v = versão da conta do rumo (Nowcast.RUMO_V; o placar só usa a atual)
// Frente D (sombra; Combina.variantes): mix_ens_p = média das famílias de ensemble antes de entrar o radar, radar_p = chance
// do radar na hora antes da mistura (vazia sem radar), d1_p = peso do radar aprendido por prazo, d2_p = só as melhores
// famílias por banda; todas ANTES da calibração (comparar com painel_pb). O site não usa.
const COMB = ['mix_ens_p', 'radar_p', 'd1_p', 'd2_p'];
// C3 (sombra): chegada com a tendência das células nos 36 cenários (cel) e com o eco <35 dBZ perdendo 1 dBZ/10 min
// (dec); mesma regra da eta_min. Vazias quando já chove. Sem célula com tendência, cel = atual (igual à eta_min).
// cel_toca = fração dos cenários que passam por célula com tendência; cel_taxa = taxa mediana (dBZ/10 min) delas;
// cel_tend_n = células com tendência usadas (de toda a área do radar do ponto)
const SOMBRA_C3 = ['eta_cel', 'eta_cel_p10', 'eta_cel_p90', 'cel_p_chega', 'cel_toca', 'cel_taxa', 'cel_tend_n', 'eta_dec', 'eta_dec_p10', 'eta_dec_p90', 'dec_p_chega'];
const JANELAS = [1, 3, 6, 12]; // horas das janelas do topo ("próximas 3h: 40%") — Combina.blend devolve p1/p3/p6/p12
const COLS = ['emissao', 'alvo', 'prazo', 'ponto', ...DET.map(d => d[0] + '_mm'), ...ENSF.flatMap(([, f]) => [`ens_${f}_p`, `ens_${f}_mm`]), 'painel_p', 'painel_pb', 'painel_mm', 'painel_wradar',
  'painel_cal', ...JANELAS.map(k => 'painel_j' + k), ...COMB, 'painel_h20'];
const CAB = COLS.join(',');
// Temperatura e rajada (A3): arquivo à parte, para não inchar o previsoes/*.csv. Painel = mediana dos determinísticos
// na hora (a mesma conta do app.js para a temperatura das próximas horas; o site não mostra rajada por hora).
const COLS_TEMPO = ['emissao', 'alvo', 'prazo', 'ponto', ...DET.flatMap(d => [d[0] + '_t2m', d[0] + '_raj']), 'painel_t2m', 'painel_raj'];
const mediana = a => { const v = a.filter(Number.isFinite).sort((x, y) => x - y); return v.length ? v[Math.floor(v.length / 2)] : null; };
const horaEmissao = Math.floor(agora / 3600e3) * 3600e3;
const arqPrev = arquivoDoDia('previsoes', agora);
const jaEmitido = [...chavesExistentes(arqPrev, 1)].some(k => k.slice(0, 13) === iso(horaEmissao).slice(0, 13));
const horaUTC = new Date(agora).getUTCHours();
const prazoMax = horaUTC % 6 === 0 ? 24 : 12; // 13–24 h só 4×/dia: bastante caso, arquivo menor
// Cidades do CEMADEN (tipo 'cemaden', só para o placar): previsão dos modelos de 3 em 3 h. As horas de chuva contam
// uma vez por ponto × hora, então isso não tira casos; só poupa o Open-Meteo (cada ponto conta como um pedido).
// O nowcast roda em todos os pontos a cada rodada (não usa o Open-Meteo).
const principais = pontos.filter(p => p.tipo !== 'cemaden'), cidades = pontos.filter(p => p.tipo === 'cemaden');
const lotes = jaEmitido ? [] : [principais, ...(horaUTC % 3 === 0 && cidades.length ? [cidades] : [])];

console.log(`pontos: ${principais.map(p => p.id).join(', ')} + ${cidades.length} cidades do CEMADEN · modelos: ${jaEmitido ? 'já registrados nesta hora' : lotes.map(l => l.length).join(' + ') + ' pontos'}`);
// Open-Meteo por lote (um lote que falha não derruba o outro nem o nowcast)
async function openMeteo(pts) {
  const la = pts.map(p => p.lat), lo = pts.map(p => p.lon);
  const [detP, ensP, ...extrasP] = await Promise.allSettled([
    json(Combina.detUrl(la, lo, DET.filter(Combina.doOpenMeteo))), json(Combina.ensUrl(la, lo)),
    ...DET.filter(Combina.extraOM).map(d => json(Combina.detUrl(la, lo, [d]), 2))
  ]);
  if (detP.status !== 'fulfilled' && ensP.status !== 'fulfilled') console.error(`Open-Meteo indisponível (${pts.length} pontos):`, detP.reason?.message, ensP.reason?.message);
  const det = detP.status === 'fulfilled' ? lista(detP.value) : null, ens = ensP.status === 'fulfilled' ? lista(ensP.value) : null;
  DET.filter(Combina.extraOM).forEach((d, k) => { const e = extrasP[k]; if (e.status === 'fulfilled' && det) lista(e.value).forEach((x, i) => Combina.mergeExtra(det[i], x, d[0])); else if (det) console.warn('extra sem dado:', d[0]); });
  return pts.map((p, i) => [p.id, { det: det ? det[i] : null, ens: ens ? ens[i] : null }]);
}
const PROD = 'https://raw.githubusercontent.com/PedroH-Tardivo/painel-tempo/produtos/';
const [omP, rvP, raiosP, satP] = await Promise.allSettled([
  Promise.all(lotes.map(openMeteo)).then(ls => new Map(ls.flat())),
  json('https://api.rainviewer.com/public/weather-maps.json'),
  json(PROD + 'raios.json?t=' + agora, 2),
  json(PROD + 'satelite.json?t=' + agora, 2)
]);
const om = omP.status === 'fulfilled' ? omP.value : new Map();
const rv = rvP.status === 'fulfilled' ? rvP.value : null;
if (!rv) console.error('RainViewer indisponível:', rvP.reason?.message);
// raios do GLM e topo da nuvem (produtos do robô de satélite), para as frases "tem raios" e "nuvem de tempestade"
const raios = raiosP.status === 'fulfilled' && raiosP.value.gerado ? { gerado: Date.parse(raiosP.value.gerado), de: raiosP.value.de ? Date.parse(raiosP.value.de) : null, lista: (raiosP.value.raios || []).map(r => ({ la: r[0], lo: r[1], t: r[2] * 1000 })) } : null;
const sat = satP.status === 'fulfilled' ? satP.value : null; // satelite.json cru, para Nowcast.sinais
let topo = null;
if (satP.status === 'fulfilled' && satP.value.tempo) {
  try {
    const im = await loadImage(await baixar(PROD + 'satelite/temp.png?t=' + agora, 2)), cv = createCanvas(im.width, im.height), cx = cv.getContext('2d');
    cx.drawImage(im, 0, 0); topo = Narrativa.topoGrade(cx.getImageData(0, 0, im.width, im.height).data, im.width, im.height, satP.value.caixa, Date.parse(satP.value.tempo));
  } catch (e) { console.warn('temp.png:', e.message); }
}
console.log(`raios: ${raios ? `${raios.lista.length} (gerado há ${Math.round((agora - raios.gerado) / 60000)} min)` : 'sem dado'} · topo: ${topo ? `imagem de ${Math.round((agora - topo.tempo) / 60000)} min atrás` : 'sem dado'}`);

/* Vento "guia" (média de 850/700/500/300 hPa, GFS) para o rumo das nuvens crescendo onde não há chuva no radar para medir
   o movimento. Um pedido só por rodada (no 1º ponto que precisar), no 1º ponto principal: o vento dessa altura muda pouco
   nos ~200 km dos pontos do robô. Sem resposta: nada de rumo nesses pontos (vem_fonte vazio). */
let ventoP = null;
function ventoGuia() {
  if (!ventoP) ventoP = (async () => {
    const pt = principais[0] || pontos[0], lv = [850, 700, 500, 300];
    const j = await json(`https://api.open-meteo.com/v1/forecast?latitude=${pt.lat}&longitude=${pt.lon}&hourly=${lv.flatMap(p => [`wind_speed_${p}hPa`, `wind_direction_${p}hPa`]).join(',')}&wind_speed_unit=kmh&models=gfs_seamless&timezone=GMT&past_hours=1&forecast_hours=2`, 2);
    const T = j.hourly.time.map(t => Date.parse(t + 'Z')); let i = 0; T.forEach((t, k) => { if (Math.abs(t - agora) < Math.abs(T[i] - agora)) i = k; });
    return Nowcast.ventoGuia(lv.map(p => [j.hourly[`wind_speed_${p}hPa`][i], j.hourly[`wind_direction_${p}hPa`][i]]));
  })().catch(e => { console.warn('vento guia (Open-Meteo):', e.message); return null; });
  return ventoP;
}
// precisa do vento? sem campo de movimento do radar e com nuvem crescendo a ≤100 km do ponto
const precisaVento = (N, pt) => !(N.mv && N.aux && N.aux.campo) && sat && Array.isArray(sat.crescendo_pontos || sat.crescendo)
  && (sat.crescendo_pontos || sat.crescendo).some(c => Math.hypot((c.lat - pt.lat) * 111, (c.lon - pt.lon) * 111 * Math.cos(pt.lat * Math.PI / 180)) <= 110);

/* ---------- por ponto ---------- */
const t0 = Date.now();
const linhasPrev = [], linhasRadar = new Map(), linhasNow = [], linhasTempo = [];
const cal = Combina.calibra(placar); // o mesmo para todos os pontos; cal.ativa(prazo) vai para painel_cal
const gravaTempo = horaUTC % 3 === 0; // temperatura e rajada de 3 em 3 h (os modelos não mudam de hora em hora)

for (const pt of pontos) {
  let N = null;
  if (rv) { try { N = await Nowcast.radar(rv, pt.lat, pt.lon, { images: false, sombra: true }); } catch (e) { console.warn(pt.id, 'nowcast:', e.message); } }
  const M = om.get(pt.id) || {};
  const D = M.det ? Combina.parseDet(M.det, agora) : null;
  Combina.juntaInpe(D, wrf, pt.lat, pt.lon, agora);
  const E = M.ens ? Combina.parseEns(M.ens, agora) : null;
  const verif = Combina.verify(N, D);
  const peso = Combina.pesoFamilia(placar, verif);
  const B = Combina.blend(E, N, peso, cal, Nowcast.rate);
  const V = Combina.variantes(B, E, peso, placar); // frente D em sombra (não muda B)

  if (N) {
    for (const o of N.obs) if (o.dbz != null) {
      const k = `${iso(o.time)},${pt.id}`;
      linhasRadar.set(k, `${k},${o.dbz},${r2(o.rate)},${r2(o.area)},${o.dbz2 ?? ''}`);
    }
    const p60 = N.mv ? Math.max(0, ...N.series.filter(s => s.t > 0 && s.t <= 60 && s.p != null).map(s => s.p)) : null;
    const ee = N.etaEns; // faixa da chegada (10% e 90% dos cenários que chegam) e fração de cenários que trazem chuva em 3 h
    // fim pelos cenários (o que o Resumo mostra): p90 vazio com fim_med preenchido = "depois de 3 h"; força = classe
    // (1 fraca … 4 muito forte) do pico previsto (já chovendo: próxima 1 h; chegando: 30 min depois da chegada)
    const fe = N.fimEns, fin = v => v == null || !Number.isFinite(v) ? '' : v, pc = N.cen && N.cen.pico;
    const reg = Narrativa.registro(Narrativa.avalia({ N, raios, topo, agora })); // frases conferidas no placar
    const vento = precisaVento(N, pt) ? await ventoGuia() : null;
    const sn = Nowcast.sinais(N, { raios, sat, topo, agora, vento }); // sinais de chuva nascendo (colunas no fim; a C2 usa)
    const so = N.sombra || {}, se = so.estab; // chegada em sombra (B1): velocidade estabilizada e ×1,1/×1,2
    const sombra = [se ? se.med ?? '' : '', se ? se.p10 ?? '' : '', se ? se.p90 ?? '' : '', se ? r2(se.pChega) : '', so.vel ?? '', so.dir ?? '', so.campos ?? '', so.k11 ?? '', so.k12 ?? ''];
    const nc = { chovendo: N.raining, eta_min: N.eta ?? null }, pn = Nowcast.pNasce(sn, nc), pl = Nowcast.pNasceLog(sn, nc);
    const sc3 = so.cel, sd3 = so.dec, c3 = [sc3 ? sc3.med ?? '' : '', sc3 ? sc3.p10 ?? '' : '', sc3 ? sc3.p90 ?? '' : '', sc3 ? r2(sc3.pChega) : '', sc3 ? r2(sc3.toca) : '', sc3 ? sc3.taxa ?? '' : '', sc3 ? sc3.celulas : '',
      sd3 ? sd3.med ?? '' : '', sd3 ? sd3.p10 ?? '' : '', sd3 ? sd3.p90 ?? '' : '', sd3 ? r2(sd3.pChega) : '']; // C3 (sombra)
    linhasNow.push([iso(agora), pt.id, iso(N.time), N.raining ? 1 : 0, N.eta ?? '', N.end ?? '', r2(p60), N.mv ? 1 : 0, N.spd ?? '', ee ? ee.p10 ?? '' : '', ee ? ee.p90 ?? '' : '', ee ? r2(ee.pChega) : '',
      fe ? (fe.pAcaba >= .5 ? fin(fe.med) : 'inf') : '', fe ? fin(fe.p10) : '', fe ? fin(fe.p90) : '', fe ? r2(fe.pAcaba) : '', pc ? Nowcast.forca(pc.dbz) : '', pc ? pc.t : '', reg.diz_raios, reg.raios_origem, reg.tipo, ...Nowcast.SINAIS.map(k => sn[k] ?? ''), ...sombra, pn ?? '', pl ?? '', ...c3,
      ...Nowcast.SINAIS_VEM.map(k => sn[k] ?? ''), Nowcast.pNasceVem(sn, nc) ?? '', Nowcast.pNasceLogVem(sn, nc) ?? '', Nowcast.RUMO_V].join(','));
  }

  if (!jaEmitido && D && gravaTempo && pt.tipo === 'inmet') { // só onde há verdade (estação do INMET)
    for (let h = 1; h <= prazoMax; h++) {
      const jd = D.i0 + h; if (jd >= D.T.length) break;
      const row = { emissao: iso(agora), alvo: iso(D.T[jd]), prazo: h, ponto: pt.id }, ts = [], rs = [];
      for (const [m] of DET) {
        const t = (D.h['temperature_2m_' + m] || [])[jd], r = (D.h['wind_gusts_10m_' + m] || [])[jd];
        row[m + '_t2m'] = r1(t); row[m + '_raj'] = r1(r); ts.push(t); rs.push(r);
      }
      row.painel_t2m = r1(mediana(ts)); row.painel_raj = r1(mediana(rs));
      linhasTempo.push(COLS_TEMPO.map(c => row[c] ?? '').join(','));
    }
  }
  if (jaEmitido || !E) continue;
  const T = E.T;
  for (let h = 1; h <= prazoMax; h++) {
    const j = E.i0 + h; if (j >= T.length) break;
    const fim = T[j], row = { emissao: iso(agora), alvo: iso(fim), prazo: h, ponto: pt.id };
    if (D) { const jd = D.T.indexOf(fim); for (const [m] of DET) row[m + '_mm'] = jd < 0 ? '' : r1((D.h['precipitation_' + m] || [])[jd]); }
    for (const f of E.fam) { const n = f.mem.length, v = f.mem.map(m => m[j]).sort((a, b) => a - b); row[`ens_${f.name}_p`] = r2(f.mem.filter(m => m[j] >= .2).length / n); row[`ens_${f.name}_mm`] = r1(v[Math.floor(n / 2)]); }
    const hb = B && B.hours.find(x => x.end === fim);
    if (hb) Object.assign(row, { painel_p: r2(hb.p), painel_pb: r2(hb.pb), painel_mm: r1(hb.mm), painel_wradar: r2(hb.w), painel_cal: cal.ativa && cal.ativa(h) ? 1 : 0 });
    const hv = V.find(x => x.end === fim);
    if (hv) Object.assign(row, { mix_ens_p: r2(hv.ens), radar_p: r2(hv.radar), d1_p: r2(hv.d1), d2_p: r2(hv.d2) });
    if (h === 1 && B) { for (const k of JANELAS) row['painel_j' + k] = r2(B['p' + k]); row.painel_h20 = r2(B.heavy); } // uma vez por emissão × ponto; h20 = chance de ≥20 mm em 12 h (o site mostra)
    linhasPrev.push(COLS.map(c => row[c] ?? '').join(','));
  }
}

acrescentar(arqPrev, CAB, linhasPrev);
acrescentar(arquivoDoDia('previsoes_tempo', agora), COLS_TEMPO.join(','), linhasTempo);
// radar: um arquivo por dia do quadro; sem repetir quadros já gravados
const porDia = new Map();
for (const [k, l] of linhasRadar) { const arq = arquivoDoDia('radar', Date.parse(k.split(',')[0])); if (!porDia.has(arq)) porDia.set(arq, []); porDia.get(arq).push([k, l]); }
for (const [arq, ls] of porDia) { const ja = chavesExistentes(arq, 2); acrescentar(arq, 'quadro,ponto,dbz,mm_h_4km,mm_h_15km,dbz_2km', ls.filter(([k]) => !ja.has(k)).map(([, l]) => l).sort()); }
acrescentar(arquivoDoDia('nowcast', agora), 'emissao,ponto,quadro,chovendo,eta_min,fim_min,p60,movimento,vel_kmh,eta_p10,eta_p90,p_chega,fim_med,fim_p10,fim_p90,p_acaba,forca_prev,forca_min,diz_raios,raios_origem,tipo,' + Nowcast.SINAIS.join(',') + ',' + SOMBRA.join(',') + ',' + NASCE.join(',') + ',' + SOMBRA_C3.join(',') + ',' + Nowcast.SINAIS_VEM.join(',') + ',' + NASCE_VEM.join(','), linhasNow);

console.log(`tempo do nowcast em ${pontos.length} pontos: ${Math.round((Date.now() - t0) / 1000)} s`);
console.log(`previsões: ${jaEmitido ? 'já registradas nesta hora' : linhasPrev.length + ' linhas'} · temperatura/rajada: ${linhasTempo.length} · quadros de radar novos: ${linhasRadar.size} · nowcast: ${linhasNow.length} · tiles baixados: ${cacheTiles.size}`);
