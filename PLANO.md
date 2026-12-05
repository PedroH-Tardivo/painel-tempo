# PLANO — deixar o painel cada vez mais preciso

Plano de implementação combinado com o Pedro em 02/12/2026. Marcar `[x]` e apontar o commit quando fizer.
Análises e justificativas de cada item: `IDEIAS.md`. Regra de ouro: **nada muda a previsão sem medir antes e depois** (placar).

## Rodada de 04/12 — plano detalhado (pedido do Pedro: "plano elaborado do que é necessário, num chat que coordena agentes")

### Onde estamos (placar de 04/12 22h33, 30 dias, 9.794 casos hora × ponto, 200 com chuva, 3 dias de chuva)
| Campo | Número | Leitura |
|---|---|---|
| Chance hora a hora do **painel** | BSS −0,25 (0–6 h: +0,07; 6–12 h: −0,64; 12–24 h: −2,3) | **Pior que o Ensemble UKMO sozinho** (+0,09; 0–6 h +0,18). Viés de chuva forte: quando o painel dizia 10–20%, choveu em 1%; 40–50% → 4%; 50–60% → 8%. A calibração acabou de ligar (3 dias de chuva) e corrige boa parte; precisa ser conferida. |
| Determinísticos | todos negativos; WRF do INPE −10 | Normal para 0/1 no Brier, mas o WRF está muito pior que os outros (conferir unidade/hora antes de concluir). Eles não entram na chance; entram nos mm e textos. |
| Chegada da chuva (radar) | 31 casos; erro típico 15 min; **viés −14 min (chega antes)**; a 120–180 min: −39 min (9 casos); faixa 80% (10 casos) | Erro sistemático: a chuva longe chega antes do previsto (cresce à frente / velocidade subestimada). |
| Chuva sem aviso | 12 no radar, **34 no chão** | O ponto mais fraco: chuva que nasce perto ou que o radar não via. |
| Chegada no chão (pluviômetros) | **0 casos, 68 descartados** | A regra antiga descartava quase tudo; a correção (6bff4b4) está só no branch `claude/resumo-etapa2-d9456e`. |
| Fim da chuva | 84% na faixa (19), erro 15 min | Bom; acompanhar. |
| Força (classe) | 74% exata, 100% até 1 classe (31) | Bom. |
| Tem raios | 0 avisos conferidos | Sem dado ainda. |
| Janelas 1/3/6/12 h, temperatura, rajada | não conferidas | Os números grandes do topo não têm placar. |

### Princípio de toda a rodada: **modo sombra**
Toda mudança que mexe na previsão entra primeiro **só no robô**: ele grava a versão atual e a nova lado a lado, o `verifica.py` confere as duas, e o site só troca quando o placar mostra ganho com amostra mínima (definida em cada item). Assim nenhuma melhoria é palpite e dá para desligar sozinho o que piorar. Cada item abaixo diz a **régua de aceite**.

### Frentes de trabalho (arquivos separados para rodar em paralelo)
**Onda 1 — em paralelo**

