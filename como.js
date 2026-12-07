/* como.js — seção "Como cada número é calculado".
   Cada item explica o método, mostra os números que entraram no cálculo AGORA e diz o quanto dá para confiar.
   Os números da tela têm links "como?" que abrem o item certo (href="#como-...").
   O app.js chama renderComo({ S, $, esc, … }) — ele guarda tudo num bloco fechado. */
'use strict';

const comoConf = (nivel, txt) => `<p class="conf conf-${nivel}"><b>Confiabilidade: ${{ boa: 'boa', media: 'média', baixa: 'baixa' }[nivel]}.</b> ${txt}</p>`;
const comoLink = (id, txt = 'como?') => `<a class="comolink" href="#como-${id}">${txt}</a>`;
const comoTab = (cab, linhas) => `<div class="scroll"><table><thead><tr>${cab.map(c => `<th>${c}</th>`).join('')}</tr></thead><tbody>${linhas.map(l => `<tr>${l.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
const x2 = v => '×' + v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const comoAgora = (rotulo, html) => `<div class="agora"><span class="mut xs">${rotulo}</span>${html}</div>`;

function renderComo(C) { // C: estado e funções do app.js (que vivem num bloco fechado)
  const { S, $, esc, f0, f1, pct, fmtT, fmtHH, DET, placarAqui } = C, nomePluv = C.nomePluv || (c => c);
  const el = $('comobox'); if (!el) return;
  const N = S.radar, B = S.blend, D = S.det, P = placarAqui(), aberto = new Set([...el.querySelectorAll('details[open]')].map(d => d.id));
  const nowcastPl = P && P.nowcast, kmpx = N ? N.g.kmpx : 2.2, raio4 = f1(2 * kmpx);
  const itens = [];

  /* 1. Chovendo agora / chuva em X min / para por volta das */
  itens.push(['agora', 'Chovendo agora, "chuva em X minutos" e "deve parar às…"', `
    <p><b>De onde vem:</b> o mosaico de radares do RainViewer (que junta os radares do Brasil, inclusive os do Paraná). Sai um quadro novo a cada 10 min, com ~10 min de atraso. O site usa os últimos 13 quadros (2 horas), lidos com ~${f1(kmpx)} km por pixel, numa área de ~${f0(768 * kmpx)} km de lado em volta de você.</p>
    <ol>
      <li><b>Cor → intensidade:</b> cada cor da imagem é convertida em refletividade (dBZ). 20 dBZ ≈ chuva fraca (~0,6 mm/h); 40 dBZ ≈ forte (~12 mm/h); 50+ dBZ ≈ muito forte, possível granizo.</li>
      <li><b>"Chovendo agora"</b> = o eco mais forte num raio de ~${f1(kmpx)} km em volta do ponto (1 pixel do radar) é de 20 dBZ ou mais. Chuva a 4–5 km aparece como "chuva mais próxima", não como "chovendo".</li>
      <li><b>Para onde a chuva anda:</b> o quadro atual é comparado com os de ~20, 30 e 40 min atrás, e o quadro anterior com o de 30 min antes dele, em blocos de ~${f0(80 * kmpx)} km. Em cada bloco procura-se o deslocamento que faz as duas imagens baterem melhor, com precisão de fração de pixel. Os blocos com pouca chuva herdam o movimento geral; depois tudo é suavizado e os ${N && N.nMov ? N.nMov : 4} campos viram uma média. Usar vários pares evita que a direção e a velocidade "pisquem" de um quadro para o outro.</li>
      <li><b>Chegada:</b> o radar atual é "empurrado" para frente em passos de 5 min, até 3 horas, em 36 cenários: cada campo de movimento, com a velocidade ×0,85, ×1 e ×1,15 e a direção girada −15°, 0° e +15°. Em cada cenário, a chegada é o primeiro passo em que há 20 dBZ ou mais a ~${f1(kmpx)} km do seu ponto. O horário mostrado é a mediana dos cenários (só se mais da metade traz chuva); a faixa vai do 10º ao 90º por cento deles.</li>
      <li><b>Fim:</b> nos mesmos 36 cenários, o primeiro passo em que o ponto fica abaixo de 20 dBZ duas vezes seguidas (10 min sem chuva). O horário é a mediana dos cenários e a faixa vai do 10º ao 90º por cento; só sai horário se pelo menos metade dos cenários para em 3 h (senão: "deve continuar por mais de 3 horas").</li>
    </ol>
    ${N ? comoAgora('Agora', `<ul class="sm">
      <li>Quadro de radar das ${fmtT(N.time)} (${N.age} min atrás), ${N.frames.length} quadros lidos.</li>
      <li>Eco sobre você: <b>${N.series[0].dbz < 0 ? 'nenhum' : N.series[0].dbz + ' dBZ'}</b> → ${N.raining ? 'conta como chovendo' : 'não conta como chuva'}.</li>
      <li>Movimento: ${N.mv ? `<b>para ${N.dirTo} a ~${N.spd} km/h</b>` : 'chuva de menos na região para medir o movimento (aí não há previsão de chegada)'}.</li>
      <li>${N.raining ? (N.fimEns ? `${Math.round(N.fimEns.pAcaba * 100)}% dos cenários param em 3 h` + (N.fimEns.pAcaba >= .5 && Number.isFinite(N.fimEns.med) ? `: fim por volta das <b>${fmtT(N.time + N.fimEns.med * 60000)}</b> (${fmtT(N.time + N.fimEns.p10 * 60000)} a ${Number.isFinite(N.fimEns.p90) ? fmtT(N.time + N.fimEns.p90 * 60000) : 'depois de 3 h'}).` : '.') : 'Sem movimento: sem fim previsto.') : N.eta != null ? `Chegada prevista: <b>${fmtT(N.time + N.eta * 60000)}</b>${N.etaEns && N.etaEns.p10 != null ? ` (cenários: ${fmtT(N.time + N.etaEns.p10 * 60000)} a ${fmtT(N.time + N.etaEns.p90 * 60000)}; ${Math.round(N.etaEns.pChega * 100)}% trazem chuva em 3 h)` : ''}.` : N.etaEns && N.etaEns.pChega > 0 ? `Só ${Math.round(N.etaEns.pChega * 100)}% dos cenários trazem chuva em 3 h: sem chegada prevista.` : 'Nenhuma chuva projetada sobre você nas próximas 3 h.'}${N.near && !N.raining ? ` Chuva mais próxima: ${N.near.km} km para o ${N.near.dir}.` : ''}</li></ul>`) : '<p class="err">Radar indisponível agora.</p>'}
    ${comoConf('media', `Boa para a próxima hora quando a chuva só se desloca (frentes, linhas de instabilidade). Fraca em pancadas de verão, que nascem e morrem no lugar: o método só move a chuva que já existe e não prevê nascimento. ${nowcastPl && nowcastPl.casos_chegada ? `No placar, o horário de chegada erra em média ${f0(nowcastPl.chegada_erro_mediano_min)} min (${nowcastPl.casos_chegada} casos)${nowcastPl.chegada_casos_faixa ? ` e a chuva caiu dentro da faixa ${f0(100 * nowcastPl.chegada_na_faixa)}% das vezes (meta ~80%)` : ''}.` : 'O placar ainda não tem casos para medir o erro do horário de chegada.'}`)}`]);

  /* 1b. Frases e gráfico do Resumo */
  const cen = N && N.cen, pico = cen && cen.pico;
  itens.push(['frases', 'Frases do Resumo ("vem do oeste a 30 km/h", "começou há 35 min", "deve piorar") e o gráfico da força da chuva', `
    <p>Cada frase é uma regra com limiar. <b>Se a regra não fecha ou falta dado, a frase não aparece.</b> Tudo sai do radar (os mesmos 36 cenários da chegada) — nada aqui vem dos modelos.</p>
    <ol>
      <li><b>Força da chuva:</b> pela intensidade do radar no ponto: fraca (20–29 dBZ, até ~2,5 mm/h), moderada (30–39 dBZ, ~2,5–10 mm/h), forte (40–49 dBZ, ~10–45 mm/h), muito forte (50 dBZ ou mais); "pode ter granizo" a partir de 55 dBZ.</li>
      <li><b>"Deve vir chuva…"</b> (chuva chegando): em cada cenário que traz chuva, o maior dBZ nos 30 min depois da chegada; vale a mediana desses cenários. Se o gráfico (mediana passo a passo, que suaviza o pico) ficar uma classe abaixo, a frase diz as duas: "chuva moderada, com momentos de chuva forte".</li>
      <li><b>"Deve piorar por volta das…"</b> (já chovendo): o mesmo, na próxima 1 h. Só aparece se o pico mediano for de uma classe acima da força de agora e daqui a 10 min ou mais. <b>"Deve ir enfraquecendo"</b>: a mediana dos cenários daqui a 30 min é uma classe mais fraca que agora (e ainda é chuva).</li>
      <li><b>"A chuva vem do…, andando a ~X km/h":</b> o movimento medido no radar no seu ponto, com a velocidade arredondada de 5 em 5 km/h. Só aparece se os ${N && N.nMov ? N.nMov : 4} campos de movimento (pares de quadros diferentes) concordam na direção (todos a até 30° da média) e a chuva anda a 5 km/h ou mais.</li>
      <li><b>"Começou há X min":</b> volta nos quadros de radar das últimas ~2 h enquanto houver chuva (≥20 dBZ a ~${f1(kmpx)} km), aceitando um quadro isolado sem chuva no meio. Se a chuva já estava no quadro mais antigo: "chove há mais de 2 horas". Os mm são a soma da chuva estimada pelo radar nesse tempo.</li>
      <li><b>Gráfico:</b> à esquerda, a força medida pelo radar a cada 10 min na última hora; à direita, de 5 em 5 min até 2 h, o valor do meio (mediana) dos 36 cenários. A mediana tira os "dentes" falsos de uma trajetória só, mas suaviza o pico: o pico de um cenário pode ser mais forte que a barra. Depois de 1 h as barras ficam mais claras: o radar só empurra a chuva que existe e não vê chuva nascendo nem morrendo.</li>
          <li><b>"Pode chegar chuva por volta das…, mas sem certeza":</b> quando não há horário de chegada (menos da metade dos 36 cenários traz a chuva), mas pelo menos 5% trazem (2 de 36). O horário é a mediana dos cenários que chegam. Conferido pelo robô: em 02–05/12, nesses casos choveu em até 2 h em ~5 de cada 10 vezes; quando nenhum cenário trazia chuva, em 2 de cada 100.${P && P.nowcast && P.nowcast.talvez && P.nowcast.talvez.talvez && P.nowcast.talvez.talvez.casos ? ` Agora no placar: ${P.nowcast.talvez.talvez.choveu_2h} de ${P.nowcast.talvez.talvez.casos} casos (${Math.round(P.nowcast.talvez.talvez.freq_2h * 100)}%), em ${P.nowcast.talvez.talvez.dias} dia(s).` : ''}</li>
    </ol>
    ${N && N.mv ? comoAgora('Agora', `<ul class="sm">
      <li>Força no ponto: <b>${N.series[0].dbz < 0 ? 'sem eco' : N.series[0].dbz + ' dBZ'}</b> → ${Nowcast.FORCAS[Nowcast.forca(N.series[0].dbz)]}.</li>
      <li>Direção: ${N.dir && N.dir.desvio != null ? `os campos diferem em até ${N.dir.desvio}° → ${N.dir.ok ? '<b>frase mostrada</b>' : 'frase escondida'}` : 'só um campo de movimento → frase escondida'}; velocidade ~${N.spd} km/h.</li>
      <li>${pico ? `${N.raining ? 'Pico da próxima 1 h' : 'Mais forte nos 30 min após a chegada'}: <b>${pico.dbz} dBZ</b> (${Nowcast.FORCAS[Nowcast.forca(pico.dbz)]}), por volta de ${pico.t} min depois do quadro, mediana de ${pico.n} cenários.` : 'Nenhum cenário traz chuva: sem frase de força.'}</li>
      ${N.desde ? `<li>Chovendo desde o quadro das ${fmtT(N.desde.desde)}${N.desde.mais ? ' (ou antes)' : ''}; ~${f1(N.desde.mm)} mm pelo radar.</li>` : ''}</ul>`) : comoAgora('Agora', '<p class="sm">Sem movimento medido no radar: nenhuma dessas frases aparece.</p>')}
    ${comoConf('media', `Direção, velocidade e "começou há" são medições do radar (boas). A força e o fim são previsão do radar: bons na 1ª hora quando a chuva só se desloca; fracos em pancadas que nascem e morrem no lugar. O robô confere no placar ${nowcastPl && (nowcastPl.fim_casos_faixa || nowcastPl.forca_casos) ? `— fim dentro da faixa: ${nowcastPl.fim_casos_faixa ? pct(nowcastPl.fim_na_faixa) + ` (${nowcastPl.fim_casos_faixa} casos)` : 'sem casos'}; força certa: ${nowcastPl.forca_casos ? pct(nowcastPl.forca_acerto) + ` (${nowcastPl.forca_casos} casos)` : 'sem casos'}.` : 'o fim (dentro da faixa?) e a força no momento mais forte; ainda sem casos.'}`)}`]);

  /* 1c. Raios, nuvem de tempestade, tipo de chuva e por onde passou (narrativa.js) */
  const A = S.narr, RG = Narrativa.REGRAS, O = A && A.aplica ? A.origem : null, ra = A && A.raios, TT = A && A.tipo;
  const fr = A ? Narrativa.frases(A, { fmtT }) : [], tem = id => fr.some(f => f.id === id);
  const sim = (ok, txt) => `${ok ? '<b>frase mostrada</b>' : 'frase escondida'}: ${txt}`;
  itens.push(['tipo', 'Raios, "nuvem de tempestade", tipo de chuva (linha, área, pancadas) e "por onde ela passou"', `
    <p>Estas frases só falam da chuva que está aqui ou que vem (a chegada prevista pelo radar). Todas partem da <b>origem</b>: o lugar onde está agora a chuva que vai passar aqui. Nos 36 cenários de movimento do radar, são os pontos de onde vem a chuva dos 30 min depois da chegada (ou da próxima 1 h, se já chove), só onde o radar marca 20 dBZ ou mais.</p>
    <ol>
      <li><b>"Esta chuva tem raios":</b> pelo menos 1 raio do sensor de raios do satélite GOES-19 (GLM) nos últimos ${RG.raiosMin} min a até ${RG.raiosKm} km de um ponto da origem. Se a lista de raios do robô tem mais de ${RG.raiosVelho} min, a frase não sai (nem para dizer que não tem). Raio só sai de nuvem de tempestade (cumulonimbus), por isso a frase diz as duas coisas.</li>
      <li><b>"Nuvem de tempestade (cumulonimbus)" sem raios:</b> topo da nuvem a ${RG.topoFrio} °C ou mais frio (o mais frio num raio de ${RG.topoKm} km, porque o satélite vê o topo deslocado em relação à chuva) em cima de um ponto da origem com ${RG.topoDbz} dBZ ou mais (chuva forte). Imagem do satélite do robô (GOES-19 direto da NOAA) com até ${RG.topoVelho} min.</li>
      <li><b>Tipo de chuva, pela forma no radar:</b> o maior bloco contínuo de 35 dBZ ou mais que encosta na origem (buracos de até ~2 pixels não o partem). O comprimento e a largura saem da "elipse" que melhor descreve o bloco (análise de componentes principais). Também se mede, num círculo de 50 km em volta do centro da origem, a fração com chuva (≥20 dBZ) e com chuva forte (≥40 dBZ).
        <ul><li><b>Linha de temporais:</b> bloco com 100 km ou mais, pelo menos 3 vezes mais comprido que largo, com 45 dBZ ou mais em algum ponto.</li>
        <li><b>Chuva contínua numa área grande:</b> chuva em 50% ou mais do círculo e chuva forte em menos de 5%.</li>
        <li><b>Faixa organizada de chuva:</b> comprida como a linha, mas sem 45 dBZ (e sem ser área grande).</li>
        <li><b>Pancadas espalhadas:</b> chuva em menos de 25% do círculo e o bloco de 35 dBZ tem menos de 1500 km².</li>
        <li>Nada disso: a frase não aparece (por exemplo, área grande com núcleos fortes no meio).</li></ul></li>
      <li><b>"Por onde essa chuva passou":</b> cada ponto da origem é levado para trás pelo movimento do radar, de 10 em 10 min, até 60 min (o rastro da última hora). Entram as estações do INMET e os pluviômetros das cidades do robô (CEMADEN e ANA, valor do meio da cidade) a até ${RG.estKm} km desse rastro, com ${RG.estMm} mm ou mais na última hora fechada e dado de até ${RG.estVelho} min (pluviômetros: ${RG.pluvVelho} min, porque chegam pelo robô com 1 a 2 h de atraso). A frase diz a chuva (e a rajada, nas do INMET) que eles mediram (no máximo dois).</li>
    </ol>
    ${O ? comoAgora('Agora', `<ul class="sm">
      <li>Origem: ${O.n} pontos de radar em ${O.nCen} cenários, centro a ${O.km} km para o ${O.dir}, máx. ${O.dbzMax} dBZ.</li>
      <li>Raios: ${!ra ? 'sem a lista do robô' : ra.velho ? `lista com ${ra.idade} min (velha)` : sim(ra.ok, `${ra.n} raio(s) na origem entre ${fmtT(ra.de)} e ${fmtT(ra.ate)}`)}.</li>
      <li>Topo da nuvem: ${A.cb && A.cb.topoMin != null ? `${f0(A.cb.topoMin)} °C sobre a chuva forte da origem` : A.cb && A.cb.topoIdade != null && A.cb.topoIdade <= RG.topoVelho ? `sem ponto de ${RG.topoDbz} dBZ na origem` : 'sem imagem recente do robô'}${A.cb ? ` → ${A.cb.porRaios ? 'cumulonimbus pelos raios' : sim(tem('cb'), A.cb.topoOk ? 'topo frio e chuva forte' : 'não fecha a regra')}` : ''}.</li>
      <li>Tipo: ${TT ? sim(TT.ok, esc(Narrativa.detalheTipo(TT))) : 'sem bloco medido'}</li>
      <li>Estações: ${!A.passou ? 'sem dado do INMET nem dos pluviômetros' : A.passou.lista.length ? sim(A.passou.ok, A.passou.lista.map(x => `${esc(x.nome)} ${x.rain == null ? '(sem dado de chuva)' : f1(x.rain) + ' mm'}`).join(', ')) : `nenhuma a até ${RG.estKm} km do rastro`}.</li></ul>`)
      : comoAgora('Agora', '<p class="sm">Não chove aqui e não há chegada prevista: estas frases não se aplicam.</p>')}
    ${comoConf('media', `Raios são medição (boa), mas o GLM perde ~10–30% dos raios e a lista chega com o atraso do robô. A forma do eco é uma <b>descrição</b> do radar, não uma previsão: conferida a olho contra o radar real em 02/12/2026 (MS, SP, MG e RJ), e os limiares podem mudar. A estação mostra o que já aconteceu em outro lugar; a chuva pode mudar até chegar aqui. ${nowcastPl && nowcastPl.raios_casos_aviso ? `No placar, quando o site disse "tem raios", houve raio a até 15 km em ${pct(nowcastPl.raios_aviso_certo)} das vezes (${nowcastPl.raios_casos_aviso} casos); trovoada sem aviso: ${nowcastPl.raios_trovoada_sem_aviso} de ${nowcastPl.raios_casos_sem_aviso}.` : 'O placar confere "tem raios" (houve raio a até 15 km na hora seguinte?); ainda sem casos.'}`)}`]);

  const NP = nowcastPl || {};
  itens.push(['chao', 'Como o placar confere a chegada da chuva (no radar e no chão)', `
    <p>Cada vez que o robô roda (a cada ~30 min), ele grava o que o site diria em Campo Mourão, nas estações do INMET até 150 km e em ~30 cidades com pluviômetro do CEMADEN até 200 km. Depois que as 3 horas seguintes passam, confere de dois jeitos:</p>
    <ol>
      <li><b>No radar:</b> o primeiro quadro com 20 dBZ ou mais a ~2 km do ponto (a mesma régua do "chovendo"). Mede o erro do horário, o viés (chegou antes ou depois), quantas vezes caiu dentro da faixa e os alarmes falsos.</li>
      <li><b>No chão:</b> os pluviômetros do CEMADEN a até 5 km do ponto (nas cidades, o ponto fica em cima de um pluviômetro). O começo da chuva é a primeira medição com chuva depois da previsão; só conta quando o pluviômetro estava seco na meia hora antes, mandou dado antes e depois da janela, e dá para saber quando começou. Os pluviômetros do CEMADEN mandam 1 dado por hora quando está seco, mas quando começa a chover mandam no bloco de 10 min em que a chuva caiu: nesses, o começo tem precisão de ~10 min. Os que só mandam de hora em hora não entram (a não ser que a medição anterior seja de até 20 min antes). E a chuva no pluviômetro só vale se o radar viu eco perto dele na mesma meia hora: há aparelhos que marcam 0,2 mm com o céu limpo (defeito), e eles não podem contar como chuva.</li>
      <li><b>Por prazo:</b> os erros são separados pela chegada prevista (0–30, 30–60, 60–120 e 120–180 min), para saber quanto vale um "chuva em 120 minutos".</li>
    </ol>
    ${comoAgora('Agora', `<ul class="sm"><li>Radar: ${NP.casos_chegada ? `${NP.casos_chegada} chegadas conferidas` : 'ainda sem casos'}.</li><li>Chão: ${NP.chao_casos ? `${NP.chao_casos} chegadas conferidas` : 'ainda sem casos'}${NP.chao_pontos ? `, ${NP.chao_pontos} pontos com pluviômetro perto` : ''}${NP.chao_aparelhos ? `; ${NP.chao_aparelhos} pluviômetros, ${NP.chao_aparelhos_finos || 0} já vistos mandando dado de 10 em 10 min na chuva` : ''}${NP.chao_descartados ? `; ${NP.chao_descartados} casos descartados porque não dava para saber quando a chuva começou` : ''}.</li></ul>`)}
    ${comoConf('media', 'O pluviômetro só marca a partir de 0,2 mm; com chuva fraca isso leva alguns minutos, então no chão a chuva tende a "chegar" um pouco depois do radar. E o pluviômetro é um ponto: uma chuva que passou a 2 km (o radar conta) pode não cair nele, então o "alarme falso" no chão sai maior que no radar. Por isso os dois são mostrados lado a lado.')}`]);

  const SB = NP.sombra || {}, NC = NP.nasce || {};
  itens.push(['sombra', 'Métodos em teste: como um método novo entra no site', `
    <p>Um método novo não vai direto para a tela. Primeiro ele roda em <b>modo sombra</b>: o robô calcula e grava a previsão nova junto com a do site, nas mesmas rodadas e nos mesmos pontos, e o placar confere as duas contra a mesma chuva medida (radar e pluviômetros). Como é a mesma rodada, a comparação é justa: os dois viram a mesma chuva.</p>
    <ul>
      <li><b>Chegada com velocidade estabilizada:</b> em vez de usar só os 4 campos de movimento de agora, junta também os de ~30 e ~60 min atrás (até 108 cenários). Ajuda quando o movimento muda de um quadro para outro.</li>
      <li><b>Velocidade ×1,1 e ×1,2:</b> testa se a chuva costuma andar mais rápido que o medido (no Paraná, em 02/12, chegou antes do previsto nos prazos longos).</li>
      <li><b>Células crescendo ou enfraquecendo:</b> quando uma célula de tempestade no caminho está ficando mais forte (ou mais fraca), os cenários aumentam (ou diminuem) a chuva dela enquanto ela anda, até ±3 dBZ a cada 10 min, com o efeito caindo pela metade a cada 30 min. Uma variante faz também a chuva fraca ir se desfazendo.</li>
      <li><b>Chuva nascendo:</b> quando o radar não mostra chuva vindo, uma chance de chover em 60 min pelo eco fraco perto do ponto, pelo eco crescendo e pela nuvem esfriando no satélite. Regra tirada de uma noite de chuva (05/12/2026).</li>
    </ul>
    <p><b>Quando passa a valer:</b> com casos em pelo menos 3 dias de chuva, o método precisa errar menos que o atual (ou avisar mais chuvas) sem dobrar o alarme falso. Só então ele é ligado no site, e este texto muda.</p>
    ${comoAgora('Agora', `<ul class="sm"><li>Chegadas em teste: ${SB.rodadas ? `${SB.rodadas} rodada(s) gravadas` : 'ainda sem rodadas conferidas'}.</li><li>Chuva nascendo: ${NC.radar && NC.radar.casos ? `${NC.radar.casos} casos sem aviso do radar, choveu em ${NC.radar.eventos}` : 'ainda sem casos'}.</li></ul>`)}
    ${comoConf('baixa', 'São testes: com poucos dias de chuva, um método pode parecer melhor por sorte. Por isso o placar exige vários dias diferentes antes de trocar.')}`]);

  /* 2. Chance de chuva */
  const H = B ? B.hours.slice(0, 12) : [];
  const nMem = S.ens ? S.ens.fam.reduce((a, f) => a + f.mem.length, 0) : 0;
  const JAN_MIN_COMO = { n: 100, dias: 3 }; // o mesmo limiar de "amostra pequena" do Placar (app.js, JAN_MIN)
  const JP = P && P.janelas ? ['1', '3', '6', '12'].filter(k => P.janelas[k] && P.janelas[k]['30d']).map(k => [k, P.janelas[k]['30d']]) : [];
  itens.push(['chance', 'Chance de chuva (próxima 1 h, 3 h, 6 h, 12 h e hora a hora)', `
    <p><b>O que significa:</b> a chance de cair pelo menos 0,2 mm (o mínimo que um pluviômetro registra) naquela hora ou naquele período.</p>
    <ol>
      <li><b>Pelo radar:</b> a chuva projetada (item anterior). Em vez de olhar só o ponto, o site olha um círculo em volta do lugar de onde a chuva viria, e o círculo cresce com o tempo (≈${f0(2 * kmpx)} km agora, ≈${f0((2 + 0.12 * 60) * kmpx)} km daqui a 1 h). A chance é a fração desse círculo com 20 dBZ ou mais. Isso representa a incerteza do movimento. Nas janelas de 1, 3, 6 e 12 h, a chance do radar nunca fica abaixo da fração dos 36 cenários de chegada que trazem chuva naquele período (assim "chuva em 1 hora" e a chance da próxima hora não se contradizem).</li>
      <li><b>Pelos modelos:</b> ${nMem || 212} simulações (ensembles) de 6 centros: ECMWF, AIFS (IA do ECMWF), GFS, ICON, UKMO e GEM. Cada centro roda o mesmo modelo várias vezes, com pequenas diferenças no início. A chance de cada centro é a fração das simulações com 0,2 mm ou mais naquela hora.</li>
      <li><b>Peso de cada centro:</b> ${B && B.fontePeso === 'placar' ? `aprendido pelo robô no placar (de ×0,5 a ×1,5 conforme o acerto, puxado para ×1 enquanto há poucos casos). Hoje ele tem ${P.casos.toLocaleString('pt-BR')} horas verificadas, ${P.casos_chuva} com chuva.` : 'por enquanto vem de quanto cada modelo acertou nas últimas 2 h, comparado com o radar (entre ×0,5 e ×1,5). Quando o placar tiver casos suficientes (≥30 horas com chuva, em ≥3 dias diferentes), passa a ser o peso aprendido pelo robô.'}</li>
      <li><b>Mistura:</b> chance = peso do radar × chance do radar + (1 − peso do radar) × chance dos modelos. O peso do radar é e<sup>−t/120</sup>, com t = minutos entre o quadro de radar e o meio da hora: perto de 100% na hora em andamento, ~60% na seguinte, ~35% na outra (os valores de agora estão na tabela). A projeção do radar vai só até 3 h; depois disso, só os modelos.</li>
      <li><b>Calibração:</b> ${P && P.calibracao && P.calibracao.aplicar ? 'ligada: as chances são corrigidas pela tabela do placar (se o site dizia 30% e choveu em 20% dessas horas, passa a dizer 20%).' : 'ainda desligada (precisa de ≥300 horas verificadas e ≥30 horas com chuva em ≥3 dias diferentes: um dia só de chuva ensinaria a correção errada).'}</li>
      <li><b>Períodos (3 h, 6 h, 12 h):</b> do radar vale a maior chance do período. Dos modelos vale a fração de simulações que chovem em pelo menos uma hora do período. Se já está chovendo, a chance da próxima hora fica em no mínimo 97%.</li>
      <li><b>Como o placar confere os números do topo (1, 3, 6 e 12 h):</b> a cada rodada o robô grava a chance que o site mostraria em cada ponto. Depois que o período passa, vê se caiu 0,2 mm ou mais em alguma das horas cheias seguintes (a hora em andamento quando a previsão saiu não entra, porque o radar já tinha visto parte dela; por isso a conferida fica 0 a 50 min atrasada em relação à mostrada). Só conta se houve medição em todas as horas do período. Mede a nota (Brier skill score: acima de 0, melhor que um palpite pela frequência média de chuva), a chance média dita × quantas vezes choveu, e a tabela de confiabilidade. Abaixo de ${JAN_MIN_COMO.n} casos ou ${JAN_MIN_COMO.dias} dias com chuva, o placar avisa que a amostra é pequena.</li>
    </ol>
    ${H.length ? comoAgora('Agora, hora a hora', comoTab(['Hora', 'Peso do radar', 'Chance pelo radar', 'Chance pelos modelos', 'Mistura', 'Mostrada'], H.map(h => [`${fmtHH(h.start)}–${fmtHH(h.end)}`, pct(h.w), h.pn == null ? '—' : pct(h.pn), pct(h.pe), pct(h.pb), `<b>${pct(h.p)}</b>`]))) : ''}
    ${B ? comoAgora('Agora, por centro de previsão', comoTab(['Centro', 'Simulações', 'Peso', '1–3 h', '4–6 h', '7–12 h', '13–24 h', 'Mediana 24 h'], B.famTab.map(f => [esc(f.name), f.n, x2(f.w), pct(f.p03), pct(f.p36), pct(f.p612), pct(f.p1224), f1(f.med24) + ' mm']))) : ''}
    ${S.verif && !(B && B.fontePeso === 'placar') ? comoAgora(`De onde veio o peso (últimos ${S.verif.mins} min, radar mediu ${f1(S.verif.obs)} mm)`, comoTab(['Modelo', 'Previu', 'Resultado', 'Peso'], S.verif.rows.map(r => [esc(r.label), f1(r.mod) + ' mm', esc(r.verdict), x2(r.w)]))) : ''}
    ${JP.length ? comoAgora('Conferência no placar (30 dias)', comoTab(['Janela', 'Nota', 'Chance média dita', 'Choveu', 'Casos', 'Dias com chuva'], JP.map(([k, x]) => [k + ' h', x.bss == null ? '—' : (x.bss > 0 ? '+' : '') + Math.round(x.bss * 100), pct(x.freq_prev), pct(x.freq_obs), x.n.toLocaleString('pt-BR'), x.dias_chuva ?? '—']))) : ''}
    ${comoConf(P && P.casos >= 2000 && P.casos_chuva >= 100 ? 'boa' : 'media', `Nas primeiras 1–2 h o radar costuma ser o melhor indicador; depois disso, os ensembles de vários centros são o que há de melhor. Mas ${P && P.casos ? `o placar só tem ${P.casos.toLocaleString('pt-BR')} horas verificadas` : 'o placar ainda não tem horas verificadas'}: até juntar algumas semanas com chuva, as porcentagens não foram conferidas contra a realidade.${JP.length ? ` Os números do topo (1, 3, 6 e 12 h) só começaram a ser conferidos em 05/12/2026: ${JP.some(([, x]) => x.n < JAN_MIN_COMO.n || (x.dias_chuva ?? 0) < JAN_MIN_COMO.dias) ? 'a amostra ainda é pequena demais para concluir.' : 'veja a tabela acima.'}` : ''}`)}`]);

  /* 3. Quantidade de chuva */
  itens.push(['mm', 'Quantidade de chuva (mm na hora, "última hora" e "≥20 mm em 12 h")', `
    <ul>
      <li><b>Última hora e últimas 2 h:</b> estimadas só pelo radar. Cada quadro vira mm/h pela fórmula de Marshall-Palmer (Z = 200·R<sup>1,6</sup>, limitada a 55 dBZ para o granizo não inflar a conta) num raio de ~${raio4} km, e os quadros são somados no tempo.</li>
      <li><b>mm por hora na previsão:</b> peso do radar × chuva do radar projetado + (1 − peso) × mediana das simulações (ponderada pelo peso de cada centro).</li>
      <li><b>"≥20 mm em 12 h":</b> fração das simulações (ponderada) que somam 20 mm ou mais nas próximas 12 h.</li>
      <li><b>"≥20 mm em 12 h" conferido:</b> desde 05/12 o robô guarda essa chance e confere com a soma das 12 horas seguintes nos pluviômetros.${P && P.chuva_forte && P.chuva_forte.casos ? ` Até agora: ${P.chuva_forte.casos} previsões conferidas, ${P.chuva_forte.eventos} com 20 mm ou mais (em ${P.chuva_forte.dias_evento} dia(s))${P.chuva_forte['30d'] && P.chuva_forte['30d'].bss != null && P.chuva_forte.dias_evento >= 3 ? `; nota ${Math.round(P.chuva_forte['30d'].bss * 100)}` : ''}.` : ' Ainda sem casos.'}</li>
      <li><b>Conferência com os pluviômetros:</b> o robô compara, hora a hora, a chuva do radar com os pluviômetros e estações no mesmo ponto, em três contas: a do site; a do ponto mais forte a ~4 km (a média dilui os núcleos dos temporais); e a do site multiplicada pelo quanto os pluviômetros mediram a mais ou a menos que o radar nas 6 horas anteriores (o tipo de chuva muda de um dia para outro: em 02/12, com temporais, o radar deu 37% do que caiu; em 05/12, com chuva fraca, deu um pouco a mais). A tabela "Milímetros" em Acertos e erros mostra o resultado.</li>
    </ul>
    ${N ? comoAgora('Agora', `<p class="sm">Radar: ${f1(N.acc1)} mm na última hora, ${f1(N.acc2)} mm nas últimas 2 h. ${B ? `Chance de ≥20 mm em 12 h: ${pct(B.heavy)}.` : ''}</p>`) : ''}
    ${comoConf('media', 'O radar acerta bem SE chove e ONDE chove, mas a quantidade pode errar 30–50% (a fórmula é genérica, o feixe passa alto longe do radar e o granizo engana). Em Campo Mourão o robô confere com 4 pluviômetros do CEMADEN (um deles é a estação do Simepar). Em 02/12/2026 o radar estimou ~9 mm onde a estação do Simepar mediu 11,2 mm. Modelos erram mais na quantidade do que na chance.')}`]);

  /* 4. Temperatura e vento */
  const tAgora = D ? DET.map(([m, l]) => [l, (D.h['temperature_2m_' + m] || [])[D.i0], Math.max(...(D.h['wind_gusts_10m_' + m] || []).slice(D.i0, D.i0 + 13).filter(v => v != null))]).filter(x => Number.isFinite(x[1])) : [];
  const TT2 = P && P.tempo ? P.tempo : null, tm = (v, id) => TT2 && TT2[v] && TT2[v][id] && TT2[v][id]['30d'] && TT2[v][id]['30d'].todas;
  const TP = TT2 ? Object.keys(TT2.t2m || {}).map(id => [id, tm('t2m', id), tm('rajada', id)]).filter(x => x[1]).sort((a, b) => a[1].mae - b[1].mae)
    .map(([id, t, r]) => [id === 'painel' ? '<b>Este painel</b> (mediana dos modelos, o que o site mostra)' : esc(TT2.t2m[id].nome), `${f1(t.mae)} °C (viés ${Math.round(t.vies * 10) === 0 ? '0' : (t.vies > 0 ? '+' : '') + f1(t.vies)})`, r ? `${f0(r.mae)} km/h (viés ${Math.round(r.vies) === 0 ? '0' : (r.vies > 0 ? '+' : '') + f0(r.vies)})` : '—', t.n]) : [];
  const TPn = TP.length ? Math.max(...TP.map(x => x[3])) : 0;
  /* Pluviômetros do CEMADEN e da ANA */
  const PV = S.pluv, uPV = PV && PV.horas[PV.horas.length - 1];
  itens.push(['pluv', 'Pluviômetros da cidade (CEMADEN e ANA)', `
    <p><b>De onde vem:</b> a rede de pluviômetros do CEMADEN (Centro Nacional de Monitoramento e Alertas de Desastres), que inclui a estação do Simepar em Campo Mourão, e as estações telemétricas da <b>ANA</b> (Agência Nacional de Águas) a até 17 km (10 km nas outras cidades), quase todas de pequenas usinas (PCH) que mandam a chuva de hora em hora. Em Campo Mourão são as da PCH Mourão I, da PCH Salto Natal, da CGH Maria Cavaleira e da CGH Ouro Branco. (A estação "Campo Mourão" do IAT, no centro, é lida à mão 2 vezes por dia e o dado só sai semanas depois: não dá para usar.) O CEMADEN só o robô consegue ler (precisa de login, e a senha não pode ficar no site). Ele soma a chuva de cada hora fechada e grava; o site lê o que o robô gravou. Por isso chega com <b>1 a 1,5 h de atraso</b> e só existe perto dos pontos do robô (Campo Mourão, as cidades das estações do INMET até 150 km e ~30 cidades com pluviômetro do CEMADEN até 200 km). Quando um aparelho manda atrasado, o robô <b>regrava a hora</b> com ele (até 12 h depois).</p>
    <ol>
      <li><b>Valor usado</b> = o do meio (mediana) entre os aparelhos da cidade; com 2, a média. Assim um aparelho que marca demais ou de menos não puxa o número sozinho.</li>
      <li><b>(x)</b> = aparelho fora da conta: nos últimos 14 dias marcou 0 em pelo menos 2 horas em que os outros marcaram 2 mm ou mais (parece entupido ou travado).</li>
      <li><b>Onde aparecem:</b> no topo, a 1ª linha do Resumo ("medido") traz a última hora fechada da cidade, se tiver até 3 h. No mapa (camada "Estações") cada pluviômetro é um <b>losango</b>: azul = choveu na última hora que ele mandou, cinza = seco, vazado = dado com mais de 3 h. Na cidade daqui aparece um por aparelho (Simepar e ANA, onde se sabe a posição); nas outras cidades do robô, um por cidade, com o valor usado. As cidades com chuva também entram no aviso "Com chuva na última hora", junto com as estações do INMET.</li>
      <li>O Campo Mourão <b>não tem estação do INMET</b>; vento, temperatura e pressão vêm das estações vizinhas (a mais próxima é Nova Tebas, a ~60 km).</li>
    </ol>
    ${uPV ? comoAgora('Agora', `<p class="sm">${esc(PV.ponto.nome)}: hora até ${fmtT(uPV.t)} com ${uPV.est.length} aparelho(s): ${uPV.est.map(e => `${esc(nomePluv(e.cod))} ${f1(e.mm)} mm${e.fora ? ' (x)' : ''}`).join(' · ')} → valor usado <b>${f1(uPV.mm)} mm</b>.</p>`) : comoAgora('Agora', '<p class="sm">Sem pluviômetros do robô para este local (ou o robô ainda não gravou as últimas horas).</p>')}
    ${comoConf('boa', 'É medição de chuva no chão, a melhor "verdade" que o painel tem: o placar usa estes pluviômetros antes do INMET e do radar. O limite é o atraso: serve para conferir o que choveu, não para avisar o que vem.')}`]);

  itens.push(['temp', 'Temperatura, máxima/mínima e rajadas de vento', `
    <ul>
      <li><b>Temperatura agora e em cada hora:</b> a mediana (o valor do meio) dos ${DET.length} modelos determinísticos. A mediana não se deixa levar por um modelo maluco.</li>
      <li><b>Quais modelos:</b> 10 globais de centros de fora (via Open-Meteo) e o <b>WRF 7 km do INPE</b>, modelo brasileiro só da América do Sul. O WRF roda 1 vez por dia (00 UTC) e chega por volta das 3h da manhã; o robô baixa só a chuva, a temperatura e a rajada dos pontos dele, então ele só aparece a até 10 km desses pontos.${S.wrf ? ` Agora: rodada das ${S.wrf.rodada.slice(11, 13)} UTC de ${S.wrf.rodada.slice(8, 10)}/${S.wrf.rodada.slice(5, 7)}.` : ''}</li>
      <li><b>Máxima e mínima das próximas 24 h:</b> a maior e a menor dessas medianas hora a hora.</li>
      <li><b>Rajadas:</b> para cada modelo, a maior rajada das próximas 12 h; o aviso usa a mediana entre os modelos (45 km/h = "vento forte", 60 km/h = "ventania").</li>
      <li><b>Como o placar confere (desde 05/12/2026):</b> de 3 em 3 horas o robô grava a temperatura e a rajada previstas por cada modelo (e a mediana, que é o que o site mostra) para as próximas 24 h, nos pontos que têm estação automática do INMET. Depois compara com a estação na mesma hora: temperatura no fim da hora; rajada = a maior da hora, dos dois lados. Mede o <b>erro médio</b> (quanto errou, para mais ou para menos) e a <b>tendência</b> (viés: se costuma prever mais quente/frio, mais/menos vento), por prazo (0–6, 6–12 e 12–24 h). A hora que estava em andamento quando a previsão saiu não entra.</li>
    </ul>
    ${tAgora.length ? comoAgora('Agora, modelo por modelo', comoTab(['Modelo', 'Temperatura agora', 'Maior rajada em 12 h'], tAgora.map(([l, t, g]) => [esc(l), f1(t) + ' °C', Number.isFinite(g) ? f0(g) + ' km/h' : '—']))) : ''}
    ${TP.length ? comoAgora('Conferência no placar (30 dias, todos os prazos)', comoTab(['Fonte', 'Erro da temperatura', 'Erro da rajada', 'Horas'], TP)) : ''}
    ${comoConf('boa', `Temperatura costuma errar 1–2 °C nas próximas 24 h. A rajada é a parte fraca: nenhum desses modelos "enxerga" uma tempestade isolada, então a rajada de um temporal real pode passar muito do previsto. ${TP.length ? `O placar já confere as duas${TPn < 48 ? `, mas com só ${TPn} horas medidas ainda não dá para dizer qual modelo é melhor` : ''}.` : 'O placar confere as duas desde 05/12/2026; ainda sem horas medidas.'}`)}`]);

  /* 5. Confiança */
  itens.push(['confianca', '"Confiança da previsão: alta / média / baixa"', `
    <p>É a média, nas próximas 12 horas, de quão longe as chances estão de 50%. Se todas as horas dizem 5% ou 95%, os modelos concordam (alta). Se ficam perto de 50%, eles discordam (baixa). Limites: ≥65% alta, ≥35% média.</p>
    ${comoConf('media', 'Mede se os modelos concordam entre si, não se acertaram. Às vezes todos concordam e erram juntos. A medida de acerto de verdade é o placar.')}`]);

  /* 6. Tempo severo */
  const V = S.sev;
  itens.push(['severo', 'Risco de tempo severo: granizo, vento forte, chuva intensa e supercélula/tornado', `
    <p><b>De onde vem:</b> o perfil vertical previsto pelo GFS (temperatura, umidade e vento em 21 níveis, do chão até ~16 km), hora a hora, vindo da Open-Meteo. O site calcula os índices sozinho (conferido contra o MetPy, biblioteca de referência) e pega o pior valor das próximas 12 h. Também usa o radar (para granizo) e as rajadas e simulações (para vento e chuva).</p>
    ${comoTab(['Risco', 'Fica "moderado" se…', 'Fica "alto" se…'], [
      ['Granizo', 'SHIP ≥ 0,5; ou CAPE ≥ 1500 J/kg com isoterma de 0 °C abaixo de 4300 m e cisalhamento ≥ 24 kt', 'SHIP ≥ 1; ou eco de 55 dBZ ou mais a menos de 50 km'],
      ['Vento forte', 'rajada prevista ≥ 50 km/h; ou cisalhamento ≥ 25 kt com CAPE ≥ 1000; ou gradiente 0–3 km ≥ 7,5 °C/km com CAPE ≥ 1000', 'rajada ≥ 70 km/h; ou cisalhamento ≥ 35 kt com CAPE ≥ 1000'],
      ['Chuva intensa', 'água precipitável ≥ 50 mm; ou ≥30% das simulações com 20 mm ou mais em 12 h', 'água precipitável ≥ 55 mm com a chuva andando a menos de 25 km/h'],
      ['Supercélula / tornado', 'SCP ≥ 1; ou SRH 0–3 km ≤ −200 m²/s² com CAPE ≥ 1500', 'SCP ≥ 4']])}
    <ul class="sm">
      <li><b>CAPE:</b> energia disponível para a nuvem subir (combustível da tempestade). <b>Cisalhamento 0–6 km:</b> diferença de vento entre o chão e 6 km; organiza e faz a tempestade durar.</li>
      <li><b>SRH 0–3 km:</b> o quanto o vento "gira" com a altura, em relação à tempestade. No Hemisfério Sul, quanto mais negativo, mais favorável à rotação.</li>
      <li><b>SCP</b> (Supercell Composite Parameter) = (CAPE/1000) × (−SRH/50) × (cisalhamento/20 m/s). Acima de 1, o ambiente favorece supercélulas (as tempestades que giram e podem dar tornado e granizo grande).</li>
      <li><b>SHIP:</b> índice de granizo grande (≥5 cm) do serviço americano SPC; acima de 1 é favorável.</li>
    </ul>
    ${V ? comoAgora('Agora', comoTab(['Risco', 'Nível', 'Por quê'], V.R.map(([n, l, w]) => [n, ['baixo', 'baixo', 'moderado', 'alto'][l], esc(w)]))) : '<p class="err">Perfil vertical indisponível agora.</p>'}
    ${comoConf('baixa', '<b>É um indicativo do ambiente, não uma previsão de que vai acontecer.</b> "Alto" quer dizer que, SE uma tempestade nascer, ela tem condições de ficar severa; muitas vezes nenhuma nasce. Vem de um modelo só (GFS), num ponto só, e esses índices foram criados nos EUA. Tornado é raro e nenhum modelo prevê tornado diretamente. Ainda não é conferido pelo placar.')}`]);

  /* 7. Células */
  itens.push(['celulas', 'Células de tempestade (≥40 dBZ)', `
    <p>No quadro de radar mais recente, o site procura manchas contínuas de 40 dBZ ou mais (chuva forte) até ~${f0(115 * kmpx)} km. Para cada uma: posição, intensidade máxima, área e o movimento do campo de vento do radar naquele lugar. A <b>tendência</b> compara com o quadro de ~20 min atrás, já deslocado pelo movimento: o eco máximo subiu 3 dBZ ou mais, ou a área cresceu 35% ou mais = "crescendo". A <b>chegada</b> é quando a trajetória em linha reta passa a menos de 15 km de você, em até 3 h.</p>
    ${N ? comoAgora('Agora', `<p class="sm">${N.cells.length} célula(s) encontrada(s); eco máximo a menos de 50 km: ${N.max50 < 15 ? 'nenhum' : N.max50 + ' dBZ'}.</p>`) : ''}
    ${comoConf('media', 'Boa para acompanhar células já formadas na próxima hora. Tempestades mudam de direção, se dividem e morrem; a trajetória em linha reta perde valor depois de ~1 h.')}`]);

  /* 8. Satélite */
  const s = S.sat, ps = S.prod && S.prod.sat;
  itens.push(['satelite', 'Satélite: topo das nuvens e "nuvem crescendo rápido"', `
    <p>O satélite GOES-19 mede a temperatura do topo das nuvens (canal infravermelho 13). Quanto mais frio o topo, mais alta e forte a nuvem: −30 °C = nuvem já alta; −65 °C ou menos = tempestade profunda. <b>"Crescendo rápido"</b> = topo de −30 °C ou mais frio que esfriou 6 °C ou mais em 20 min. É uma nuvem subindo depressa, muitas vezes 10–30 min antes de a chuva aparecer forte no radar.</p>
    <ul class="sm"><li><b>Pela NASA (GIBS):</b> o site lê as cores da imagem e converte em °C pela tabela oficial. Imagem a cada 10 min, ~30 min de atraso.</li>
    <li><b>Pelo robô:</b> baixa o dado original direto da NOAA, com menos atraso (~10–15 min) quando o agendamento do GitHub funciona.</li></ul>
    <p><b>Vem para cá?</b> Para cada nuvem crescendo, o site estima para onde ela anda: pelo movimento da chuva no radar naquele lugar (o mesmo campo que move a chuva da previsão das próximas horas) ou, sem chuva no radar da região, pelo vento médio entre 850 e 300 hPa (~1,5 a 9 km de altura) do modelo GFS, que é o vento que carrega a tempestade comum. São 9 trajetórias (velocidade ×0,85, ×1 e ×1,15; direção −15°, 0 e +15°). <b>Vem</b> = 5 ou mais delas passam com a borda da nuvem a até 15 km daqui e chegam em até 3 h; a hora é a mediana da chegada aqui (quando a borda fica sobre você ou, se passa de lado, quando fica mais perto), contada da imagem do satélite. <b>Talvez</b> = 1 a 4. <b>Passa a X km</b> = nenhuma passa, ela passa de lado; <b>longe</b> = só chegaria perto depois de 3 h; <b>se afastando</b> = já passou do ponto mais perto; <b>quase parada</b> = anda menos de 5 km/h (aí vale só a distância). O quadro, o aviso no celular e o mapa (círculo vazado com o caminho de 1 h tracejado; rosa = vem ou talvez) usam isso.</p>
    ${comoAgora('Agora', `<p class="sm">${s ? `NASA: imagem das ${fmtT(s.time)} (${s.age} min), topo sobre você ${Number.isFinite(s.here) ? f0(s.here) + ' °C' : 'sem nuvem fria'}, ${s.cooling.length} núcleo(s) crescendo.` : 'Imagem da NASA indisponível.'} ${ps ? `Robô: imagem das ${fmtT(ps.t)} (${Math.round((Date.now() - ps.t) / 60000)} min).` : 'Robô: sem imagem.'}</p>`)}
    ${comoConf('media', `Bom sinal de alerta antecipado. Mas nuvem alta e fina (cirro) também é fria e pode enganar, e o satélite vê o topo, não a chuva embaixo. O rumo vale melhor para a próxima hora: tempestade nova não anda só com o vento (células novas nascem de um lado, e o conjunto pode andar diferente da primeira nuvem), e uma nuvem que "passa a 25 km" ainda pode trazer vento e chuva. ${(() => { const R = S.placar && S.placar.nowcast && S.placar.nowcast.cresc_rumo, a = R && R.sem_aviso; return a && a.vem && a.vem.casos ? `No placar (sem aviso do radar, chuva em até 2 h): quando vinha para cá, choveu em ${pct(a.vem.freq_2h)} (${a.vem.casos} casos); quando passava de lado ou se afastava, em ${a.vai && a.vai.casos ? pct(a.vai.freq_2h) + ` (${a.vai.casos} casos)` : '— (sem casos)'}.` : 'O robô grava o rumo desde 06/12/2026 e o placar vai dizer quanto chove quando a nuvem vem e quando passa de lado.'; })()}`)}`]);

  /* 9. Raios */
  const R = S.raios;
  itens.push(['raios', 'Raios', `
    <p>Vêm do sensor de raios do satélite GOES-19 (GLM), que enxerga os clarões de cima. O robô junta os raios dos últimos 30 min e publica a lista. O site calcula a distância de cada um até você. A cor no mapa mostra a idade (branco: até 5 min; amarelo: até 15 min; laranja: até 30 min).</p>
    ${comoAgora('Agora', `<p class="sm">${R ? `Lista do robô gerada às ${fmtT(R.gerado)} (${Math.round((Date.now() - R.gerado) / 60000)} min atrás); ${R.n50} raio(s) a até 50 km em 30 min.` : 'Sem a lista de raios do robô agora.'}</p>`)}
    ${comoConf('media', 'O GLM detecta ~70–90% dos raios, com erro de posição de alguns km, e a lista sai com o atraso do robô (5 min no melhor caso; hoje mais, porque o agendamento do GitHub ainda não está disparando sozinho). Zero raios na lista não garante que não há raios.')}`]);

  el.innerHTML = itens.map(([id, tit, html]) => `<details class="como" id="como-${id}"${aberto.has('como-' + id) ? ' open' : ''}><summary>${tit}</summary><div class="comobody">${html}</div></details>`).join('')
    + `<p class="mut xs">Placar de acertos e os pesos aprendidos: <a href="#placar">seção Placar</a>. Estado de cada fonte agora: <a href="#fontes">Fontes</a>.</p>`;
  // Link aberto direto (ex.: página recarregada em …#como-chance): os itens só existem agora, então abre e rola uma vez.
  if (!renderComo.hashFeito) {
    renderComo.hashFeito = true;
    const d = /^#como-[\w-]+$/.test(location.hash) && document.getElementById(location.hash.slice(1));
    if (d && d.tagName === 'DETAILS') { d.open = true; d.scrollIntoView({ block: 'start' }); }
  }
}

// Links "como?": abrem o item certo e rolam até ele.
document.addEventListener('click', ev => {
  const a = ev.target.closest && ev.target.closest('a[href^="#como-"]'); if (!a) return;
  const d = document.getElementById(a.getAttribute('href').slice(1)); if (!d) return;
  ev.preventDefault(); d.open = true; d.scrollIntoView({ behavior: window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  try { history.replaceState(null, '', a.getAttribute('href')); } catch (e) {}
});
