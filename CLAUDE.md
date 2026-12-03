# Tempo Agora — painel meteorológico

Site estático (HTML + JS puro, sem build) publicado no GitHub Pages (https://pedroh-tardivo.github.io/painel-tempo/, repo público `PedroH-Tardivo/painel-tempo`). Mostra o tempo agora e nas próximas horas para um ponto (padrão: Campo Mourão/PR), juntando radar, satélite, modelos, ensembles, sondagem e dados oficiais. Um robô no GitHub Actions guarda o que cada fonte previu, verifica contra o que aconteceu e ajusta pesos e calibração sozinho.

## Estrutura
- `index.html` — layout e CSS (tema escuro, fonte Barlow/Barlow Condensed). Carrega Leaflet 1.9.4 do cdnjs. Ordem: **Resumo** (linguagem simples para leigos) → agora em detalhe → mapa → células → previsão → **Placar** → severo → sondagem → oficial → mais mapas → **como calculamos** → fontes.
- `thermo.js` — termodinâmica de sondagem: parcelas SB/ML/MU, CAPE/CIN (com temperatura virtual), LCL/LFC/EL, LI, K, TT, água precipitável, isotermas, bulbo úmido, cisalhamento, Bunkers, SRH, SCP, EHI, SHIP. Exporta `Thermo` (browser) ou `module.exports` (Node).
- `nowcast.js` — leitura quantitativa do radar (RainViewer) e do satélite GOES-19 IR (NASA GIBS). `Nowcast.radar(rv, lat, lon, {images})` (inclui `etaEns`, `fimEns`, `cen` = mediana dos 36 cenários + pico, `dir` = concordância da direção, `desde` = há quanto chove, `origem` = pixels onde está agora a chuva que vai passar aqui + rastro de 60 min, `forma` = classe pela forma do eco), `Nowcast.forca`/`FORCAS` (fraca/moderada/forte/muito forte por dBZ), `Nowcast.satellite(lat, lon)`, `irTiles/geoTiles` (camadas do mapa), `irPalette` (legenda).
- `combina.js` — **lista de modelos (DET, ENSF; DET[3]: nada = Open-Meteo, 1 = Open-Meteo à parte, 'inpe' = WRF do robô, juntado por `juntaInpe`), URLs do Open-Meteo, verificação de 2 h contra o radar e a combinação radar + ensembles**. É o mesmo código no site e no robô (Node), então a previsão registrada é a que o site mostra. Mudou a lista de modelos? Mude aqui.
- `narrativa.js` — **as frases do Resumo**, iguais no site e no robô (como o `combina.js`). `Narrativa.avalia({ N, raios, topo, estacoes })` aplica as regras (raios do GLM na origem, nuvem de tempestade, tipo pela forma do eco, estações do INMET no rastro); `Narrativa.frases(A, { fmtT })` devolve `[{ id, texto, grau, detalhe, t }]` em ordem de tempo; `fraseFim`; `registro(A)` = o que o robô grava (`diz_raios`, `raios_origem`, `tipo`); `topoGrade` lê o `temp.png` do robô. Limiares em `Narrativa.REGRAS`. Cada frase é uma regra com limiar: sem evidência, não aparece (método nos itens `#como-frases` e `#como-tipo`).
- `app.js` — carrega dados, chama `Combina` e `Narrativa`, desenha a interface (o gráfico da força da chuva é `renderGrafico`; o detalhe técnico das frases vai em "Agora em detalhe", `detalheNarrativa`).
- `como.js` — seção "Como cada número é calculado" (método, números usados agora e confiabilidade de cada item). O `app.js` guarda tudo num bloco fechado e chama `renderComo({ S, $, esc, … })`. **Mudou um cálculo? Atualize o texto aqui.** Os números da tela têm links `#como-<id>` que abrem o item.
- `tempo-agora.html` — versão arquivo único (os 6 JS embutidos). **Não editar à mão**: gerar com `python3 gerar-arquivo-unico.py` depois de mexer em index.html/JS.
- `manifest.webmanifest`, `sw.js`, `icon*.png`, `icon.svg` — PWA (instalável no celular). O service worker NÃO faz cache: os dados são sempre ao vivo.
- `robo/` — o robô (ver abaixo). `.github/workflows/` — os dois workflows.

## Rodar localmente
```
python3 -m http.server 8000
```
e abrir http://localhost:8000 (sessões em paralelo usam outras portas, ex. 8010 ou 8023, no `.claude/launch.json` local, que não é versionado). Não abrir via `file://`. Para testar o placar com um arquivo local: `?dados=caminho/relativo/` (a pasta deve ter `placar.json`).

Robô local (pasta de trabalho fora do repo, ex. no scratchpad):
```
pip install -r robo/requirements.txt && npm ci --prefix robo
python robo/pontos.py DIR && python robo/inpe.py DIR && node robo/previsao.mjs DIR && python robo/observacoes.py DIR && python robo/verifica.py DIR
python robo/satelite.py DIR_PRODUTOS
```

## Fontes de dados (sem chave, com CORS liberado)
- Open-Meteo: `api.open-meteo.com/v1/forecast` (10 determinísticos: ECMWF IFS, AIFS, GFS, ICON, UKMO, GEM, ARPEGE, JMA + extras CMA GRAPES e AIGFS — passo de 3/6 h, pedidos à parte e opcionais) e `ensemble-api.open-meteo.com/v1/ensemble` (ECMWF IFS 51, AIFS 51, GEFS 31, ICON-EPS 40, MOGREPS-G 18, GEM 21). Aceita listas de pontos (`latitude=a,b,c`) e devolve uma lista. O ensemble BOM ACCESS vem vazio para o Brasil. Às vezes fica lento: `getJ` tenta de novo uma vez; timeouts de 40 s.
- RainViewer: `api.rainviewer.com/public/weather-maps.json` + tiles. Plano grátis força a paleta "Universal Blue" (código 2); `nowcast.js` converte cor → dBZ (índice do array = dBZ). Zoom máximo útil: 7. **Limite: 500 tiles/min e rajada de 300 por IP** — o mapa só mantém o quadro visível e o próximo (tiles têm cache de 48 h).
- NASA GIBS: IR `GOES-East_ABI_Band13_Clean_Infrared` (`GoogleMapsCompatible_Level6`, PNG) e cor real `GOES-East_ABI_GeoColor` (`GoogleMapsCompatible_Level7`, `.jpg`), URL `.../{tempo ISO}/{matriz}/{z}/{linha=y}/{coluna=x}` (y antes de x). Tempos de 10 em 10 min, atraso ~30 min. Paleta IR em `colormaps/v1.3/Clean_Longwave_Infrared_Window_Band.xml` (°C).
- Mapa de fundo: Esri `server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_{Base,Reference}/MapServer/tile/{z}/{y}/{x}` (a CARTO passou a exigir chave em 2026).
- INPE/CPTEC (modelo brasileiro **WRF 7 km**, rodada 00 UTC, pronta até +60 h ~06 UTC): `dataserver.cptec.inpe.br/dataserver_modelos/wrf/ams_07km/brutos/AAAA/MM/DD/00/WRF_cpt_07KM_{rodada}_{alvo}.{inv,grib2}`, um GRIB2 (~200 MB) por hora com `.inv` (posição de cada campo): o robô baixa só `APCP` (acumulado desde 0 h), `TMP 2 m` e `GUST` por Range (~2 MB/hora) e decodifica com `eccodes` (complex packing). Eta 8 km e MONAN 10 km também estão lá (ver `IDEIAS.md`), ainda não usados.
- INMET: `apiprevmet3.inmet.gov.br/avisos/ativos` (filtrar por `geocodes` IBGE), `/previsao/{ibge}`, `/estacao/proxima/{ibge}` (só a ÚLTIMA hora da estação mais próxima; `HR_MEDICAO` em UTC marca o fim da hora; `CHUVA` em mm). Lista de estações: `apitempo.inmet.gov.br/estacoes/T` (IBGE em `CD_WSI`, 4º bloco, 7 primeiros dígitos). Campo Mourão não tem estação automática operando: as mais próximas são Nova Tebas (A822, 61 km), Goioerê (A825), Maringá (A835), Cidade Gaúcha (A869), Laranjeiras do Sul (B804).
- IBGE: `servicodados.ibge.gov.br/api/v1/localidades/...` para achar o código do município.
- Produtos do robô: `raw.githubusercontent.com/PedroH-Tardivo/painel-tempo/{dados|produtos}/...` (CORS liberado, cache de 5 min).
- Só imagem (sem leitura de pixel): mosaico Simepar `lb01.simepar.br/riak/pgw-radar/product{1..8}.jpeg` (precisa `referrerpolicy="no-referrer"`), NOAA STAR, embeds do Windy.

## O robô (GitHub Actions)
**O agendamento (cron) do GitHub nunca disparou neste repositório.** Quem dispara é o Mac do Pedro: `robo/mac/instalar.sh` (launchd, a cada 5 min, `gh workflow run`; registro em `~/Library/Logs/painel-tempo.log`). Depois vai para um computador dedicado. Plano de melhorias: `PLANO.md`.

Dois workflows, `permissions: contents: write`, `concurrency` para não sobrepor:
- `robo-horario.yml` (cron `17,47 * * * *`, tudo idempotente): `pontos.py` → `inpe.py` (WRF; 1×/dia, pula se já tem) → `previsao.mjs` → `observacoes.py` → `verifica.py`, e commita na branch **`dados`** (histórico, cresce devagar).
- `robo-produtos.yml` (cron `2-59/5`): `satelite.py` e **force-push** de um commit só na branch **`produtos`** (sem histórico).

Arquivos da branch `dados` (CSV por dia UTC, só acrescenta):
- `pontos.json` — Campo Mourão + estações INMET operantes até 150 km + **cidades com pluviômetro do CEMADEN até 200 km** (`tipo: 'cemaden'`, id `cem-<ibge>`, ponto em cima do pluviômetro mais perto do centro da cidade; lista do arquivo público `resources.cemaden.gov.br/dados/311_24.json`, sem senha; 33 cidades em 02/12). Atualiza 1×/dia (ou quando `versao` muda). As cidades existem para o placar: muito mais horas de chuva e chegadas conferidas no chão.
- `previsoes/AAAA/MM/DD.csv` — emissão × alvo (fim da hora, UTC) × prazo × ponto; colunas `<modelo>_mm`, `ens_<FAM>_p` (fração de membros ≥0,2 mm), `ens_<FAM>_mm` (mediana), `painel_p` (mostrada), `painel_pb` (antes da calibração), `painel_mm`, `painel_wradar`. Prazo 1–12 h toda hora; 13–24 h só às 00/06/12/18 UTC. As cidades do CEMADEN só de 3 em 3 h (00, 03, … UTC; poupa o Open-Meteo, que conta cada ponto como um pedido); o Open-Meteo só é chamado na 1ª rodada da hora (depois `jaEmitido`). O nowcast roda em todos os pontos a cada rodada (~18 s para 39 pontos). Se a lista de modelos mudar no dia, abre `DD_2.csv`.
- `radar/AAAA/MM/DD.csv` — cada quadro do RainViewer sobre cada ponto: dBZ (raio ~4 km), mm/h em ~4 km e em 15 km, `dbz_2km` (raio ~2 km, a régua de "chovendo"/chegada; desde 02/12, arquivos `_2`).
- `nowcast/AAAA/MM/DD.csv` — o que o nowcast disse: chovendo, chegada (min), fim (min, trajetória única), chance em 60 min, faixa da chegada (`eta_p10`, `eta_p90`) e `p_chega`; desde 02/12 (arquivos `_2`) também o fim dos cenários (`fim_med` — `inf` = "mais de 3 h" —, `fim_p10`, `fim_p90` vazio = depois de 3 h, `p_acaba`) e a força prevista (`forca_prev` 1–4, `forca_min`); a partir da Etapa 2 (arquivo novo no dia) as frases da `narrativa.js`: `diz_raios` (1 disse "tem raios", 0 chovia/vinha chuva e não disse, vazio = não se aplica ou raios.json com >20 min), `raios_origem` (nº de raios na origem) e `tipo` (`linha`, `faixa`, `area`, `pancadas`). O placar (`nowcast` no `placar.json`) mede erro, viés, % dentro da faixa e chuva sem aviso da chegada, `fim_*` / `forca_*` e `raios_*` (avisos certos, trovoada sem aviso) para as frases do Resumo.
- `raios/AAAA/MM/DD.csv` — raios do GLM por ponto em blocos de 5 min (`bin`, `n10`, `n15`, `n30` = raios a ≤10/15/30 km, `arquivos` = arquivos do GLM lidos no bloco, ~15 quando completo), copiados do `raios_pontos.csv` da `produtos` pelo `observacoes.py` (blocos com >40 min). O placar só usa blocos com `arquivos` ≥10.
- `obs/AAAA/MM/DD.csv` — chuva por hora: `inmet`, `cemaden`, e `stsc` (nº de trovoadas REDEMET a ≤30 km).
- `pluvio/AAAA/MM/DD.csv` — medições cruas do CEMADEN (`datahora` UTC, `ponto`, `estacao`, `mm`, `km`), inclusive zeros, só dos pluviômetros a ≤5 km do ponto: a hora em que a chuva começou no chão (placar `chao_*`).
- `inpe/wrf.json` — WRF 7 km do INPE nos pontos: `rodada`, `horas` (fim da hora, UTC), `pontos[id].{mm,t2m,rajada}`. O site usa no ponto do robô a até 10 km; rodada com mais de 36 h é ignorada.
- `placar.json` — lido pelo site (ver formato em `robo/verifica.py`): `pesos[FAM][banda]`, `calibracao`, `fontes` (métricas 7d/30d por prazo), `nowcast`, `erros` (texto pronto), `pontos`.
- `historico/diario.csv` — resumo diário por fonte e prazo.

Branch `produtos`: `satelite.json` (hora, caixa lat/lon, núcleos crescendo, topos ≤ −65 °C), `satelite/ir.png` (topos de nuvem, Web Mercator, chão transparente), `satelite/temp.png` (°C = valor/1,5 − 110; 0 = sem dado; site e robô leem inteiro para a frase "nuvem de tempestade"), `raios.json` (GLM, últimos 30 min: lat, lon, segundos UTC, energia fJ; máx. 8000, primeiro os a ≤300 km dos pontos do robô), `raios_pontos.csv` (raios por ponto em blocos de 5 min, 3 dias; o workflow traz o anterior antes de rodar).

Segredos do repositório (opcionais; sem eles o robô só pula a fonte): `CEMADEN_EMAIL`, `CEMADEN_SENHA` (**configurados em 02/12/2026**; conta do Pedro no PED, `ped.cemaden.gov.br`), `REDEMET_API_KEY` (DECEA). Nunca colocar chaves no front-end nem no código.

CEMADEN (PED), o que vale saber (documentação: `sws.cemaden.gov.br/PED/api/ui/swagger.json`):
- Token: POST `sgaa.cemaden.gov.br/SGAA/rest/controle-token/tokens` com `{email, password}` (o hCaptcha da tela de login não atrapalha a API).
- **Conta comum: 12 pedidos/min**; passou disso responde **401** (não 429). O robô faz 1 pedido por ponto, um a cada 5,5 s.
- Usar `/pcds/dados_rede?uf=PR&municipio={ibge}&sensor=10&inicio=…&fim=…` (até 1 dia): CSV com uma linha "OBS.: Rede com horario UTC!" antes do cabeçalho; cada medição com `datahora` (UTC), `valor` (mm), lat/lon. O robô soma a hora (fim − 1 h, fim].
- **Não usar** `/pcds-acum/acumulados-historicos`: o `acc1hr` não é a hora fechada (somava duas horas da estação do Simepar).
- Campo Mourão tem 4 pluviômetros no PED: `24075240` (estação do **Simepar**, −24,073; −52,404), `64670011`, `64671600`, `64671850`. Valor do ponto = mediana, sem as estações "travadas em zero" (`pluviometros_suspeitos`: ≥2 horas com 0 quando a mediana das outras é ≥2 mm, olhando 14 dias; ficam no detalhe com `(x)`). Em 02/12 o `64671850` foi descartado assim; o `64671600` marcou 20 mm sozinho (a mediana segura).
- O site do Simepar bloqueia robôs (403/Cloudflare); a estação dele chega pelo CEMADEN.
- O site mostra os pluviômetros lendo o `obs/*.csv` do robô (`loadPluv` em `app.js`): linha no Resumo (última hora fechada, se tiver ≤3 h) e tabela por aparelho em "Avisos e estações"; só a até 15 km de um ponto do robô.

## Métodos (resumo)
- Nowcast: casamento de blocos (blocos de 80 px em zoom 6, regularizado pelo vetor global, refinamento subpixel, busca grossa→fina, penalidade por velocidade) em 4 pares — agora × 20/30/40 min atrás e quadro anterior × 30 min antes dele — e média dos campos (peso = intervalo); advecção semi-lagrangiana para trás em passos de 10 min. Chegada = mediana de 36 cenários (4 campos × velocidade ×0,85/1/1,15 × direção ±15°), faixa 10–90%, só se ≥50% dos cenários trazem chuva em 3 h (`N.etaEns`). Fim = nos mesmos cenários, 1º passo com <20 dBZ duas vezes seguidas; mediana e faixa sobre todos os cenários (os que não param contam como "depois de 3 h"), horário só se ≥50% param (`N.fimEns`). Força: 20/30/40/50 dBZ = fraca/moderada/forte/muito forte; pico = mediana entre cenários do maior dBZ (chegando: 30 min após a chegada; chovendo: próxima 1 h). Direção só é dita se os campos concordam (±30°) e a chuva anda ≥5 km/h. "Chovendo" e chegada: ≥20 dBZ num raio de 1 px (~2 km). Nas janelas de 1/3/6/12 h, a chance do radar ≥ fração de cenários que chegam no período (`etaEns.ate`). Probabilidade = fração de pixels ≥20 dBZ num raio de (2 + 0,12·t) px em volta do ponto de origem. Chuva: Z = 200·R^1,6 (dBZ limitado a 55).
- Células: componentes conexos ≥40 dBZ até ~250 km; tendência comparando com o quadro de ~20 min atrás deslocado pelo movimento; chegada quando o ponto de maior aproximação fica a ≤15 km.
- Frases do Resumo (Etapa 2, `narrativa.js`): **origem** = nos 36 cenários, os pixels ≥20 dBZ a 1 px da posição de cada passo em [chegada, chegada+30 min] (já chovendo: [0, 60 min]). "Tem raios" = ≥1 raio do GLM nos últimos 15 min a ≤12 km da origem (raios.json com ≤20 min). "Nuvem de tempestade" sem raios = topo ≤ −50 °C (mínimo a 15 km, paralaxe) sobre pixel ≥45 dBZ da origem (temp.png ≤60 min). Tipo = maior bloco ≥35 dBZ que toca a origem (pixels ligados a até 3 px), PCA (√(12λ)) e cobertura a 50 km do centro da origem: linha (≥100 km, ≥3:1, ≥45 dBZ) → área (≥20 dBZ ≥50%, ≥40 dBZ <5%) → faixa (alongado sem 45) → pancadas (cobertura <25%, bloco <1500 km²); conferido a olho no radar de 02/12 (MS, SP, MG, RJ). "Por onde passou" = estação do INMET a ≤10 km do rastro (origem levada 10…60 min para trás), ≥1 mm na última hora, dado ≤90 min. Placar: "tem raios" certo se houve n15 > 0 no ponto de agora a +60 min (chovendo) ou até chegada+60 (chegando), com ≥80% dos blocos válidos.
- Satélite: "nuvem crescendo rápido" = topo ≤ −30 °C que esfriou ≥6 °C em 20 min em relação ao mínimo antigo num raio de ~13 km (site: GIBS; robô: GOES-19 direto do bucket `noaa-goes19`, ABI L2 CMIPF banda 13, reprojeção pela fórmula do PUG do GOES-R).
- Combinação (`combina.js`): peso do radar por hora = exp(−prazo/120 min); resto = ensembles com peso por família. Peso: do `placar.json` por prazo (0–6, 6–12, 12–24 h) quando o robô tem confiança; senão, 0,5 + acerto das últimas 2 h contra o radar. Calibração das probabilidades horárias só quando o placar libera (`calibracao.aplicar`).
- Verificação (`robo/verifica.py`): verdade = CEMADEN > INMET > radar (15 km). Evento "≥0,2 mm na hora". **A hora em andamento quando a previsão saiu não entra** (o radar já tinha visto parte dela). Brier, BSS contra a climatologia da amostra, POD/FAR/CSI (sim = p ≥ 50%), acerto, erro em mm, viés. Pesos: 1 + BSS limitado a ×0,5…×1,5, casos com meia-vida de 7 dias, encolhidos para ×1 por n/(n+150) (só publica com confiança ≥25% e ≥30 horas de chuva, ponto × hora, em ≥3 dias diferentes). Calibração: faixas de 10%, suavizadas para a diagonal (K = 30), isotônica; aplica com ≥300 casos e ≥30 horas com chuva.
- Hemisfério Sul: o movimento de supercélula favorecido é o left-mover de Bunkers; SRH negativa é favorável. SCP e EHI usam −SRH.
- Chegada no chão (`verifica.py`, `chegada_chao`): começo = 1ª medição > 0 dos pluviômetros a ≤5 km depois da previsão; só conta com o pluviômetro seco nos 30 min antes, dado até 90 min antes e depois das 3 h, e começo conhecido: aparelho "fino" (já mandou dado fora da hora cheia) ou medição anterior ≤20 min antes. **Como o CEMADEN manda (visto em 03/12):** seco, 1 medição por hora sempre no mesmo minuto; quando a báscula vira, manda no bloco de 10 min em que virou (precisão ~10 min). Estações de outras redes só de hora em hora. Viés positivo esperado (báscula de 0,2 mm). Radar e chão também separados por prazo da chegada prevista (0–30, 30–60, 60–120, 120–180 min: `chegada_por_prazo`, `chao_por_prazo`). Calibração e pesos: ≥30 horas com chuva (ponto × hora) em ≥3 dias diferentes.
- Validação: `thermo.js` foi conferido contra o MetPy 1.7 num perfil do GFS (CAPE SB 3008 vs 2949 J/kg; LCL, EL, LI, K, TT iguais).

## Pendências
- Plano de implementação em fases: `PLANO.md`.
- Ideias e análises das conversas com o Pedro (o que vale e o que não vale, com fontes): `IDEIAS.md`. Ler antes de propor melhorias.
- Radares do DECEA (REDEMET `produtos/radar/{maxcappi|03km|...}`): esperando a `REDEMET_API_KEY`. O Paraná é coberto principalmente pelos radares do Simepar (não DECEA).
- Verificar temperatura e vento (hoje o placar só verifica chuva).

## Convenções
- Interface e textos em português do Brasil. Números com `toLocaleString('pt-BR')`. O topo (Resumo) é para quem não sabe meteorologia: frases diretas, sem jargão; o detalhe técnico fica abaixo.
- Dados externos são texto: sempre escapar com `esc()` antes de montar HTML.
- Cada fonte registra estado com `setStatus()`; falha de uma fonte não pode derrubar as outras (usar `Promise.allSettled`/`catch`).
- Sem frameworks nem build no site; manter compatível com Safari iOS. Depois de mexer no site, rodar `python3 gerar-arquivo-unico.py`.
- No shell do Pedro há um `GITHUB_TOKEN` antigo no `~/.zshrc`: rodar `unset GITHUB_TOKEN GH_TOKEN` antes de usar `gh`.