- [x] **A. Verificação completa** (`robo/verifica.py`, `robo/previsao.mjs`; nada no site)
  - A1. Trazer a correção 6bff4b4 (chegada no chão) para a main e confirmar num run real que `chao_casos` > 0 e `chao_descartados` cai. Aceite: com chuva, ≥70% das chegadas no chão conferidas. ✅ 2284621 + filtro de pluviômetro sem eco 23a5e78 (descartados 68 → 18, "sem aviso" 72 → 5). Ainda 0 casos: desde que o `pluvio/` existe não chegou chuva andando com horário; o aceite espera a próxima.
  - A2. Conferir as **janelas de 1/3/6/12 h** do topo (chance de chover no período): robô grava `painel_j1/j3/j6/j12`; placar com Brier/BSS e tabela de confiabilidade por janela. ✅ b8f40bb/6816635 (`janelas` no placar; números reais no 1º run depois do push).
  - A3. Conferir **temperatura e rajada** contra o INMET (estações próximas): erro médio e viés por fonte e prazo (modelos, WRF). ✅ 240348d/6816635/b8f40bb (`obs_tempo/`, `previsoes_tempo/`, `tempo` no placar).
  - A4. Conferir o efeito da calibração recém-ligada: BSS do painel antes (`painel_pb`) × depois (`painel_p`) por prazo, publicado no placar. Se piorar em algum prazo, desligar a calibração nesse prazo. ✅ b8f40bb/7f6ac7e (`calibracao.efeito`, `efeito_retro`, `bandas_off`; com o filtro sem eco a calibração voltou a desligar: 25 h de chuva em 2 dias).
  - A5. Investigar o WRF (BSS −10): hora do acumulado (fim × começo da hora), unidades, desacumulação de `APCP`. Corrigir se for erro; se for o modelo, o peso fica em ~0. ✅ É o modelo (leitura conferida no servidor; uma rodada furada explica ~metade). `inpe.py` exige resposta 206 (c3f6fe6). Análise no `IDEIAS.md`.
- [x] **B0. Diagnóstico do viés da chegada** ✅ bcf3673 (`IDEIAS.md`: o −39 min é um evento, 8 de 9 casos do método antigo; ~2/3 velocidade oscilando, ~1/3 eco novo; recomenda corrigir a velocidade, não o tempo) (só leitura: `dados` + scripts no scratchpad; nada no repositório)
  - Para cada chegada conferida: prazo, forma do eco (`forma`), tipo, velocidade prevista × velocidade real (posição do eco nos quadros seguintes), se a chuva **nasceu** à frente (eco novo entre o ponto e a chuva) ou **acelerou**. Resultado no `IDEIAS.md`: quanto do −39 min é velocidade e quanto é crescimento. Isso decide B1 × C.
- [x] **C1. Sinais de "chuva nascendo" gravados** ✅ 5df448c (31 colunas no `nowcast/*.csv`, inclusive `dir_graus` e `dist_km`; `satelite.json` com `crescendo_pontos`) (`nowcast.js` só funções novas de leitura, `robo/previsao.mjs` colunas novas; o site não usa ainda)
  - Por emissão e ponto, gravar no `nowcast/*.csv`: tendência das células a ≤60 km vindo para o ponto (crescendo/enfraquecendo, ΔdBZ, Δárea), topos esfriando do `satelite.json` a ≤30/50 km, raios a ≤30/50 km nos últimos 15 min e o salto de raios, eco fraco (10–20 dBZ) a ≤20 km.
  - Sem mudar nenhum número do site. Aceite: colunas preenchidas em todos os pontos, sem quebrar arquivos `_N`.

**Onda 2 — depois de A1, B0 e C1 (mexe em `nowcast.js` e `verifica.py`)**

