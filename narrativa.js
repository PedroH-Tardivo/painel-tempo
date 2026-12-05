/* narrativa.js — as frases do Resumo (o topo do site), iguais no site e no robô (como o combina.js).
   Cada frase é uma regra com limiar: se a regra não fecha ou falta dado, a frase não aparece. O método de cada uma
   está no item "Frases do Resumo" e "Raios, nuvem de tempestade e tipo de chuva" do como.js; o robô grava o que
   foi dito (robo/previsao.mjs) e o placar confere (robo/verifica.py).

   Entradas (todas opcionais menos N):
     N        resultado de Nowcast.radar (origem, forma, cenários…)
     raios    { lista: [{ la, lo, t (ms) }], gerado (ms) }        raios do GLM (raios.json do robô)
     topo     Narrativa.topoGrade(…)                               temperatura do topo da nuvem (temp.png do robô)
     estacoes [{ nome, la, lo, t (fim da hora, ms), rain (mm), gust (km/h), fonte? }]   INMET, última hora fechada;
             fonte: 'pluv' = pluviômetros de uma cidade do robô (CEMADEN + ANA, mediana), chega com 1–2 h de atraso
     agora    ms (padrão Date.now())
   Uso: const A = Narrativa.avalia({ N, raios, topo, estacoes }); const F = Narrativa.frases(A, { fmtT });
   F = [{ id, texto, grau, detalhe, t }] em ordem de tempo (t em min: passado < 0 < futuro). */
