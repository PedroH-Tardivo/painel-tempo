# Tempo Agora — painel meteorológico

Site estático (HTML + JS puro, sem build) publicado no GitHub Pages. Mostra o tempo agora e nas próximas horas para um ponto (padrão: Campo Mourão/PR), juntando radar, satélite, modelos, ensembles, sondagem e dados oficiais.

## Estrutura
- `index.html` — layout e CSS (tema escuro, fonte Barlow/Barlow Condensed). Carrega Leaflet 1.9.4 do cdnjs.
- `thermo.js` — termodinâmica de sondagem: parcelas SB/ML/MU, CAPE/CIN (com temperatura virtual), LCL/LFC/EL, LI, K, TT, água precipitável, isotermas, bulbo úmido, cisalhamento, Bunkers, SRH, SCP, EHI, SHIP. Exporta `Thermo` (browser) ou `module.exports` (Node).
- `nowcast.js` — leitura quantitativa do radar (RainViewer) e do satélite GOES-19 IR (NASA GIBS). Exporta `Nowcast.radar(rv, lat, lon)` e `Nowcast.satellite(lat, lon)`.
- `app.js` — carrega dados, combina previsões e desenha a interface.
- `manifest.webmanifest`, `sw.js`, `icon*.png`, `icon.svg` — PWA (instalável no celular). O service worker NÃO faz cache: os dados são sempre ao vivo.

## Rodar localmente
```
python3 -m http.server 8000
```
e abrir http://localhost:8000. Não abrir via `file://` (o service worker e algumas APIs falham).

## Fontes de dados (todas sem chave, com CORS liberado)
- Open-Meteo: `api.open-meteo.com/v1/forecast` (modelos determinísticos e níveis de pressão), `ensemble-api.open-meteo.com/v1/ensemble` (ECMWF IFS 51, AIFS 51, GEFS 31, ICON-EPS 40, MOGREPS-G 18, GEM 21 membros), `geocoding-api.open-meteo.com`.
- RainViewer: `api.rainviewer.com/public/weather-maps.json` + tiles. Plano grátis força a paleta "Universal Blue" (código 2); `nowcast.js` converte cor → dBZ com a tabela oficial (índice do array = dBZ). Zoom máximo útil: 7.
- NASA GIBS: camada `GOES-East_ABI_Band13_Clean_Infrared`, matriz `GoogleMapsCompatible_Level6`, URL `.../{tempo ISO}/GoogleMapsCompatible_Level6/{z}/{linha=y}/{coluna=x}.png` (atenção: y antes de x). Mapa de cores em `colormaps/v1.3/Clean_Longwave_Infrared_Window_Band.xml` (valores em °C). Atraso típico ~30 min.
- INMET: `apiprevmet3.inmet.gov.br/avisos/ativos` (filtrar por `geocodes` IBGE), `/previsao/{ibge}`, `/estacao/proxima/{ibge}` (última hora da estação mais próxima; horário em UTC). Lista de estações: `apitempo.inmet.gov.br/estacoes/T` (o código IBGE do município está em `CD_WSI`, 4º bloco, 7 primeiros dígitos).
- IBGE: `servicodados.ibge.gov.br/api/v1/localidades/...` para achar o código do município.
- Só imagem (sem leitura de pixel): mosaico Simepar `lb01.simepar.br/riak/pgw-radar/product{1..8}.jpeg` (precisa `referrerpolicy="no-referrer"`), NOAA STAR, embeds do Windy.

## Métodos (resumo)
- Nowcast: casamento de blocos entre o quadro atual e o de ~30 min atrás (blocos de 80 px em zoom 6, regularizado pelo vetor global), campo suavizado e interpolado; advecção semi-lagrangiana para trás em passos de 10 min. Probabilidade = fração de pixels ≥20 dBZ num raio de (2 + 0,12·t) px em volta do ponto de origem. Chuva: Z = 200·R^1,6 (dBZ limitado a 55).
- Células: componentes conexos ≥40 dBZ até ~250 km; tendência comparando com o quadro de ~20 min atrás deslocado pelo movimento; chegada quando o ponto de maior aproximação fica a ≤15 km.
- Satélite: "nuvem crescendo rápido" = topo ≤ −30 °C que esfriou ≥6 °C em 20 min em relação ao mínimo antigo num raio de 6 px.
- Combinação: peso do radar por hora = exp(−prazo/120 min); resto = ensembles com peso por família (0,5 a 1,5) conforme acerto recente contra o radar (raio de 15 km).
- Hemisfério Sul: o movimento de supercélula favorecido é o left-mover de Bunkers; SRH negativa é favorável. SCP e EHI usam −SRH.
- Validação: `thermo.js` foi conferido contra o MetPy 1.7 num perfil do GFS (CAPE SB 3008 vs 2949 J/kg; LCL, EL, LI, K, TT iguais).

## Convenções
- Interface e textos em português do Brasil. Números com `toLocaleString('pt-BR')`.
- Dados externos são texto: sempre escapar com `esc()` antes de montar HTML.
- Cada fonte registra estado com `setStatus()`; falha de uma fonte não pode derrubar as outras (usar `Promise.allSettled`/`catch`).
- Sem frameworks nem build; manter compatível com Safari iOS.