- [~] **B1. Chegada que aprende** (passo 3 do `IDEIAS.md`): o `verifica.py` calcula por faixa de prazo (0–30, 30–60, 60–120, 120–180 min) o **fator de tempo** (mediana de real/previsto) e a **largura da faixa** que dá ~80%, encolhidos para ×1 por n/(n+20), e publica `chegada_ajuste` no `placar.json`. O robô grava a chegada corrigida em sombra (`eta_corr`, `eta_corr_p10/p90`).
  - Aceite para ligar no site: ≥15 chegadas por faixa em ≥3 dias; erro mediano da corrigida menor e viés |≤5| min; faixa 70–90%. Usar chegada no chão quando houver ≥15 casos; até lá, o radar.
  - **Revisto depois do B0 (04/12):** o erro é sobretudo velocidade oscilando entre rodadas, e o fator de tempo por prazo aprenderia um efeito de seleção (×0,83 em 120–180 e ×1,16 em 60–120 no mesmo evento). Ordem: (a) velocidade estabilizada com as rodadas dos últimos ~60 min (no teste, erro médio 19 → 15 min); (b) cenários com fator ×1,1 e ×1,2 gravados em sombra (`eta_k11`, `eta_k12`); (c) o fator de tempo por prazo só como calibração final, com ≥3 dias de chuva andando. O `verifica.py` marca "eco novo" (velocidade implícita > 2× o vetor) e conta "chuva sem aviso" por evento, não por rodada.
  - [x] (a) velocidade estabilizada em sombra ✅ 431606d (`eta_estab`, `eta_estab_p10/p90`, `estab_p_chega`, `estab_vel_kmh`, `estab_dir_graus`, `estab_campos`): pares de quadros terminando agora, ~30 e ~60 min atrás na mesma rodada (os campos das rodadas anteriores, sem estado). Teste do B0 reproduzido: 18,9 → 15,0 min na frente de 02/12, mas pior na chuva lenta de 05/12 (43,5 → 49,2); ver `IDEIAS.md` (05/12).
  - [x] (b) `eta_k11`, `eta_k12` em sombra ✅ 431606d.
  - [x] Conferência em sombra ✅ 483b153: `nowcast.sombra.{radar,chao}.{atual,estab,k11,k12}` (por prazo, pareado, com e sem eco novo); eco novo (`chegada_eco_novo`, `chao_eco_novo`) e chuva sem aviso por começo de chuva (`chuva_sem_aviso_eventos`, `_nenhum`, `comecos_conferidos`, e os `chao_*`).
  - [x] Passo 3 conferido (05/12): `nowcast.chegada_ajuste` (fator de tempo e de faixa por prazo, com régua fora da amostra). Em 02–05/12, fora da amostra **não ajudou** (60–120 min: na faixa 49% → 42%; 120–180: 17% → 17%), porque 02/12 (temporais) chegou antes e 05/12 (chuva fraca) depois. Não ligar; reavaliar com ≥10 dias, talvez separado por tipo/velocidade.
  - [ ] Ligar no site (frente E) só com o aceite acima, em chuva **andando** (separar por velocidade ≥20 km/h ou `tipo`: na chuva lenta a estabilizada piorou). (c) fator de tempo por prazo: depois, com ≥3 dias de chuva andando.
- [~] **C2. Chance de "chuva sem aviso"** (Fase 2): ✅ 05/12 gravada em sombra (`p_nasce`, `p_nasce_lg`) e conferida (`nowcast.nasce`), regra tirada da noite de 05/12 (análise no `IDEIAS.md`). Falta o aceite (dias) e ligar no site. com os sinais de C1, uma regra simples e depois uma regressão logística (sinais → choveu em 60 min no ponto, por pluviômetros e radar), gravada em sombra como `p_nasce`. Entra no site como "pode formar chuva perto nas próximas horas" e soma à chance da 1ª hora **só** se o placar mostrar BSS > 0 e redução de "chuva sem aviso" sem dobrar o alarme falso, com ≥20 casos de chuva sem aviso em ≥3 dias.
- [~] **C3. Tendência das células nos cenários**: célula crescendo/enfraquecendo muda a fração de cenários que chegam (crescimento ⇒ mais cenários chegam, mais cedo). Em sombra; aceite como B1. ✅ 05/12 gravada em sombra (`eta_cel*`, `cel_p_chega`, `cel_toca`, `cel_taxa`, `cel_tend_n`; e a variante de comparação `eta_dec*`, eco <35 dBZ perdendo 1 dBZ/10 min) e conferida (`nowcast.sombra.c3`, pareada com a atual, e só nas rodadas com célula crescendo/enfraquecendo no caminho). Custo +0,5%.
  - Aceite para ligar no site (como B1): em ≥3 dias de chuva **andando** (≥20 km/h) com células no caminho (`celula_crescendo`/`celula_enfraquecendo` com ≥15 chegadas), erro mediano e chuva sem aviso (por evento) da `cel` menores que os da atual, sem dobrar o falso alarme; radar e, com ≥15 casos, chão. A `dec` só entra se fizer o mesmo no total.
  - Falta: dias de convecção (em 05/12, chuva fraca estratiforme, nenhum cenário passou por célula com tendência). Se a `cel` quase não mudar nesses dias, testar halo maior (`CEL_HALO`, hoje 2 px).