(function (G) {
  'use strict';
  const RAD = Math.PI / 180;
  const km = (a, b, c, d) => 6371 * Math.hypot((d - b) * RAD * Math.cos((a + c) / 2 * RAD), (c - a) * RAD);
  const f1 = v => v == null || !Number.isFinite(v) ? '—' : (Math.round(v * 10) / 10).toLocaleString('pt-BR');
  const f0 = v => v == null || !Number.isFinite(v) ? '—' : Math.round(v).toLocaleString('pt-BR');
  const pc = v => Math.round(v * 100) + '%';
  const COMP = ['N', 'NE', 'L', 'SE', 'S', 'SO', 'O', 'NO'];
  const opp = d => COMP[(COMP.indexOf(d) + 4) % 8];
  const NOME_DIR = { N: 'norte', NE: 'nordeste', L: 'leste', SE: 'sudeste', S: 'sul', SO: 'sudoeste', O: 'oeste', NO: 'noroeste' };
  const kmh5 = v => Math.max(5, Math.round(v / 5) * 5);
  const fmtPadrao = ms => new Date(ms).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });
  // minutos arredondados (5 min até 1 h, 10 min depois): o minuto exato seria precisão falsa
  const emQuanto = mins => mins <= 5 ? null : mins < 58 ? `${Math.round(mins / 5) * 5} min` : (m => m % 60 ? `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}` : m === 60 ? '1 hora' : `${m / 60} horas`)(Math.round(mins / 10) * 10);
  const NC = () => G.Nowcast;
  const forcaNome = d => NC().FORCAS[NC().forca(d)] + (d >= 55 ? ' (pode ter granizo)' : '');

  // Limiares (o como.js mostra estes mesmos números)
  const R = {
    raiosMin: 15,        // raios dos últimos 15 min…
    raiosKm: 12,         // …a até 12 km de um pixel da origem
    raiosVelho: 20,      // raios.json com mais de 20 min: sem dado (nem diz que tem, nem que não tem)
    topoFrio: -50,       // nuvem de tempestade sem raios: topo ≤ −50 °C…
    topoKm: 15,          // …no mínimo num raio de 15 km (paralaxe do GOES)…
    topoDbz: 45,         // …de um pixel da origem com eco ≥45 dBZ
    topoVelho: 60,       // imagem do satélite com até 60 min
    estKm: 10,           // estação a até 10 km do rastro de 60 min da chuva…
    estMm: 1,            // …com ≥1 mm na última hora fechada…
    estVelho: 90,        // …e dado com até 90 min
    pluvVelho: 150,      // pluviômetros das cidades (pelo robô, CEMADEN + ANA): até 150 min (chegam com 1–2 h de atraso)
    talvezMin: 0.05      // "pode chegar chuva": sem horário (<50% dos cenários), mas ≥5% (2 de 36) trazem chuva em 3 h. Em 02–05/12
                         // choveu em até 2 h em 48 de 91 casos assim (53%, 4 dias), contra 2% quando nenhum cenário trazia
  };
  const TIPOS = {
    linha: 'uma linha de temporais', faixa: 'uma faixa organizada de chuva',
    area: 'chuva contínua numa área grande', pancadas: 'pancadas de chuva espalhadas'
  };

  /* Temperatura do topo da nuvem lida do temp.png do robô (°C = valor/1,5 − 110; 0 = sem dado), Web Mercator na caixa
     [lat0, lon0, lat1, lon1]. dados = RGBA (o canal vermelho basta). min(lat, lon, km) = o mais frio num raio. */
  function topoGrade(dados, w, h, caixa, tempo) {
    const [la0, lo0, la1, lo1] = caixa, merc = la => Math.log(Math.tan(Math.PI / 4 + la * RAD / 2)), m0 = merc(la0), m1 = merc(la1);
    const v = (x, y) => { if (x < 0 || y < 0 || x >= w || y >= h) return NaN; const c = dados[(y * w + x) * 4]; return c ? c / 1.5 - 110 : NaN; };
    const xy = (lat, lon) => [Math.floor((lon - lo0) / (lo1 - lo0) * w), Math.floor((m1 - merc(lat)) / (m1 - m0) * h)];
    const kmpx = lat => 111.32 * Math.cos(lat * RAD) * (lo1 - lo0) / w;
    return {
      tempo, kmpx,
      em: (lat, lon) => { const [x, y] = xy(lat, lon); return v(x, y); },
      min: (lat, lon, r) => {
        const [x, y] = xy(lat, lon), rp = r / kmpx(lat), Rp = Math.ceil(rp); let m = Infinity;
        for (let j = -Rp; j <= Rp; j++) for (let i = -Rp; i <= Rp; i++) if (i * i + j * j <= rp * rp) { const t = v(x + i, y + j); if (t < m) m = t; }
        return Number.isFinite(m) ? m : NaN;
      }
    };
  }

  /* Avalia as regras; não escreve texto (o robô usa só isto). */
  function avalia({ N, raios, topo, estacoes, agora = Date.now() }) {
    const A = { N, agora, aplica: false, origem: null, raios: null, cb: null, tipo: null, passou: null };
    if (!N || !N.mv) return A;
    A.aplica = N.raining || N.eta != null; // só se fala da chuva que está aqui ou que vem (≥50% dos cenários)
    const O = N.origem; A.origem = O;
    if (!A.aplica || !O) return A;
    // caixa da origem com folga, para filtrar raios e estações rápido
    let la0 = 90, la1 = -90, lo0 = 180, lo1 = -180;
    for (const p of O.pts) { if (p.lat < la0) la0 = p.lat; if (p.lat > la1) la1 = p.lat; if (p.lon < lo0) lo0 = p.lon; if (p.lon > lo1) lo1 = p.lon; }
    const perto = (lat, lon, pts) => { let m = Infinity; for (const p of pts) { const d = km(lat, lon, p.lat, p.lon); if (d < m) m = d; } return m; };

    // 1) raios do GLM nos últimos 15 min a ≤12 km da origem
    if (raios && Number.isFinite(raios.gerado)) {
      const idade = (agora - raios.gerado) / 60000, ref = raios.gerado, de = ref - R.raiosMin * 60000, g = R.raiosKm / 111;
      if (idade <= R.raiosVelho) {
        let n = 0, dmin = Infinity;
        for (const r of raios.lista || []) {
          if (r.t < de || r.t > ref + 60000 || r.la < la0 - g || r.la > la1 + g || r.lo < lo0 - g * 1.2 || r.lo > lo1 + g * 1.2) continue;
          const d = perto(r.la, r.lo, O.pts); if (d <= R.raiosKm) n++; if (d < dmin) dmin = d;
        }
        A.raios = { ok: n >= 1, n, dmin: Number.isFinite(dmin) ? dmin : null, de, ate: ref, idade: Math.round(idade) };
      } else A.raios = { ok: false, velho: true, idade: Math.round(idade) };
    }

    // 2) nuvem de tempestade: raios, ou topo ≤ −50 °C (mínimo a 15 km) sobre eco ≥45 dBZ da origem
    let topoCb = null, nFortes = 0;
    if (topo && Number.isFinite(topo.tempo) && (agora - topo.tempo) / 60000 <= R.topoVelho) {
      for (const p of O.pts) if (p.dbz >= R.topoDbz) { nFortes++; const t = topo.min(p.lat, p.lon, R.topoKm); if (Number.isFinite(t) && (topoCb == null || t < topoCb)) topoCb = t; }
    }
    const topoOk = topoCb != null && topoCb <= R.topoFrio;
    A.cb = { ok: !!(A.raios && A.raios.ok) || topoOk, porRaios: !!(A.raios && A.raios.ok), topoOk, topoMin: topoCb, nFortes,
      topoIdade: topo && Number.isFinite(topo.tempo) ? Math.round((agora - topo.tempo) / 60000) : null };

    // 3) tipo pela forma do eco (nowcast.js, formaEco)
    if (N.forma) A.tipo = { ...N.forma, ok: !!N.forma.classe };

    // 4) estações do INMET e pluviômetros das cidades por onde a chuva passou: a ≤10 km do rastro (origem agora e 10…60 min antes)
    if (estacoes && estacoes.length) {
      const rastro = O.pts.map(p => ({ lat: p.lat, lon: p.lon })).concat(O.rastro || []);
      const lista = [];
      for (const s of estacoes) {
        if (!Number.isFinite(s.la) || !Number.isFinite(s.t) || (agora - s.t) / 60000 > (s.fonte === 'pluv' ? R.pluvVelho : R.estVelho)) continue;
        const d = perto(s.la, s.lo, rastro);
        if (d <= R.estKm) lista.push({ ...s, dRastro: d, ok: s.rain >= R.estMm });
      }
      lista.sort((a, b) => (b.rain ?? -1) - (a.rain ?? -1));
      A.passou = { ok: lista.some(s => s.ok), lista };
    }
    return A;
  }

  /* Fim da chuva pelos 36 cenários: só dá horário se ≥50% dos cenários acabam em 3 h. */
  function fraseFim(N, fmtT = fmtPadrao, agora = Date.now()) {
    const F = N && N.fimEns; if (!F) return null;
    const t = m => fmtT(N.time + m * 60000);
    if (F.pAcaba < .5 || !Number.isFinite(F.med)) return `Deve continuar por mais de 3 horas (até depois das ${t(180)}).`;
    if (N.time + F.med * 60000 <= agora) return 'Deve parar ou enfraquecer a qualquer momento.';
    const fx = F.p90 - F.p10 >= 10 ? (Number.isFinite(F.p90) ? `entre ${t(F.p10)} e ${t(F.p90)}` : `entre ${t(F.p10)} e depois das ${t(180)}`) : null;
    return `Deve parar por volta das ${t(F.med)}` + (fx ? ` (${fx})` : '') + '.';
  }

  /* Texto das frases, em ordem de tempo. */
  function frases(A, { fmtT = fmtPadrao, talvez = null } = {}) { // talvez = placar.nowcast.talvez.talvez (frequência conferida)
    const out = [], N = A.N, agora = A.agora; if (!N || !N.mv) return out;
    const add = (id, t, grau, texto, detalhe) => out.push({ id, t, grau, texto, detalhe });
    const cen = N.cen, pico = cen && cen.pico, d0 = N.series[0].dbz, O = A.origem;
    const onde = O ? `a ~${f0(O.km)} km para o ${NOME_DIR[O.dir]} daqui` : '';

    // chovendo agora: força e há quanto tempo
    if (N.raining) {
      const D = N.desde;
      if (D) {
        const m = Math.round((agora - D.desde) / 60000), q = emQuanto(m);
        add('desde', -Math.max(1, m), 'radar', `Chuva ${forcaNome(d0)} agora. ` + (D.mais ? `Chove há mais de ${emQuanto(Math.round((agora - N.frames[0]) / 60000)) || '2 horas'}` : q ? `Começou há cerca de ${q} (às ${fmtT(D.desde)})` : 'Começou há poucos minutos') + (D.mm >= .2 ? `; ~${f1(D.mm)} mm até agora (estimativa do radar).` : '.'),
          `${d0} dBZ a ~2 km; chove (≥20 dBZ) desde o quadro das ${fmtT(D.desde)}${D.mais ? ' ou antes' : ''}; ~${f1(D.mm)} mm pelo radar.`);
      } else add('desde', -1, 'radar', `Chuva ${forcaNome(d0)} agora.`, `${d0} dBZ a ~2 km.`);
    }
    // pode chegar, sem certeza: parte dos cenários traz a chuva, mas menos da metade (sem horário oficial)
    const EE = N.etaEns;
    if (!N.raining && N.eta == null && EE && EE.pChega >= R.talvezMin && EE.pChega < 0.5 && Number.isFinite(EE.med)) {
      const q = Math.round(EE.pChega * 10);
      add('talvez', EE.med, 'previsao', `Pode chegar chuva por volta das ${fmtT(N.time + EE.med * 60000)}, mas sem certeza: ${q <= 1 ? 'menos de 1 em cada 10' : q + ' em cada 10'} simulações do movimento trazem a chuva até aqui.` + (talvez && talvez.casos >= 30 && talvez.dias >= 3 && talvez.freq_2h != null ? ` Em situações assim, choveu em ${Math.max(1, Math.round(talvez.freq_2h * 10))} de cada 10 vezes.` : ''),
        `${Math.round(EE.pChega * 100)}% dos ${EE.n} cenários trazem ≥20 dBZ em 3 h (horário só com ≥50%); mediana ${fmtT(N.time + EE.med * 60000)} entre os que chegam.`);
    }
    // por onde passou (estações do INMET e pluviômetros das cidades)
    if (A.passou && A.passou.ok) {
      const L = A.passou.lista.filter(s => s.ok).slice(0, 2);
      const pl = s => s.fonte === 'pluv', hora = s => `entre ${fmtT(s.t - 3600000)} e ${fmtT(s.t)}`;
      const mesmaHora = L.every(s => s.t === L[0].t);
      const um = s => (pl(s) ? `os pluviômetros de ${s.nome} mediram ${f1(s.rain)} mm` : `a estação do INMET de ${s.nome} mediu ${f1(s.rain)} mm`)
        + (mesmaHora ? '' : ` ${hora(s)}`) + (Number.isFinite(s.gust) ? `, com rajada de ${f0(s.gust)} km/h` : '');
      add('passou', -60, 'medido', `Por onde essa chuva passou${mesmaHora ? ', ' + hora(L[0]) : ''}: ${L.map(um).join('; ')}.`,
        A.passou.lista.map(s => `${s.nome} (${pl(s) ? 'pluviômetros' : 'INMET'}): ${s.rain == null ? 'sem dado de chuva' : f1(s.rain) + ' mm'}${Number.isFinite(s.gust) ? `, rajada ${f0(s.gust)} km/h` : ''}, a ${f1(s.dRastro)} km do rastro, hora até ${fmtT(s.t)}${s.ok ? '' : ' (menos de 1 mm: não entra)'}`).join('; ') + '.');
    }
    // tipo pela forma do eco
    if (A.tipo && A.tipo.ok) {
      const T = A.tipo, b = T.bloco, cl = T.classe;
      const texto = cl === 'pancadas' ? `São pancadas de chuva espalhadas (núcleos pequenos), que podem crescer ou sumir ${N.raining ? 'de repente' : 'no caminho'}.`
        : cl === 'area' ? `É chuva contínua numa área grande${N.raining ? '' : ' (vem uma área inteira de chuva, não uma pancada só)'}.`
        : `No radar, ela é ${TIPOS[cl]}, com ~${f0(Math.round(b.comp / 10) * 10)} km de comprimento.`;
      add('tipo', 0, 'radar', texto, detalheTipo(T));
    }
    // raios e nuvem de tempestade
    if (A.raios && A.raios.ok) {
      const r = A.raios;
      add('raios', 0.1, 'medido', `${N.raining ? 'Esta chuva' : 'A chuva que vem'} tem raios (nuvem de tempestade): ${r.n === 1 ? '1 raio' : f0(r.n) + ' raios'} nos últimos 15 minutos${N.raining ? '' : ', ' + onde}.`,
        `${r.n} raio(s) do GLM a ≤${R.raiosKm} km dos ${O.n} pixels da origem entre ${fmtT(r.de)} e ${fmtT(r.ate)}.`);
    } else if (A.cb && A.cb.ok) {
      add('cb', 0.1, 'radar', `${N.raining ? 'É chuva' : 'Vem chuva'} de nuvem de tempestade (cumulonimbus): topo da nuvem muito frio (${f0(A.cb.topoMin)} °C) e chuva forte no radar${A.raios && !A.raios.velho ? ', mas sem raios nos últimos 15 minutos' : ''}.`,
        `Topo mín. ${f1(A.cb.topoMin)} °C a ≤${R.topoKm} km de pixels ≥${R.topoDbz} dBZ da origem (${A.cb.nFortes} pixels); satélite de ${A.cb.topoIdade} min atrás.`);
    }
    // direção e velocidade
    if (A.aplica && N.dir && N.dir.ok) add('dir', 0.2, 'radar', `A chuva vem do ${NOME_DIR[opp(N.dirTo)]}, andando a ~${kmh5(N.spd)} km/h.`, `Movimento para ${N.dirTo} a ${N.spd} km/h; os ${N.nMov} campos diferem em até ${N.dir.desvio}°.`);
    // força prevista
    if (N.raining) {
      const k0 = NC().forca(d0);
      if (pico && pico.t >= 10 && NC().forca(pico.dbz) > k0) add('piora', pico.t, 'previsao', `Deve piorar (chuva ${forcaNome(pico.dbz)}) por volta das ${fmtT(N.time + pico.t * 60000)}.`, `Pico da próxima 1 h: ${pico.dbz} dBZ (mediana de ${pico.n} cenários), ${pico.t} min depois do quadro.`);
      else if (cen) { const k30 = NC().forca(cen.serie[6].dbz); if (k30 > 0 && k30 < k0) add('enfraquece', 30, 'previsao', 'Deve ir enfraquecendo na próxima meia hora.', `Mediana dos cenários em 30 min: ${cen.serie[6].dbz} dBZ (agora ${d0}).`); }
    } else if (N.eta != null && pico) {
      // o gráfico mostra a mediana passo a passo (suaviza o pico); a frase junta as duas leituras para não se contradizerem
      const kMed = NC().forca(Math.max(...cen.serie.filter(s => s.t >= N.eta && s.t <= N.eta + 30).map(s => s.dbz))), kPico = NC().forca(pico.dbz);
      add('forca', N.eta, 'previsao', kMed > 0 && kMed < kPico ? `Deve vir chuva ${NC().FORCAS[kMed]}, com momentos de chuva ${forcaNome(pico.dbz)}.` : `Deve vir chuva ${forcaNome(pico.dbz)}.`,
        `Mais forte nos 30 min após a chegada: ${pico.dbz} dBZ (mediana de ${pico.n} cenários).`);
    }
    return out.sort((a, b) => a.t - b.t);
  }

  function detalheTipo(T) {
    const b = T.bloco;
    return (b ? `Maior bloco ≥35 dBZ que toca a origem: ${b.comp} × ${b.larg} km (${f1(b.comp / Math.max(1, b.larg))}:1), ${f0(b.areaKm2)} km², máx. ${b.dbzMax} dBZ` : 'Nenhum bloco ≥35 dBZ toca a origem')
      + `; a 50 km do centro da origem: ≥20 dBZ em ${pc(T.cov20)}, ≥40 dBZ em ${pc(T.cov40)} → ${T.classe ? TIPOS[T.classe] : 'nenhuma classe'}.`;
  }

  /* O que o robô grava no nowcast/*.csv: diz_raios (1 disse "tem raios", 0 não disse, vazio = não se aplica ou sem dado
     de raios), raios_origem (nº de raios na origem) e tipo (classe da forma do eco quando a frase aparece). */
  function registro(A) {
    const r = A.aplica && A.origem && A.raios && !A.raios.velho ? A.raios : null;
    return { diz_raios: r ? (r.ok ? 1 : 0) : '', raios_origem: r ? r.n : '', tipo: A.tipo && A.tipo.ok ? A.tipo.classe : '' };
  }

  G.Narrativa = { avalia, frases, fraseFim, registro, topoGrade, detalheTipo, emQuanto, km, REGRAS: R, TIPOS };
})(globalThis);
