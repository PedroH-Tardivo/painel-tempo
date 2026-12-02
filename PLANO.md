# PLANO — deixar o painel cada vez mais preciso

Plano de implementação combinado com o Pedro em 02/12/2026. Marcar `[x]` e apontar o commit quando fizer.
Análises e justificativas de cada item: `IDEIAS.md`. Regra de ouro: **nada muda a previsão sem medir antes e depois** (placar).

## Fase 0 — Robô rodando sozinho (base de tudo)
Sem medir o próprio erro, toda melhoria é palpite.
- [x] Disparador no Mac (02/12): `robo/mac/instalar.sh` instala um serviço do launchd que, a cada 5 min, pede ao GitHub para rodar `robo-produtos.yml` (satélite e raios) e, a cada ~30 min, `robo-horario.yml` (previsões, observações, placar). Volta sozinho depois de reiniciar (ao entrar na conta) e impede o Mac de dormir **na tomada**. Registro: `~/Library/Logs/painel-tempo.log`. Remover: `bash robo/mac/instalar.sh --remover`.
- [ ] Computador dedicado (Pedro, depois): mesmo esquema (só precisa do `gh` logado). Em Linux: `cron` ou `systemd` chamando `robo/mac/disparar.sh`. Remover o do Mac quando o outro estiver ligado.
- [ ] Mostrar no site a idade de cada produto do robô em destaque quando passar de 20 min.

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
- [ ] Correção radar × pluviômetro: em cada hora, comparar a chuva do radar com os pluviômetros do CEMADEN onde choveu (Campo Mourão e vizinhos) e calcular o fator médio (média móvel de alguns dias, só com chuva). Aplicar no mm/h do radar.
- [ ] Verificar limiares de chuva forte (≥5 mm/h, ≥20 mm/dia), temperatura e rajada.

## Fase 4 — Nível profissional (com 1–2 meses de dados)
- [ ] Ensembles por vizinhança: robô grava as duas versões; placar decide.
- [ ] Trocar a média ponderada das famílias por regressão logística por prazo (entradas: chance de cada família, radar, satélite, raios).
- [ ] Calibração separada por situação (convectiva × frontal; dia × noite).
- [ ] Pedir ao Simepar acesso a dado de radar (projeto da UTFPR). Os pluviômetros de Campo Mourão (inclusive a estação do Simepar) já chegam pelo CEMADEN.

## Feito antes deste plano
- CEMADEN como verdade (4 pluviômetros em Campo Mourão) e controle "travado em zero" (c3b109a).
- Placar: pesos só com ≥30 horas de chuva em ≥3 dias (7e7db5f). WRF do INPE (09b572f).