- [~] **D. Combinação da chance hora a hora** (`combina.js`, `verifica.py`): com A4 e os pesos já ligados (UKMO maior), testar em sombra: (D1) peso do radar aprendido por prazo no lugar de e^(−t/120); (D2) só os 2–3 melhores ensembles por prazo; (D3) regressão logística por prazo (Fase 4 adiantada se a amostra deixar). Aceite: BSS do painel ≥ melhor fonte isolada em 0–6 h e 6–12 h, em ≥5 dias de chuva.
  - [x] D1 e D2 gravados em sombra (05/12): `Combina.variantes` (o `blend` não mudou); colunas `mix_ens_p`, `radar_p`, `d1_p`, `d2_p` no `previsoes/*.csv`; `combinacao` no placar (conferência pareada por banda, `w_radar` aprendido por prazo, `retro_d2`). Retro D2 em 02–05/12 (dentro da amostra, otimista): BSS 0–6 h 0,42 (2 melhores) / 0,39 (3) × `painel_pb` 0,32 e `painel_p` 0,21; 6–12 h 0,40 / 0,37 × 0,14; 12–24 h 0,38 / 0,41 × 0,23; melhor família (AIFS) 0,26 / 0,30 / 0,30. Ver `IDEIAS.md` (05/12).
  - [ ] Falta: o `w_radar` só sai com ≥30 horas com chuva em ≥3 dias **por prazo** (até lá `d1_p` fica vazio); ≥5 dias de chuva na sombra (`combinacao.sombra`) com a variante ≥ `sombra.melhor_familia` em 0–6 e 6–12 h; aí ligar no site (frente E) e refazer a calibração em cima dela. D3 (logística) depois.

**Onda 3 — site (um agente só, no fim, para não conflitar)**

- [ ] **E. Site e textos** (`app.js`, `como.js`, `narrativa.js`, `index.html`, `tempo-agora.html`): ligar no site o que passou no aceite (B1, C2, C3, D); Placar mostra janelas, temperatura/rajada, sombra × atual; `como.js` atualizado; `python3 gerar-arquivo-unico.py`; conferir no navegador (Safari iOS: sem sintaxe nova). Parte já feita (532a4a3): Placar mostra janelas 1/3/6/12 h, temperatura/rajada por fonte e o efeito da calibração; `como.js` atualizado. 05/12: "Métodos em teste" em Acertos e erros (`placarSombra` no `app.js`, item `#como-sombra`) mostra as chegadas em sombra (`nowcast.sombra`, qualquer variante nova aparece sozinha) e a chuva nascendo (`nowcast.nasce`) lado a lado com o atual. Falta ligar B1/C2/C3/D quando passarem no aceite.
- [x] **F. Idade dos produtos** (Fase 0): aviso no topo quando satélite/raios/placar passarem de 20 min. ✅ 0482cb5 (satélite e raios: >20 min do `gerado`; placar: >60 min, porque roda a cada ~30 min).

### Como a sessão coordenadora trabalha
- Um agente por frente, cada um no seu worktree/branch; dois agentes nunca no mesmo arquivo na mesma onda.
- A coordenadora junta os branches na ordem A → C1 → B1 → C2/C3 → D → E, roda os testes (robô local no scratchpad, conforme o `CLAUDE.md`) e o site em `python3 -m http.server`.
- **Push para a main só com o OK do Pedro**, uma vez por onda, com o resumo do que muda no site (na onda 1 nada muda na tela).
- Cada item feito: `[x]` + commit aqui; análises no `IDEIAS.md`; `CLAUDE.md` quando mudar formato de arquivo ou método.

## Fase 0 — Robô rodando sozinho (base de tudo)
Sem medir o próprio erro, toda melhoria é palpite.
- [x] Disparador no Mac (02/12): `robo/mac/instalar.sh` instala um serviço do launchd que, a cada 5 min, pede ao GitHub para rodar `robo-produtos.yml` (satélite e raios) e, a cada ~30 min, `robo-horario.yml` (previsões, observações, placar). Volta sozinho depois de reiniciar (ao entrar na conta) e impede o Mac de dormir **na tomada**. Registro: `~/Library/Logs/painel-tempo.log`. Remover: `bash robo/mac/instalar.sh --remover`.
- [ ] Computador dedicado (Pedro, depois): mesmo esquema (só precisa do `gh` logado). Em Linux: `cron` ou `systemd` chamando `robo/mac/disparar.sh`. Remover o do Mac quando o outro estiver ligado.
- [x] Mostrar no site a idade de cada produto do robô em destaque quando passar de 20 min (05/12, `renderIdade` no `app.js`).

## Fase 1 — Chegada da chuva confiável
- [x] Movimento por média de 4 pares de quadros, subpixel; chegada por 36 cenários com faixa 10–90% (c3b109a).
- [x] Chegada e "chovendo agora" a ~2 km do ponto (antes 4,5 km); chance da próxima hora coerente com os cenários; "1 hora" em vez de "1h00".
- [x] Robô grava a faixa (`eta_p10`, `eta_p90`, `p_chega`) no `nowcast/*.csv` e o radar a ~2 km (`dbz_2km`); o `verifica.py` mede: erro da mediana (min), viés (cedo/tarde) e **quantas chegadas caíram dentro da faixa** (meta ≈ 80%). Também conta "chuva sem aviso". Site mostra na seção Placar.
- [x] (02/12, passos 1 e 2 do `IDEIAS.md`) Calibração só com ≥3 dias de chuva. ~33 cidades com pluviômetro do CEMADEN até 200 km nos pontos do robô: nowcast a cada rodada, modelos de 3 em 3 h, chuva por hora e medições cruas (`pluvio/`). Placar: chegada conferida **no chão** (`chao_*`) e erro da chegada por prazo (radar e chão). Falta conferir num run de verdade o intervalo das medições do CEMADEN durante a chuva (`chao_intervalo_min`).
- [ ] Passo 3: a chegada aprendendo viés, velocidade e faixa por prazo (já se vê em 02/12: a 120–180 min a chuva veio ~40 min antes do previsto, 9 casos).
- [ ] Com ~30 chegadas conferidas: ajustar o tamanho dos cenários (±15% / ±15°) até a faixa acertar ~80%.
- [ ] Separar o erro por tipo de chuva (linha organizada × pancadas espalhadas).

## Resumo informativo (topo do site) — pedido em 02/12, análise no `IDEIAS.md` (12h)
Regra: cada frase é uma regra com limiar; sem evidência, não aparece; toda frase de previsão é conferida no placar. A Etapa 1 só usa o radar, então as regras ficaram no `nowcast.js` (cenários) e no `app.js` (texto); a partir da Etapa 2 (raios, estações, modelos) vale juntar as regras num `narrativa.js` usado pelo site e pelo robô.
- [x] Etapa 1 (02/12, OK do Pedro): "vem do O, a ~35 km/h, chega moderada"; "chovendo há X min (~Y mm)"; gráfico de 5 em 5 min até o fim (mediana dos 36 cenários); fim com faixa 10–90% (`fimEns`, régua de 20 dBZ, a mesma do gráfico). Robô grava `fim_med/fim_p10/fim_p90/p_acaba` e a força prevista; `verifica.py` confere (`fim_*`, `forca_*` no placar).
- [ ] Com ~30 fins conferidos: ver se a faixa do fim acerta ~80% e se a força acerta a classe (ajustar limiares).
- [x] Etapa 2 (02/12, no branch; falta o OK do Pedro para a main): robô guarda raios por ponto (`raios_pontos.csv` na `produtos`, 5 min, 3 dias → `raios/AAAA/MM/DD.csv` na `dados`) e o `raios.json` prioriza os raios a ≤300 km dos pontos. `nowcast.js`: origem da chuva que vem (`origem`, com rastro de 60 min) e forma do eco (`forma`: linha / faixa / área / pancadas). `narrativa.js` novo (site e robô) com as frases da Etapa 1 e as novas: "tem raios", "nuvem de tempestade", tipo de chuva, "por onde passou" (estações do INMET). Site: frases no Resumo com o grau ("medido", "visto no radar", "previsão do radar"), detalhe em "Agora em detalhe", item `#como-tipo`, `temp.png` lido inteiro. Robô grava `diz_raios`, `raios_origem`, `tipo`; o `verifica.py` confere "tem raios" (avisos certos, trovoada sem aviso) e o site mostra no Placar.
- [ ] Com ~30 avisos de raios conferidos: ver se "tem raios" acerta (meta ≥80%) e quantas trovoadas ficaram sem aviso; ajustar 12 km / 15 min. Separar o erro da chegada e do fim por `tipo` (linha × pancadas × área).
- [ ] Conferir os limiares da forma do eco em mais dias (só 02/12 à noite, fora do PR, foi olhado).
- [ ] Etapa 3: frente fria e "depois esfria" pelos modelos (pedir `wind_direction_10m`, `pressure_msl`, `wind_speed_10m`); "chega com vento forte" só com evidência. Robô grava rajada e temperatura do INMET; placar por tipo de frase e desligamento automático (≥20 casos, acerto < mínimo).
- [ ] Etapa 4: CEMADEN nas cidades do caminho (mais municípios no robô + resumo recente para o site).

## Fase 2 — Prever chuva crescendo ou morrendo (próxima grande etapa, escolhida pelo Pedro)
O erro visto em 02/12: a chegada foi adiantando de 12:35 para 12:00 numa hora, porque a chuva crescia à frente.
- [ ] Tendência das células (já medida) entrando nos cenários: célula crescendo/enfraquecendo muda a fração de cenários que "chegam".
- [ ] Satélite (topo esfriando) e raios (salto de raios) a ≤30–50 km entrando na chance da 1ª hora. Peso só depois de calibrado no placar.
- [ ] Vento de 700 hPa (GFS, já carregado) como movimento de reserva quando há pouca chuva; vetores de Corfidi como cenário extra em linhas de temporal.
- [ ] pySTEPS no robô (precisa do robô a cada 5–10 min): ensemble de nowcasts com decaimento por escala → mapa de chance e chegada. Comparar com o nowcast do site no placar antes de trocar.

## Fase 3 — Acertar os milímetros (depois da Fase 2)
- [~] Correção radar × pluviômetro (05/12: conferida no placar, `radar_mm`, sem mudar o site; ajustado pelas 6 h anteriores MAE 0,69 × 0,79 mm da conta atual, 3 dias; ligar com ≥10 dias de chuva). Ideia original: em cada hora, comparar a chuva do radar com os pluviômetros do CEMADEN onde choveu (Campo Mourão e vizinhos) e calcular o fator médio (média móvel de alguns dias, só com chuva). Aplicar no mm/h do radar.
- [~] Verificar limiares de chuva forte (≥5 mm/h, ≥20 mm/dia), temperatura e rajada. 05/12: temperatura e rajada no placar (`tempo`); "≥20 mm em 12 h" gravado (`painel_h20`) e conferido (`chuva_forte`); falta ≥5 mm/h.

## Fase 4 — Nível profissional (com 1–2 meses de dados)
- [ ] Ensembles por vizinhança: robô grava as duas versões; placar decide.
- [ ] Trocar a média ponderada das famílias por regressão logística por prazo (entradas: chance de cada família, radar, satélite, raios).
- [ ] Calibração separada por situação (convectiva × frontal; dia × noite).
- [ ] Pedir ao Simepar acesso a dado de radar (projeto da UTFPR). Os pluviômetros de Campo Mourão (inclusive a estação do Simepar) já chegam pelo CEMADEN.

## Feito antes deste plano
- CEMADEN como verdade (4 pluviômetros em Campo Mourão) e controle "travado em zero" (c3b109a).
- Placar: pesos só com ≥30 horas de chuva em ≥3 dias (7e7db5f). WRF do INPE (09b572f).
