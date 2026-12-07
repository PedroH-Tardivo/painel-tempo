# IDEIAS — análise do painel e o que dá para melhorar

Arquivo de anotações das conversas com o Pedro: perguntas, ideias, e a análise de cada uma (vale a pena ou não, e por quê).
Mais novo em cima. Quando uma ideia for feita, marcar ✅ e apontar o commit.

---

## 07/12/2026 — Revisão do "vem para cá" (commit 326d94d): tem erro de cálculo?

**Pergunta:** "vê se tem algum erro de cálculo, alguma coisa assim, tão preciso. Só analisa."

**Erros de verdade (mudam o que o site diz):**
1. **O horário sai cedo demais, ~20–30 min.** A hora mostrada é quando a borda da nuvem chega a **15 km** daqui (o limiar de "passa por aqui"), não quando chega aqui. Teste (núcleo de 100 km², 30 km/h, vindo de oeste): a 40 km, mostra 42 min, mas a borda chega aqui em 69 e o centro passa em 80; a 30 km, 20 × 49 × 60. Os 15 km servem para decidir "vem ou não vem"; a hora deveria ser a da maior aproximação (como nas células do radar) ou a da borda chegando. Afeta também `cresc_vem_min` e o "vem em ≤60 min" do `cresc30_vem` (gravados).
2. **"Passa a 0 km" quando a nuvem vem, mas devagar.** Se o caminho passa em cima, mas a chegada é depois de 3 h, a classe vira `passa` com a distância do ponto mais perto lá no futuro: núcleo a 100 km a 15 km/h → "passa a 0 km ao N". Deveria ser algo como "vem, mas só depois de 3 h" (uma nuvem crescendo dura ~1 h; na prática, "longe").

**Desvios sistemáticos (todos na mesma direção: hora cedo):**
3. **Paralaxe do satélite:** daqui o GOES-19 vê com ~38° de inclinação; o topo de uma nuvem a 8–12 km aparece **6–9 km deslocado para o sudeste** (para longe do satélite). Nem o site nem o robô corrigem. Para chuva vindo de oeste/noroeste (o comum aqui), a nuvem está mais longe do que parece: mais ~10–15 min a 30 km/h.
4. **Hora da imagem:** a hora do satélite é o **início** da varredura do disco inteiro; o Sul do Brasil é varrido alguns minutos depois. Mais ~5 min.
5. **Vento reserva rápido demais:** a média simples de 850/700/500/300 hPa pesa o vento de 300 hPa (perto da corrente de jato). No único teste, deu **53 km/h**, contra **33 km/h** do radar na mesma hora (+60%); os 9 cenários (±15%) não cobrem isso. Só vale quando não há chuva no radar da região, mas aí a hora sai ~40% cedo. Opções: 850–500 hPa, média ponderada pela pressão, ou fator ~0,7, decidido com dado (gravar os dois vetores quando houver radar).

Somando 1 + 3 + 4, a hora do "vem para cá" tende a sair **~35–50 min antes** da chuva de verdade chegar aqui, e a cor vermelha ("em até 1 h") aparece cedo demais.

**Pontos fracos menores:**
6. **Satélite velho não é barrado no robô:** `sinais` calcula o rumo (e o `cresc30`, que já era assim) mesmo com o `satelite.json` de horas atrás; o placar `cresc_rumo` não filtra por `sat_idade`. Quando o robô de produtos atrasa, entram posições velhas.
7. **Placar fraco para citar no site:** 30 casos em 3 dias, com rodadas de 30 em 30 min em 39 pontos, saem de uma ou duas tardes de temporal (casos muito ligados entre si). É a mesma régua do "talvez", mas para uma frase com porcentagem vale exigir mais (ex.: ≥10 começos de chuva distintos).
8. **Só as 8 nuvens mais perto** entram na lista do satélite da NASA (`cooling.slice(0, 8)`): uma nuvem a 140 km vindo rápido some se houver 8 mais perto. E o quadrado de busca vai a ~210 km nos cantos (o texto diz 150).
9. **Um vetor só, reta, 9 cenários:** o rumo não usa a discordância entre os 4 campos de movimento do radar (os 36 cenários da chuva usam) e anda em linha reta por até 3 h.
10. `talvez` com 1 de 9 (11%) já pinta a linha de rosa: agressivo.
11. `difere` em `nasce.*.vem` conta só a regra, não a logística.

**O que está certo (conferido):** conversão do vetor do radar (px/min, y para o sul → km/min para leste/norte, `kmpx` do Mercator), conta da maior aproximação e da entrada no círculo, direção do vento ("de onde vem" → u, v), unidades (m/s ×3,6 no site, km/h no robô), giro dos cenários, a conta do placar (janelas a partir da emissão, sem chuva no ponto, `sem_aviso` = sem chegada em 2 h) e a variante da C2 (só muda o último ramo).

**Veredito:** o "vem / não vem" está bom; **o horário está enviesado para cedo** e deve ser corrigido antes de o placar começar a julgar. Prioridade: 1 e 2 (erros), depois 3 (paralaxe), 5 (vento reserva) e 6 (idade do satélite). Não mexido no código: o Pedro pediu só a análise.

**Corrigido em 07/12 (o Pedro pediu "sim, corrige"): itens 1 e 2 ✅.** A hora agora é a da chegada aqui (borda sobre o ponto quando o centro passa a ≤ raio dele; senão, a maior aproximação), e só conta "vem/talvez" se essa chegada é em até 3 h. Nova classe `longe` (ponto mais perto do caminho a mais de 3 h) no lugar do "passa a 0 km"; `passa` agora é sempre >15 km. Mesmos testes: 30 km → 57 min (borda chega em 49; a mediana dos 9 cenários fica um pouco depois porque ×0,85 atrasa mais do que ×1,15 adianta), 40 km → 77 (69), 60 km → 116 (109). No céu de 07/12 00h: nuvem a 48 km O a 29 km/h → "vem ~01:20" (a conta antiga diria ~00:52). Robô grava `rumo_v` = 2 (arquivo `_N` novo) e o placar só usa a versão atual. **Continuam pendentes** 3 (paralaxe), 4 (hora da varredura), 5 (vento reserva), 6 (idade do satélite) e os menores.

---

## 06/12/2026 — "A nuvem que tá crescendo tá vindo pra cá ou não?" ✅ (feito em 06/12, a pedido do Pedro)

**Pergunta:** o site mostra as nuvens crescendo (satélite), mas não diz se elas vêm na nossa direção. Se cresce e não vem, "e daí?".

**Análise:** ele tem razão, e o próprio site admite: o quadro do satélite diz "O impacto depende do deslocamento" e para por aí. Hoje, em todo lugar, a nuvem crescendo é medida **só pela distância**, sem direção:
- quadro do satélite (`renderSat`: verde/amarelo/vermelho só por km), tabela de núcleos (sem coluna "indo para"), linha do "Agora em detalhe" (`app.js` ~498), parágrafo do robô;
- notificação "Tempestade se formando perto" (`app.js` ~1117) dispara para qualquer núcleo a ≤40 km, mesmo indo embora;
- **e a regra da C2 (`Nowcast.pNasce`)**: núcleo esfriando a ≤30 km sobe a chance para 60% sem olhar se ele vem para cá ou vai embora. É o mesmo defeito, só que num número.

As **células do radar** já fazem isso certo (coluna "Indo para" e "Chega?": ponto de maior aproximação ≤15 km em ≤3 h → horário; senão "passa a X km" ou "se afastando"). Dá para fazer igual com os núcleos do satélite, sem baixar nada:
1. **Para onde ele anda:** o campo de movimento do radar no lugar do núcleo (o mesmo `campo` que move a chuva; já é regularizado pelo vetor da região, então funciona mesmo onde ainda não tem eco). Sem chuva no radar da região (o caso típico de tarde de verão, céu limpo e as primeiras torres subindo), usar o **vento médio de 850–300 hPa** da sondagem que o site já baixa (é o vento que "carrega" a tempestade comum; o Bunkers LM já está lá para supercélula).
2. **Vem ou não vem:** a mesma conta das células (aproximação ≤15 km em ≤3 h), com os mesmos 9 cenários de velocidade ×0,85/1/1,15 e direção ±15° → "vem para cá, por volta das 16h" / "passa a 25 km ao sul" / "está se afastando" / "quase parado" (<5 km/h: aí vale só a distância).
3. **Onde mostra:** frase do quadro do satélite e cor pelo que **vem** (não pela distância), coluna nova na tabela, notificação só para o que vem ou está parado perto, e marcar no mapa com uma setinha.

**Cuidados (por que não é 100%):**
- Tempestade nova **não anda só com o vento**: as células filhas nascem de um lado (no Sul do Brasil, muitas vezes do lado de onde vem o ar úmido, norte/noroeste), então o "sistema" pode andar diferente da nuvem. Na primeira hora, a nuvem isolada anda praticamente com o vento médio; depois, menos.
- O núcleo só é "crescendo" por 20–30 min; depois vira célula no radar, e aí a tabela de células já cuida dele.
- "Passa a 25 km" ainda pode dar chuva aqui (a bigorna e a frente de rajada se espalham). Por isso é "vem / passa perto / vai embora", não sim ou não.

**Veredito:** **vale, e é barato** (só conta, nenhum dado novo, nenhum tile a mais). É a diferença entre "tem uma nuvem crescendo a 40 km" (que não ajuda) e "tem uma nuvem crescendo a 40 km vindo para cá, deve chegar por volta das 16h" (que ajuda). Para fazer direito, como as outras frentes: (a) site mostra; (b) o robô grava nos sinais `cresc_vem30/50` (núcleos que vêm) e o horário previsto; (c) a C2 ganha uma versão em sombra que só conta núcleo que vem, e o placar diz se acerta mais que a de hoje. Esperando o Pedro dizer se quer.

**Feito (06/12, ele pediu "sim, implementa"):** `Nowcast.rumo` (site e robô), quadro do satélite com veredito pelo rumo e colunas "Indo para" / "Vem para cá?", frase no "Agora em detalhe", aviso do celular só para o que vem, círculos com caminho de 1 h no mapa. Robô grava `SINAIS_VEM` + `p_nasce_vem`/`p_nasce_lg_vem` (sombra); placar em `nowcast.cresc_rumo` (quanto chove quando vem × quando passa de lado) e `nowcast.nasce.*.vem`. Primeira rodada local (06/12 ~22h): 39 pontos, dos que tinham nuvem crescendo perto, 4 "perto", 5 "vem", 7 "talvez", 8 passando de lado ou se afastando; em 4 pontos a C2 logística baixou (nuvem perto, mas indo embora) e em 2 subiu (nuvem vindo de mais longe). Só com o placar de vários dias de convecção dá para dizer se "vem" chove mesmo mais.

---

## 05/12/2026 — C3: tendência das células nos cenários, em sombra

**O que foi feito:** duas chegadas a mais, nos mesmos 36 cenários da atual (só muda o dBZ lido em cada passo): `cel` (célula ≥40 dBZ crescendo/enfraquecendo ganha/perde até 3 dBZ/10 min, taxa caindo pela metade a cada 30 min, só na célula e a ≤2 px dela) e `dec` (eco <35 dBZ perde 1 dBZ/10 min, para comparar). Robô grava `eta_cel*`/`eta_dec*`; o placar confere em `nowcast.sombra.c3`, pareado, e à parte nas rodadas em que os cenários passam por célula com tendência. Método no `CLAUDE.md`.

**Primeiras rodadas (05/12 07:10 e 12:20 UTC, chuva fraca estratiforme vinda de oeste a ~25 km/h, 40 pontos):**
- `N.eta`/`N.etaEns` e a sombra da B1 deram exatamente o mesmo de antes nos 40 pontos (teste antes × depois com os mesmos quadros).
- A `cel` não mudou nenhuma chegada: as células com tendência estavam a 80–280 km e nenhum cenário passou por elas (`cel_toca` = 0). Esperado: a origem da chuva era eco de 24–33 dBZ, sem célula.
- A `dec` derrubou quase todas as chegadas (ex.: 65 min → nenhuma; 120 → nenhuma; só as de ≤15 min ficaram): com eco de 24–33 dBZ, −1 dBZ/10 min apaga a chuva em ~1 h. Na chuva fraca de 05/12 isso tende a dar muita "chuva sem aviso"; fica para o placar dizer.

**Por que a `cel` mexe pouco (limite do método):** o núcleo ≥40 dBZ continua ≥27 dBZ mesmo com −13, então a chegada só muda pela borda da célula (o halo) cruzando os 20 dBZ. É de propósito (conservador), mas pode ser pouco. Se nos dias de convecção `difere` ficar perto de zero, testar halo de 4–8 px (`celHalo` no `Nowcast.radar`, só o robô).

Custo: +0,5% no nowcast dos 40 pontos (38 s com chuva na área toda), sem casamento de blocos novo.

---

## 05/12/2026 — B1: velocidade estabilizada e fator de velocidade, em sombra (✅ 431606d, 483b153)

**O que foi feito:** o robô grava, ao lado da chegada atual, três chegadas em sombra (`eta_estab` com faixa, `eta_k11`, `eta_k12`), e o `verifica.py` confere as quatro com a mesma régua (`nowcast.sombra` no placar). O site não muda.

**Teste do B0 reproduzido antes de decidir** (dados da `dados` até 05/12 06h UTC; chegada suavizada ≈ previsto × vel. da rodada ÷ vel. média das rodadas dos últimos 60 min no ponto; script em `/private/tmp/claude-501/s/417071827700/scratchpad/b1/teste_vel.py`):
| Grupo | n | Hoje | Média 60 min | Mediana 60 min | Mediana 30 min | ×1,1 | ×1,2 |
|---|---|---|---|---|---|---|---|
| 02/12, frente andando de oeste, sem eco novo | 28 | **18,9** (viés −5,7) | **15,0** (−5,0) | 14,8 (−4,3) | 14,8 (−2,3) | 17,5 (+1,4) | 16,8 (+7,3) |
| 02/12, todos | 30 | 25,5 (−13,2) | 21,7 (−12,4) | 21,3 | 21,3 | 23,4 | 22,1 |
| 05/12 madrugada, pancadas lentas (10–16 km/h), todos | 21 | 55,5 (−4,5) | 67,0 (−16,8) | 66,1 | 52,0 | 54,5 | 53,8 |
| 05/12, sem eco novo | 13 | 43,5 (+38,8) | 49,2 (+32,0) | 47,4 | 43,6 | 47,4 | 50,7 |
| Todos os dias, sem eco novo | 41 | 26,7 (+8,4) | 25,9 (+6,7) | 25,1 | 23,9 | 27,0 | 27,6 |

(erro médio absoluto em minutos; "eco novo" = previsto > 2× o real, a régua nova do `verifica.py`)

- **O número do B0 se reproduz:** 18,9 → 15,0 min na frente de 02/12.
- **Mas só vale para chuva andando.** Na madrugada de 05/12 (chuva lenta, ~10–16 km/h) a suavização piorou (43,5 → 49,2 sem eco novo). Ali o erro não é a velocidade oscilando: a chuva chegou bem **depois** do previsto (viés +39 min), e quase 40% das chegadas foram eco novo (8 de 21: previsto 80–135 min, choveu em 10–20 min).
- Os fatores ×1,1 e ×1,2 só ajudam a 120–180 min em 02/12 e pioram o resto. Ficam em sombra, como o B0 sugeriu, para o placar dizer com mais eventos.

**Como ficou (escolha):** em vez de guardar o vetor de cada rodada e ler as rodadas anteriores do CSV, a mesma rodada calcula os pares de quadros que terminam ~30 e ~60 min atrás. São exatamente os campos que as rodadas de 30 e 60 min atrás viram, com os quadros que já estão na memória (os 13 quadros cobrem 2 h). Vantagens:
- não depende do robô ter rodado no horário (o teste pelo CSV tinha mediana de 2–3 rodadas na janela);
- o site pode usar igual se um dia ligar, porque não precisa de estado.

Os 12 campos (4 pares × 3 horários) entram todos nos cenários (108 em vez de 36). Então a faixa 10–90% também carrega a oscilação entre rodadas.

**Primeira rodada real** (05/12 06:50 UTC, chuva vindo de oeste a ~25 km/h, 40 pontos):
- a estabilizada mudou a chegada de −20 a +10 min (95 → 75; 100 → 90; 115 → 125);
- o ×1,2 adiantou 5–15 min.

Custo: 8 casamentos de blocos a mais por ponto, ~0,5 s. O nowcast dos 40 pontos foi de 14 para 35 s com chuva em toda a área.

**Riscos e o que olhar no placar:**
- A estabilizada pode piorar chuva lenta ou que muda de rumo. Antes de ligar, separar o placar por velocidade (≥20 km/h) ou por `tipo`.
- Aceite como no PLANO: ≥15 chegadas por faixa em ≥3 dias de chuva **andando**, erro mediano menor e viés |≤5| min.
- O eco novo (11 das 52 chegadas conferidas até agora) não se resolve com nenhuma das três. É a C2/C3.

---

## 04/12/2026 — Achado: pluviômetros que "chovem" com o céu limpo ligaram a calibração por engano

Conferindo o 1º dia com as 34 cidades: de 03 a 05/12, das 40 horas com chuva do placar só 24 eram do evento real de 02/12. As outras eram viradas soltas de 0,2–0,8 mm **sem nenhum eco no radar a 15 km**, quase todas de Ibiporã (`410980701A`, 106 viradas em 2 dias) e Mundo Novo. Com isso a regra dos "≥3 dias com chuva" foi cumprida e a calibração ligou com dado falso. Também apareceu um aparelho em Goioerê (`64802150`) que manda **um valor por dia** (~22 mm, o acumulado).

O que foi feito:
- A hora de pluviômetro com <2 mm e sem eco ≥15 dBZ no radar a ~4 km fica fora do placar. Ela não conta nem como chuva nem como seca. Nos dados reais a separação foi limpa: as horas reais tiveram 18–51 dBZ e as falsas, nenhum eco.
- Na soma da hora só entra o aparelho que estava mandando dado antes dela.
- Na chegada no chão, a chuva do pluviômetro só conta com eco confirmado pelo radar na mesma meia hora; o horário continua sendo o do pluviômetro.
- O resultado nos dados de 02–05/12: 30 horas tiradas, e a calibração volta a desligar (25 horas de chuva em 2 dias). As "chuvas sem aviso" no chão caem de 72 para 5.

**Lição para os próximos passos:** antes de um dado entrar no aprendizado, ele tem que passar por um controle de qualidade cruzado com outra fonte. Mais cidades trazem mais casos e também mais aparelhos com defeito.

---

## 04/12/2026 — Diagnóstico do viés da chegada (B0)

**Resposta direta:** o "−39 min a 120–180 min" é **um evento só** (02/12, 12:50–14:40 UTC, 6 pontos) e **8 dos 9 casos são do método antigo** (antes dos 36 cenários, c3b109a). Dentro dele:
- **~1/3 é chuva que nasceu à frente**: um caso só (Cidade Gaúcha, A869, 12:50, previsto 150 min e choveu em 20 min) vale −14 dos −39 min. No radar do ponto não havia nada a 15 km 10 min antes. A chuva teria que andar a 280 km/h para chegar naquele horário.
- **~2/3 é velocidade**: nos outros 8 casos, a velocidade que a chegada "pediu" (vel × previsto ÷ real) foi de 35–46 km/h (média 40). O vetor daquelas emissões dizia 29–35 (média 32). A frente medida pela hora de chegada nos pontos andou a ~41–50 km/h, vindo de oeste.
- **Mas o erro de velocidade é mais "vai e volta" do que viés fixo.** O vetor da mesma chuva pulou de 30 km/h (14:40) para 45 km/h (15:10) em 30 min. As emissões lentas erraram para cedo e as rápidas para tarde. Para chegadas ≥45 min, a correlação entre o erro relativo e a velocidade prevista é **+0,71**. Como uma emissão lenta empurra a previsão para prazos longos, a faixa 120–180 junta os erros "chegou antes" e a 60–120 os "chegou depois" (viés +7 min sem o caso A869). É um efeito de seleção, não uma lei do prazo.
- **No geral (−14 min, 31 casos):** os 2 casos de eco novo da A869 (−130 e −105 min) explicam **56%** do viés. Sem eles, o viés é −6 min.
- **As 12 "chuvas sem aviso" no radar são 6 começos de chuva** (03 e 04/12), todos com a chuva parada (vetor de 1–7 km/h) e `p_chega` ≈ 0. Em 3 deles a chuva nasceu do nada em ≤10–30 min a ≤15 km. Nos outros 3, um eco fraco (6–19 dBZ) já estava em cima do ponto havia 1–2 h e cruzou os 20 dBZ. **Nenhum foi chuva andando que o nowcast perdeu.** Tudo isso é crescimento (C2), e parte é o limiar de 20 dBZ.

**Números (radar no ponto, ≥20 dBZ a ~2 km; reproduz o placar: 31 casos, viés −13,5, 120–180 = 9 casos com −39)**
| Grupo | n | Viés (min) | Erro mediano (min) |
|---|---|---|---|
| Método antigo (emissões até 14:16 UTC de 02/12) | 21 | −14 | 15 |
| ↳ antigo 120–180 | 8 | −39 | 40 |
| Método atual (14:40 em diante) | 10 | −12,5 | 15 |
| ↳ atual 60–180 | 4 | −31 | 40 |
| Só a emissão de 14:40 (vetor 29–32 km/h em todos os pontos) | 3 | −38 | 40 |
| Sem a A869 (eco novo), 120–180 | 8 | −28 | 40 |
| Sem a A869, 60–120 | 8 | **+7** | 30 |

Só 1 dos 10 casos do método atual cai em 120–180 (Maringá, 14:40: −45 min).

**O que corrigiria o quê (02/12, 28 casos sem o eco novo; erro médio absoluto, que é diferente do erro mediano da tabela)**
| Correção testada | Erro médio (min) | Viés | 120–180 | 60–120 |
|---|---|---|---|---|
| Nada (hoje) | 18,9 | −5,7 | −28 | +7 |
| Fator único de velocidade ×1,2 (previsto ÷ 1,2) | 16,8 | +7,3 | −4 | +21 (piora: erro 27 → 32) |
| Velocidade da emissão trocada pela média das emissões dos últimos 60 min no ponto (causal) | 15,4 | −5,7 | −23 | +5 |
| Velocidade fixa de 38 km/h no evento (teto, não causal) | 12,5 | +1,8 | −5 | +10 |

Com o eco novo dentro, nenhuma correção de velocidade ou de tempo resolve: −130 min não é fator.

**Método**
1. Chegadas conferidas reproduzidas como no `verifica.nowcast()`: (ponto, quadro) único, `chovendo=0`, `movimento=1`, ≥15 quadros em 3 h, chegada real = 1º quadro ≥20 dBZ (`dbz_2km`; `dbz` a ~4,5 km antes de 14:20 de 02/12).
2. Trajetória por ponto: a hora prevista (quadro + eta) em cada emissão contra a real. Não vai adiantando aos poucos: oscila ±40 min de uma emissão para a seguinte. Por exemplo, Nova Tebas (real 15:40) recebeu 15:45, 14:50, 14:40, 16:05, 16:00, 15:40, 16:20 e 15:30. As oscilações acompanham a velocidade da emissão.
3. Velocidade implícita = `vel_kmh` × previsto ÷ real (vale se só a velocidade errou). Entre 25 e 60 km/h é compatível com erro de velocidade. Acima de 100 km/h é impossível por deslocamento, ou seja, eco novo.
4. Frente pela rede: plano tempo = a + b·x + c·y nas horas de chegada dos 6 pontos de 02/12 (as cidades do CEMADEN só entraram em 03/12). Resultados:
   - 6 pontos: 41 km/h vindo de 257°, resíduos de até ±35 min (A869 −35 min, Laranjeiras −29 min: chegaram antes do que a frente explica);
   - sem a A869: 49 km/h;
   - Goioerê, Campo Mourão, Nova Tebas e Maringá: 50 km/h vindo de oeste, resíduos ≤12 min.

   Em todos os casos, mais rápido que o vetor (29–47 km/h, média ~37).
5. "Sem aviso": série do radar no ponto (`dbz`, `dbz_2km`, `mm_h_15km`) nas 2 h antes do começo.

Scripts em `/private/tmp/claude-501/s/297031492193/scratchpad/b0/scripts/` (`passo1.py` … `passo6_suaviza.py`).

**Limites (o que não dá para concluir)**
- 30 dos 31 casos são **uma chuva só** (02/12, frente vinda de oeste, 6 pontos), e 21 são do método antigo. Desde 03/12, com as 33 cidades, não passou nenhum sistema organizado andando: só pancadas paradas. Por isso a análise da frente pela rede tem 6 pontos e um evento.
- **Não dá para separar "o eco andou mais rápido" de "a borda cresce para a frente"** (propagação) só com o que o robô grava por ponto. Para a correção isso pouco importa: os dois aparecem como velocidade de fase maior que o vetor, e a correção é a mesma.
- O vetor subiu ao longo da tarde (mediana de ~34 km/h às 13 h para 40–45 km/h às 15–18 h). Não dá para dizer se o sistema acelerou ou se o vetor estava lento no começo.
- `tipo` só existe desde as 21 h de 02/12: há 1 caso (pancadas, −25 min). **Nada por tipo.**
- O nowcast não grava a direção nem a distância da origem: não dá para separar erro de direção de erro de velocidade.
- Quadros de 10 min: chegadas curtas (<30 min) têm ±10 min de ruído.

**Recomendação para B1**
1. **Velocidade, não tempo por prazo.** O fator de tempo por faixa aprenderia o efeito de seleção de um evento só: ×0,83 em 120–180 e ×1,16 em 60–120, sinais opostos. Um fator único ×1,2 acerta 120–180 mas piora 60–120. O que os dados apoiam:
   - **(a) Estabilizar a velocidade entre emissões.** Média do campo de movimento das últimas ~60 min no lugar de só os 4 pares do quadro atual. No teste causal, o erro médio caiu 19 → 15 min (−20%) sem mexer no viés.
   - **(b) Fator de velocidade nos cenários aprendido em sombra.** Gravar a chegada com ×1,0, ×1,1 e ×1,2 (`eta_k11`, `eta_k12`). Os dados sugerem 1,1–1,25 (velocidade implícita ~40 e frente 41–50 km/h contra vetor ~32–37), mas é um evento.
   - O fator de tempo por prazo do plano pode ficar como calibração final, com o encolhimento n/(n+20) e só com ≥3 dias de chuva andando.
2. **Crescimento (C2/C3) é o que falta para os erros grandes.** Explica 56% do viés geral (2 casos de −105 e −130 min) e as 12 chuvas sem aviso (6 começos, chuva parada). Nenhum fator de tempo ou de velocidade pega isso.
3. **Gravar para o próximo diagnóstico**, no C1 ou no B1:
   - a direção do vetor (`dir_graus`) e a distância até a chuva que vem (`dist_km`), para separar erro de direção, de velocidade e de "eco novo" sem depender do evento;
   - no `verifica.py`, a velocidade implícita de cada chegada, marcando "eco novo" quando passar de 2× o vetor. Assim o placar mostra quanto do erro é crescimento e quanto é velocidade a cada chuva.

---

## 04/12/2026 — WRF do INPE com BSS −10: erro nosso ou do modelo? (A5)

**Do modelo, não nosso.** A leitura foi conferida contra o próprio servidor do INPE (só o `.inv` e os pedaços do GRIB):
- **Campo:** `APCP:surface:0-N hour acc` (chuva total, kg/m² = mm).
- **Desacumulação:** a hora +30 de Campo Mourão dá 1,152 − 0,320 = 0,83 mm, e o `wrf.json` tem 0,8.
- **Hora:** o rótulo é o fim da hora em UTC, igual ao resto.
- **Ponto da grade:** o mesmo que o eccodes acha, a 2,8 km de Campo Mourão.
- **Valores gravados:** a hora 03/12 08 UTC recalculada bate nos 6 pontos.
- **Deslocamento de hora:** testado de −4 a +4 h, nenhum melhora.

**De onde vem o −10:**
- **Amostra comum:** nos mesmos 6.031 casos (67 com chuva), todos os determinísticos vão mal (ICON −1,7, ECMWF −3,4, GFS −4,9, JMA −8,4, CMA −9,4).
- **Uma rodada só:** a de 02/12 previu chuva generalizada na manhã de 03/12, e não choveu. Só as horas 03/12 06–18 UTC somam 46% do erro.
- **Por que durou tanto:** a rodada seguinte só chega ~07:30 UTC, e até lá o painel usa a anterior (vale até 36 h).
- **Sem esse furo:** o BSS é −6,4, perto do JMA e do GFS.
- **Chove fraco demais:** 389 dos 693 falsos alarmes têm <1 mm. Com "sim" = ≥1 mm, o BSS sobe para −4,3.

**Feito:** o `inpe.py` passou a exigir a resposta 206 (pedaço do arquivo). Se o servidor ignorasse o Range, temperatura e rajada sairiam de outro campo sem aviso (c3f6fe6).

**Ideias (não feitas):**
- Medir o WRF pela antecedência real: só há rodada 00 UTC, então a banda "0–6 h" dele é na verdade 7–36 h.
- Gravar uma chance de vizinhança do WRF (fração da grade a ≤15–20 km com ≥0,2 mm), sem download a mais.
- Esperar 2–3 semanas de rodadas antes de concluir algo sobre ele.

Ele não entra na chance (não tem ensemble), então hoje não piora o número principal do site.

---

## 02/12/2026 (noite) — "Isso vale pro principal: se disser que chove em 120 min, tem que chover em 120 min. O peso tem que valer para todos os campos"

**Sim, vale para tudo.** Mas no horário de chegada o "peso" é diferente: só o radar mede onde a chuva está, então não há fontes para pesar. O que se aprende é **a correção do próprio radar**, conferindo cada chegada contra o que aconteceu.

**Inventário (conferido no código): o que cada campo confere e o que aprende hoje**
| Campo | O robô confere? | Aprende e corrige sozinho? |
|---|---|---|
| Chovendo agora | sim, mas contra o próprio radar | não |
| **Chuva em X min (chegada) e faixa** | sim: erro, viés, % dentro da faixa, alarme falso, chuva sem aviso (contra o radar dos quadros seguintes) | **não** |
| Fim da chuva | sim (faixa, erro, viés) | não |
| Força (fraca…muito forte) | sim | não |
| Chance hora a hora | sim (contra pluviômetro) | pela metade: peso dos ensembles (desligado) e calibração (ligada cedo demais) |
| Chance em 1/3/6/12 h (os números grandes) | **não** (só a hora a hora) | só a calibração da 1 h |
| Milímetros | sim (erro) | não |
| Temperatura, rajada | não | não |
| Tem raios | começou hoje | não |
| Tempo severo | não | não |

**O alvo certo para a chegada:** nenhum método acerta o minuto a 2 h, porque a chuva muda no caminho. O compromisso possível é: **quando o site disser "entre 1h50 e 2h20", cair dentro em ~8 de cada 10 vezes, sem atraso sistemático**, e não dar horário quando o erro medido for grande demais.

**Como a chegada passaria a aprender (por faixa de prazo: até 30 min, 30–60, 60–120, 120–180):**
1. **Viés:** se a chuva chega em média 15 min depois do previsto, o horário passa a ser corrigido sozinho.
2. **Velocidade:** o fator de velocidade que mais acerta, no lugar do ×1 fixo (o radar costuma errar a velocidade de um jeito sistemático).
3. **Largura da faixa:** cresce ou encolhe até acertar ~80%.
4. **Quando dar horário:** o limiar de "≥50% dos cenários" ajustado para equilibrar alarme falso e chuva sem aviso. Prazo onde o erro medido passa do aceitável mostra só a faixa ("entre 14h e 15h").
5. **Crescendo ou morrendo** (Fase 2): satélite e raios mudam a fração de cenários que "chegam". O peso deles também sai do placar.

**O que segura de novo é o número de casos:** cada chuva dá 1 chegada por ponto, e hoje são 6 pontos (9 chegadas com faixa em 02/12). **Por isso o passo das "mais cidades" é a base de tudo:** com ~40 cidades, uma chuva que atravessa a região dá ~40 chegadas conferidas. E o CEMADEN guarda cada medição com o horário (a conferir se é de 10 em 10 min na chuva). Assim a chegada passa a ser conferida no **chão**, não só contra o próprio radar.

**Ordem sugerida:**
- (1) calibração com ≥3 dias; ✅ 1e562e7
- (2) nowcast e previsões gravados e conferidos em ~40 cidades com CEMADEN; ✅ 439f35d (33 cidades até 200 km com pluviômetro mandando dado; a lista vem de um arquivo público do CEMADEN, sem senha. Previsões dos modelos nas cidades de 3 em 3 h para poupar o Open-Meteo. Chegada conferida no chão com as medições cruas dos pluviômetros a ≤5 km. Primeiro número por prazo, no radar de 02/12: quando o site diz 120–180 min, a chuva veio em média ~40 min **antes**, 9 casos)
- (3) a chegada aprendendo viés, velocidade e faixa por prazo;
- (4) as janelas de 1/3/6/12 h e temperatura e rajada no placar;
- (5) peso do radar e a combinação geral aprendida;
- (6) cada frase e número com "acertou X de Y" e desligamento automático quando erra.

OK do Pedro em 02/12 para os passos 1 e 2 (feitos, no branch). Os passos 3–6 esperam.

---

## 02/12/2026 (noite) — "Seja sincero: tá bom? Tudo tinha que vir de várias fontes com peso pra ver qual é a melhor (tipo ver se a cidade tá chovendo e dar mais peso pro radar que acertou)"

**Resposta sincera: hoje não está preciso, e a parte que aprende quase não está funcionando.** Placar de 02/12 21:32 UTC (396 horas conferidas, 1 dia, praticamente 1 evento de chuva):
- **Chance de chuva hora a hora do painel:** nota (BSS) **−0,05**, ou seja, **não é melhor que chutar a média**. O ensemble UKMO sozinho teve +0,09. Os determinísticos ficaram todos muito negativos. Com 1 dia isso ainda não prova muita coisa, mas é o que temos.
- **Nowcast (radar), mais animador e também com poucos casos:** chove/não chove na 1ª hora 89% (90 casos); chegada dentro da faixa 78% (9 casos); fim dentro da faixa 88% (17 casos).
- **Pesos aprendidos:** **desligados** (precisam de ≥30 h de chuva em ≥3 dias). O peso em uso é a "verificação de 2 h contra o radar", uma regra grosseira.
- **Achado (problema real): a calibração já está ligada com 1 dia de dado.** A regra pede ≥300 casos e ≥30 horas com chuva, mas não pede dias diferentes. Um dia de chuva em 6 pontos já passa. Resultado: o site está transformando 45% em 20% e 54% em 23%, aprendido de um evento só. É o mesmo erro que já foi corrigido nos pesos. **Correção:** exigir ≥3 dias diferentes com chuva também na calibração.
- **O peso do radar não é aprendido:** é fixo, e^(−prazo/120 min). O radar nunca é conferido contra o pluviômetro para ganhar ou perder peso.

**O Pedro está certo no princípio.** É assim que os serviços profissionais fazem: todas as fontes entram numa combinação só, e o peso de cada uma é aprendido conferindo com o que choveu (pós-processamento estatístico; "regressão logística por prazo" na Fase 4 do PLANO). Hoje isso só existe pela metade (peso entre centros de ensemble) e nem está ligado. O que segura é **falta de casos**: com 6 pontos, cada dia de chuva dá poucas dezenas de horas com chuva, e aprender peso com isso é decorar um dia.

**Plano sugerido, em ordem:**
1. **Já:** calibração só com ≥3 dias diferentes com chuva (robo/verifica.py). Pequeno, tira um erro que está no ar.
2. **Mais cidades conferidas** (a ideia do Pedro): CEMADEN em ~30–50 municípios num raio de ~150 km de Campo Mourão. O limite é 12 pedidos/min, ~5 min por rodada. Em cada cidade e hora: o que o radar disse × o que o pluviômetro mediu, e o que cada modelo disse. Cada chuva passa a dar ~10× mais casos, então os pesos saem em semanas, não em meses.
3. **Peso do radar aprendido** por prazo (no lugar do e^(−t/120) fixo) e **correção radar × pluviômetro** dos mm (Fase 3).
4. **Combinação geral aprendida:** uma regressão por prazo com radar, cada ensemble, cada determinístico, satélite e raios. Só é ligada quando o placar mostrar que ganha da atual.
5. **A conferir:** preencher semanas passadas. O Open-Meteo guarda previsões antigas dos determinísticos (API de previsões históricas) e o CEMADEN guarda a chuva passada. Ensembles e radar não dá (o RainViewer guarda só 2 h).

Esperando o OK do Pedro.

---

## 02/12/2026 (noite) — "Tem tantas fontes e um negócio de peso. Elas estão sendo usadas em quê?"

Mapa conferido no código (`combina.js`, `app.js`, `narrativa.js`):
- **Radar (RainViewer):** chovendo agora, chegada, fim, força, gráfico, células, mm da última hora. Também entra na chance de chuva das primeiras horas, com peso e^(−prazo/120 min): ~100% agora, ~60% na hora seguinte, ~35% na outra, quase nada depois de 3 h.
- **Ensembles (6 centros, 212 simulações):** a chance de chuva e os mm hora a hora (o "Próximas 12 horas", 3 h, 6 h, 12 h) e "≥20 mm em 12 h". É **aqui** que entra o peso: cada centro vale de ×0,5 a ×1,5.
- **Peso de cada centro:** do placar do robô quando ele tem casos suficientes (ainda não tem: `pesos` vazio em 02/12). Até lá, das últimas 2 h: o modelo determinístico de cada centro é comparado com a chuva que o radar mediu, e quem acertou ganha peso.
- **Modelos determinísticos (10 + WRF do INPE):**
  - Entram na temperatura (mediana), na rajada, no ícone de trovoada e na tabela "Modelos".
  - Os 6 que têm ensemble servem de "juiz" para o peso de 2 h.
  - ARPEGE, JMA, CMA, AIGFS e WRF **não mexem na chance de chuva** (não têm família de ensemble). O placar mede cada um; se algum se mostrar muito melhor, dá para colocá-lo na chance.
- **Sondagem (perfil do GFS):** só o "Tempo severo".
- **Satélite e raios (GOES-19):** frases "tem raios" e "nuvem de tempestade", aviso de raio perto, "nuvem crescendo", mapa.
- **INMET:** avisos oficiais, estações (mapa e "por onde passou").
- **CEMADEN e INMET:** a verdade do placar, que depois vira o peso e a calibração.

**Achado:** a confusão faz sentido. O site não diz em lugar nenhum, de forma simples, que **cada fonte serve a um prazo**: radar para as próximas 2 h, ensembles para depois, determinísticos como juízes e para temperatura/vento. **Sugestão:** um quadro curto "De onde vem cada número" no topo do "Como calculamos" (fonte → onde aparece → peso de agora). **Não implementado; esperando o Pedro.**

---

## 02/12/2026 (noite) — "Só tá usando uma fonte então?" (sobre "chovendo agora", "chuva em X min" e "deve parar às…")

**Resposta:** para esses três números, sim: só o radar (mosaico do RainViewer). Mas é uma fonte que já junta vários radares, e é a escolha certa para as próximas 2 horas. O resto do site usa outras fontes: a chance de chuva mistura o radar com 212 simulações de 6 centros; raios e "nuvem de tempestade" vêm do GOES-19 (GLM e infravermelho); "por onde passou" vem das estações do INMET; e o placar confere tudo com os pluviômetros do CEMADEN e do INMET.

**Por que só o radar aqui:** chegar em 40 ou em 70 minutos é uma questão de onde a chuva está agora e para onde anda. Isso só o radar mede. Os modelos erram a posição da chuva em dezenas de km e o horário em horas, e misturá-los com a chegada pioraria o número. O satélite vê o topo da nuvem, não a chuva embaixo. Estações e pluviômetros dizem só "choveu aqui na última hora", com atraso.

**Onde está o ponto fraco de verdade:**
1. **Se o RainViewer falha ou atrasa**, não há chegada (o site cai para "usando só modelos"). Não existe segundo radar ao vivo, grátis e lido em número para o Paraná: Simepar e DECEA só dão imagem pronta, e o mosaico do Simepar tem fundo verde e só 3 cores (ver a seção "Radares Simepar" mais abaixo).
2. **O radar não vê chuva nascendo nem morrendo**, e essa é a maior fonte de erro da chegada (o caso das 12h de 02/12). É aqui que outras fontes ajudam: satélite (topo esfriando) e raios (salto de raios) a 30–50 km mostram a chuva crescendo antes de o radar ver. Já está no PLANO, Fase 2.
3. **A conversão cor → dBZ** do RainViewer é aproximada. A Fase 3 (fator radar × pluviômetro do CEMADEN) corrige os milímetros.

**Veredito:** pôr uma segunda fonte "por pôr" no horário de chegada não melhora a precisão. O que vale, em ordem:
- (a) Fase 2: satélite e raios dizendo se a chuva que vem está crescendo ou morrendo.
- (b) Segunda opinião só para "está chovendo em cima": raio do GLM a ≤5 km ou estação com chuva, quando o radar estiver atrasado. Ganho pequeno.
- (c) Pedir ao Simepar acesso a dado cru (pesquisa/UTFPR). É o único caminho para um segundo radar de verdade.

Não implementado; esperando o Pedro.

---

## 02/12/2026 (12h) — "Quero o topo mais informativo: de onde vem, como vem, que tipo de chuva, há quanto tempo chove, quando acaba"

### O que o Pedro pediu
"Chuva em cerca de 40 minutos" está certo, mas é seco de entender. Ele quer, no Resumo e no "Agora em detalhe":
1. **De onde e como vem:** de que lado, com que velocidade, com que força (fraca, moderada, forte).
2. **A sequência:** "vai chegar com vento muito forte, depois trovoadas, depois chuva, depois…", usando radar, modelos e o que os pluviômetros mediram nas cidades por onde a chuva já passou.
3. **O tipo de chuva**, quando der: nuvem de tempestade (cumulonimbus), frente fria, linha de instabilidade…
4. **Regra dele:** só mostrar a conclusão que os dados sustentam. Se não deu para concluir, não mostra.
5. **Quando já está chovendo:** há quantos minutos chove, o vento, um gráfico do que vem ("piora um pouco, depois passa") e quanto falta para acabar.

Perguntas: é possível? Como faria? Como manter a precisão?

### O que o painel já tem (conferido no código)
- **Radar** (`nowcast.js`): direção e velocidade da chuva no ponto (`dirTo`, `spd`, do campo médio de 4 pares de quadros); série no ponto de 5 em 5 min até 3 h (`series`: dBZ, chance, mm/h), mas por **uma trajetória só**; chegada com 36 cenários e faixa (`etaEns`); fim (`end`) por **uma trajetória só, sem faixa**; últimos 13 quadros (~2 h) no próprio ponto (`obs`: dBZ a ~2 e ~4 km, mm/h); células ≥40 dBZ com tendência, velocidade e chegada (`cells`).
- **Satélite:** temperatura do topo da nuvem no ponto e "nuvem crescendo rápido" (GIBS no site; `satelite.json` e `temp.png` do robô).
- **Raios:** `raios.json` do robô (GLM, últimos 30 min, cada raio com lat/lon/hora). A branch `produtos` não guarda histórico.
- **Modelos** (Open-Meteo, 10 determinísticos + WRF): chuva, `weather_code` (≥95 = trovoada), CAPE, rajada, temperatura e ponto de orvalho. **Não pedimos** direção do vento, vento médio nem pressão (pedir é barato).
- **Sondagem** (GFS/ECMWF, `thermo.js`): CAPE, cisalhamento, SRH, PW etc. **Não tem DCAPE** (energia da descida do ar frio, ligada à rajada de temporal).
- **INMET ao vivo:** só a última hora fechada de cada estação (chuva, rajada, vento, temperatura, orvalho, pressão). **Campo Mourão não tem estação**: a mais próxima é Nova Tebas, a 61 km.
- **CEMADEN:** só pelo robô, de hora em hora, em 6 municípios (Campo Mourão + os 5 das estações do INMET). Chega no site com 1 a 1,5 h de atraso (hora fechada + rodada do robô). Mede só chuva.
- **Robô** (`previsao.mjs`): grava no `nowcast/*.csv` chovendo, chegada e faixa, fim (sem faixa), chance em 60 min e velocidade. Não grava raios por ponto nem vento ou temperatura do INMET.

### Item por item: dá ou não dá?
| Pedido | Dá? | Com quê | Confiança |
|---|---|---|---|
| **Lado de onde vem e velocidade** | **Sim, já** | Campo de movimento do radar no ponto. Só falar a direção se os 4 campos concordarem (±30°); senão, não fala. | Alta (é medição) |
| **Força da chuva que chega** | **Sim, já** | dBZ máximo nos 20–30 min depois da chegada, em palavras: fraca / moderada / forte / muito forte (granizo possível ≥55 dBZ). | Alta na 1ª hora |
| **"Piora, depois melhora, depois para" (sequência da intensidade)** | **Sim, já** | Série do radar no ponto, mas com a **mediana dos 36 cenários** (uma trajetória só dá "dentes" falsos). Até ~90 min. | Boa até 1 h; depois só tendência (o radar não vê chuva nascendo nem morrendo) |
| **"Com trovoadas / raios"** | **Sim, com o robô** | Raios do GLM nos últimos 15 min dentro da chuva que vem para cá (a ≤10 km dos pixels ≥35 dBZ que os cenários trazem até o ponto em 2 h). Sem raios, mas com topo ≤ −50 °C e ≥3 modelos com trovoada: "pode ter trovoadas" (mais fraco). | Alta com raios; média sem |
| **"Chega com vento forte"** | **Só com evidência** | Mostrar só se: (a) uma estação do INMET por onde a chuva passou na última hora mediu rajada ≥50 km/h com chuva; ou (b) eco ≥50 dBZ em linha organizada **e** modelos com rajada ≥50 km/h. Não dá para prometer "o vento vem X min antes da chuva": isso é física geral da frente de rajada, não medido aqui. | Média. **Em Campo Mourão não há anemômetro** para conferir; só nos 5 pontos com estação do INMET. |
| **Chuva medida nas cidades por onde passou** | **Em parte** | INMET ao vivo (última hora; estações a 60–150 km): sim, já. CEMADEN: só pelo robô, horário, com atraso de 1–1,5 h, em 6 municípios; para servir de "cidade por onde passou" o robô precisaria pedir mais municípios no caminho (12 pedidos/min permite ~20–30) e publicar um resumo recente. | Boa como confirmação; ruim como aviso (chega tarde) |
| **"Depois esfria"** | **Sim, pelos modelos** | Mediana da temperatura dos modelos: só falar se ≥2/3 dos modelos concordam numa queda ≥4 °C em até 6 h. | Média |
| **Nuvem de tempestade (cumulonimbus)** | **Sim, com o robô** | Raio do GLM é prova de cumulonimbus. Sem raios: topo ≤ −50 °C e eco ≥45 dBZ. | Alta (é observação) |
| **Linha de instabilidade / linha de temporais** | **Sim (código novo)** | Forma do eco no radar: bloco contínuo ≥35 dBZ com ≥100 km de comprimento e ≥3 vezes mais comprido que largo. Senão: "pancadas espalhadas" (células pequenas separadas) ou "chuva contínua em área grande" (muito ≥20 dBZ, pouco ≥40). | Alta como **descrição do que o radar mostra**; o placar não tem "verdade" de tipo, mas usa o tipo para separar os erros |
| **Frente fria** | **Talvez, pelos modelos** | Pedir `wind_direction_10m` e `pressure_msl` ao Open-Meteo. Regra: ≥2/3 dos modelos com queda ≥5 °C de temperatura **e** ≥4 °C de ponto de orvalho em 12 h, vento virando para S/SE/SO e pressão subindo; mais chuva em área grande no radar. Escrever "frente fria, segundo os modelos". | Média; conferir a queda de temperatura nas estações do INMET |
| **ZCAS, cavado, jato, ciclone** | **Não** | Precisa de campos em mapa (não temos) e análise de meteorologista. Não vale. | — |
| **Há quantos minutos chove** | **Sim, já** | Quadros dos últimos ~2 h no ponto (≥20 dBZ a ~2 km), aceitando 1 quadro falho. Mais de 2 h: "há mais de 2 horas". Junto, os mm estimados pelo radar ("~8 mm até agora, estimativa"). | Alta no tempo; mm com erro de até ×2 (Fase 3 corrige com pluviômetro) |
| **Vento agora** | **Não dá medir em Campo Mourão** | Não há anemômetro na cidade. Dá para mostrar: a estação do INMET mais próxima (nome, distância, hora) e a estimativa dos modelos (vento médio e rajada), escrito como estimativa. Modelo não vê a rajada de um temporal. | Baixa; deixar claro |
| **Gráfico do que vem** | **Sim, já** | Barras de 5 em 5 min (mm/h, mediana dos cenários) até o fim + 15 min (máx. 2 h), cor pela intensidade, e a parte depois de 1 h mais clara ("menos certeza"). | Boa na 1ª hora |
| **Quanto falta para acabar** | **Sim, com mudança** | Fazer o fim igual à chegada: 36 cenários, mediana e faixa 10–90%; só dar horário se ≥50% dos cenários acabam em 3 h; senão "deve continuar por mais de 3 horas". | Boa (o robô confere a faixa, como na chegada) |

### Como eu faria
- **Um arquivo novo, `narrativa.js`, usado pelo site e pelo robô** (como o `combina.js`). Ele recebe radar, raios, satélite, modelos e estações e devolve uma lista de frases. Cada frase tem: `id` (ex. `vem-de`, `forca`, `raios`, `rajada`, `fim`, `tipo-linha`), texto para leigo, **regra com limiar escrita no código**, de onde veio cada dado e o grau ("medido agora", "previsto pelo radar", "segundo os modelos"). Sem dado ou com dados discordando, a frase não sai.
- **Resumo** = 2 a 4 frases curtas em ordem de tempo ("A chuva vem do oeste, a ~35 km/h. Chega por volta das 14:20 (entre 14:05 e 14:40), moderada, e piora por uns 20 min. Há raios nessa chuva. Deve passar por volta das 15:30."). O gráfico fica logo abaixo. Números técnicos (dBZ, cenários) só no "Agora em detalhe".
- **`como.js`** ganha um item por frase com a regra, os números de agora e o acerto medido.

### Como manter a precisão (o mais importante)
1. **Cada frase é uma regra com limiar**, não um texto livre. Se a regra não fecha, não mostra (regra do Pedro).
2. **Toda frase de previsão vai para o placar.** O robô roda o mesmo `narrativa.js` e grava o que o resumo disse em cada ponto. O `verifica.py` confere:
   - **fim:** dentro da faixa? (meta ~80%, igual à chegada);
   - **força na chegada:** a classe prevista bate com o radar dos 30 min seguintes?
   - **"com raios":** houve raio do GLM a ≤10 km do ponto durante a chuva? Para isso o robô passa a gravar raios por ponto na branch `dados`, porque a `produtos` não guarda histórico.
   - **"vento forte":** rajada ≥50 km/h na estação do INMET daquela hora. Só nos 5 pontos com estação, porque Campo Mourão não tem anemômetro. O robô passa a gravar rajada e temperatura do INMET.
   - **"esfria":** queda de temperatura nas estações.
3. **Desliga sozinho o que erra.** O placar publica o acerto por tipo de frase. Com ≥20 casos e acerto abaixo do mínimo (ex. 60%), o site para de mostrar aquele tipo de frase até melhorar. O item do `como.js` diz "esta frase acertou X de Y vezes".
4. **Descrição ≠ previsão.** "O radar mostra uma linha de temporais a 80 km" é observação (confiável). "Vai chegar com vento forte" é previsão: precisa de evidência e vai para o placar.

### Veredito
Vale fazer, nesta ordem:
- **Etapa 1 (já dá, alta confiança):** frase de lado, velocidade e força; "chovendo há X min" com mm; gráfico; fim com faixa (cenários), que o robô grava e confere.
- **Etapa 2:** sequência com raios e estações por onde a chuva passou; "nuvem de tempestade"; "linha de temporais" pela forma do eco. O robô grava raios por ponto.
- **Etapa 3:** frente fria e "esfria" pelos modelos (pedir direção do vento e pressão); "vento forte" só com evidência. O robô grava vento e temperatura do INMET; placar por tipo de frase, com desligamento automático.
- **Etapa 4:** CEMADEN nas cidades do caminho (mais municípios no robô e resumo recente para o site).

**Esperar o OK do Pedro** para implementar.

### ✅ Etapa 1 feita (02/12, OK do Pedro)
- Resumo: "Chuva em cerca de X" / "Chovendo agora" + frases: força ("Deve vir chuva moderada, com momentos de chuva forte"), "Começou há cerca de 35 min (às 11:10); ~6 mm até agora (estimativa do radar)", "Deve piorar… por volta das" / "Deve ir enfraquecendo", "A chuva vem do oeste, andando a ~30 km/h" (só se os 4 campos concordam ±30°), e "Deve parar por volta das 12:50 (entre 12:20 e 14:00)".
- Gráfico da força da chuva no ponto: 1 h medida + 2 h previstas (mediana dos 36 cenários), mais claro depois de 1 h.
- Achado no teste: o fim antigo (18 dBZ) dizia "para às 13:30" com o gráfico (≥20 dBZ) já seco às 12:50, por causa de um rabo de 18–19 dBZ. O fim novo usa 20 dBZ, igual a "chovendo" e ao gráfico. Também: a mediana passo a passo suaviza o pico (gráfico "moderada", pico dos cenários "forte"); a frase agora diz as duas coisas.
- Robô grava fim e força dos cenários; placar confere (fim dentro da faixa, erro e viés; "mais de 3 h"; força: classe certa e "até uma classe").

### ✅ Etapa 2 feita (02/12, no branch `claude/resumo-etapa2-*`, esperando o OK do Pedro para a main)
- **Origem da chuva** (`nowcast.js`): em vez de olhar só o ponto, o site acha onde está AGORA a chuva que vai passar aqui (pixels ≥20 dBZ das posições dos 36 cenários nos 30 min depois da chegada, ou na próxima 1 h se já chove). Raios, topo da nuvem e forma do eco são procurados ali.
- **Frases novas** (`narrativa.js`, mesmo código no site e no robô): "Esta chuva tem raios (nuvem de tempestade): 24 raios nos últimos 15 minutos"; "Vem chuva de nuvem de tempestade (cumulonimbus)" (topo ≤ −50 °C + eco ≥45 dBZ, sem raios); "No radar, ela é uma linha de temporais, com ~160 km de comprimento" / "chuva contínua numa área grande" / "pancadas de chuva espalhadas…"; "Por onde essa chuva passou, entre 17:00 e 18:00: Goioerê mediu 12 mm, com rajada de 61 km/h" (exemplo do formato: a regra foi testada com estações de teste, porque nenhuma estação real estava no rastro de uma chuva naquela hora).
- **Testado ao vivo em 02/12 à noite** (Paraná seco; temporais em MS, SP, MG e RJ): linha de núcleos de 55 dBZ em MS (155 × 46 km) → "linha de temporais" com 24 raios; célula isolada em MS (19 × 9 km, 141 raios) → "pancadas" com raios; área de chuva fraca em SP (cobertura 72%, nada ≥40) → "área grande", sem raios; área grande com núcleos fortes no RJ (cobertura 93%, 6,5% ≥40 dBZ) → sem classe (ficou de fora de propósito). Achado: uma faixa de 35–44 dBZ no meio de chuva espalhada saía como "faixa organizada"; agora "área" vem antes de "faixa" (só a linha de temporais, com 45 dBZ, passa na frente).
- **Placar:** o robô grava `diz_raios`/`raios_origem`/`tipo` e confere "tem raios" contra os raios do GLM a ≤15 km do ponto (blocos de 5 min com ≥10 arquivos do GLM, ≥80% da janela). Ainda sem casos: o Paraná estava seco e a cópia dos raios para a `dados` só começa quando o branch for para a main.
- **O que não foi feito (fica para a Etapa 3):** "chega com vento forte" (precisa de estação no caminho com rajada e dos modelos); "depois esfria"; desligar sozinho a frase que erra.

---

## 02/12/2026 (11h) — "Chuva em 105 min, depois 127… Quero que acerte. Dá para usar o vento, a chuva nas cidades de onde ela vem, pluviômetros?"

### O que o Pedro pediu
A chegada da chuva muda a cada atualização (105 → 127 min) e ele quer que ela acerte. Perguntou se dá para juntar mais dados: ver de que lado está o vento, a força da chuva nas cidades de onde ela vem, pluviômetros dessas cidades, se o vento está mandando a chuva para cá. "Estuda como meteorologista, vê nas entrelinhas", e avaliar se é possível. Disse também que o GitHub não deve dar conta do agendamento e que vai deixar um computador ligado rodando o robô depois.

### Por que a chegada pulava (medido)
Replay dos últimos 8 quadros do RainViewer para Campo Mourão (09h40–10h50): a chegada saiu **12:05, —, 13:00, 12:10, 12:30, 12:20, 12:50, 12:05**. Causas:
1. O movimento vinha de **um par de quadros só** (agora × 30 min atrás) e o casamento de blocos era em pixel inteiro: 1 px = 2,2 km, então em 30 min cada pixel de erro vale ±4,5 km/h. A direção alternava L/NE de um quadro para o outro.
2. A chegada era **uma trajetória só**: a 50–60 km, um erro de 10° ou de 3 km/h muda a hora em 15–25 min, ou faz a chuva "passar do lado".

### O que foi feito ✅
- Movimento = média de 4 campos (agora × 20, 30 e 40 min atrás; quadro anterior × 30 min antes dele), com refinamento **subpixel** e penalidade por velocidade (não por deslocamento). Busca grossa → fina e cache por par de quadros: o custo ficou igual ao de antes (~0,65 s).
- Chegada = **36 cenários** (4 campos × velocidade ×0,85/1/1,15 × direção −15°/0/+15°): mostra a mediana e a faixa de 10% a 90% ("por volta das 12:20, entre 12:00 e 12:40"), e só dá horário se a maioria dos cenários trouxer chuva em 3 h; senão, "talvez chegue (X% dos cenários)".
- Minutos arredondados (5 min até 1 h, 10 min depois): "em cerca de 1h10" em vez de "em 73 minutos".
- Mesmo replay com o método novo: **12:20, 12:20, 12:35, 12:35, 12:25, 12:20, 12:30, 12:20** (faixa típica de 40–50 min). A conferência com a hora em que a chuva chegou de verdade ficou rodando.
- Pluviômetros do CEMADEN: controle de qualidade "travado em zero" (`pluviometros_suspeitos` em `robo/observacoes.py`). Achou o `64671850` em Campo Mourão; a hora 04–05 h passou de 14,8 para 18,4 mm.

### Dá para ficar "perfeito"? (o limite honesto)
- O radar só mostra chuva que **já existe**. Pancada de verão nasce e morre em 30–60 min; empurrar o radar perde a maior parte do acerto depois de 1–2 h nesse tipo de chuva. Em frente fria ou linha de instabilidade, errar ±10–15 min a 1 h é possível; em pancadas espalhadas, a pergunta "vai chover aqui?" é incerta por natureza. Por isso a resposta certa é **horário + faixa + chance**, não um minuto exato.
- O que dá para melhorar de verdade é: (1) faixa bem calibrada (quando o site diz "entre 12:00 e 12:40", a chuva tem de chegar nessa faixa ~8 em cada 10 vezes); (2) prever nascimento e morte da chuva; (3) acertar os milímetros.

### Cada ideia do Pedro, avaliada
| Ideia | Vale? | Por quê / como |
|---|---|---|
| **Ver de que lado está o vento** | Em parte | O movimento medido no radar **já é** a direção real da chuva, melhor que o vento de qualquer modelo. O vento dos modelos (700–500 hPa, o "vento que empurra as nuvens") serve: (a) quando há pouca chuva para medir o movimento (hoje aí o site não dá chegada nenhuma); (b) em **linhas de tempestade**, que andam para onde nascem células novas e não só com o vento (vetores de Corfidi: o desvio pode ser de 30–60°). O perfil do GFS já está carregado no site. Fazer: vento de 700 hPa como reserva + Corfidi como mais um cenário. |
| **Força da chuva nas cidades de onde ela vem (pluviômetros)** | Sim, para os **milímetros** | Para o horário, o radar (a cada 10 min, 1 km) é muito melhor que pluviômetro (um ponto, dado atrasado). Mas pluviômetro × radar nas cidades onde está chovendo dá o **fator de correção** da conversão dBZ → mm/h (padrão em serviços meteorológicos), e confirma que o eco chega ao chão. Limite: CEMADEN só pelo robô (senha não pode ir para o site; 12 pedidos/min). Depende do computador ligado. |
| **A chuva lá está ficando mais forte ou mais fraca?** | Sim | Já medimos a tendência de cada célula, o resfriamento do topo no satélite e os raios do GLM. Falta usar isso na chegada: célula enfraquecendo → menos cenários "chegam"; topo esfriando/salto de raios → mais. Precisa do placar para calibrar o quanto. |
| **Juntar vários radares** | Já feito | O RainViewer já junta os radares do Brasil (inclusive Simepar). Dado cru do Simepar/DECEA não é público. |
| **pySTEPS (nowcast de verdade, com crescimento/decaimento)** | Sim, no computador | Ensemble de 20+ nowcasts com decaimento por escala → mapas de chance e faixa de chegada melhores. Pesado para celular; certo para o robô no computador a cada 5–10 min. |
| **Ensembles por vizinhança** | Ainda não | Medido hoje (5 pontos a ~25 km): os vizinhos diferem do centro em só 1–5 pontos percentuais (chuva de grande escala). Pode ajudar em pancadas espalhadas; o robô deve gravar as duas versões e o placar decidir. Não ligado no site. |

### Ordem proposta (com o computador ligado)
1. Robô no computador a cada 5–10 min (satélite, raios, placar).
2. Robô grava a faixa de chegada e confere: ajustar o tamanho dos cenários até a faixa conter ~80% das chegadas.
3. Correção radar × pluviômetro (CEMADEN) para os mm.
4. pySTEPS no robô (mapa de chance e chegada) e tendência/satélite/raios entrando nos cenários.
5. Vento de 700 hPa e Corfidi como reserva/cenário extra; ensembles por vizinhança gravados para o placar decidir.

---

## 02/12/2026 — "Não tem modelo do Brasil?"

- **Pergunta:** por que só modelos de fora? Não tem modelo brasileiro?
- **Tem, do INPE/CPTEC, e os dados são abertos** (`dataserver.cptec.inpe.br/dataserver_modelos/`, CORS liberado, aceita pedido de pedaço do arquivo — "Range"). O Open-Meteo não traz nenhum deles; teria que ser o robô baixando direto. Conferido em 02/12/2026:

| Modelo | O que é | Rodadas / passo | Arquivo | Dá para usar? |
|---|---|---|---|---|
| **WRF 7 km** (`wrf/ams_07km/brutos/AAAA/MM/DD/00/`) | Modelo regional para a América do Sul, rodado pelo INPE | Só 00 UTC; arquivo por hora até 180 h; pronto ~05h30 UTC | GRIB2 de ~200 MB por hora, **com `.inv`** (lista de campos com a posição no arquivo: `APCP` acumulado desde o início, `TMP 2 m`, `GUST`, `CAPE`) | **Sim, o mais fácil:** o robô baixa só o pedaço da chuva (poucos MB) de cada hora e guarda a série do ponto. |
| **Eta 8 km** (`eta/ams_08km/brutos/...`) | O modelo regional "clássico" do CPTEC | Só 00 UTC; por hora até ~11 dias; pronto ~06h30 UTC | GRIB2 de ~90 MB por hora; o índice é do GrADS (binário), sem `.inv` | Sim, com mais trabalho (ler os cabeçalhos do GRIB por pedaços). `APCPsfc` existe. |
| **MONAN 10 km** (`monan/10km/brutos/...`) | O modelo global **novo** do INPE, em operação desde set/2026 (núcleo MPAS do NCAR) | 00 e 12 UTC; de 3 em 3 h até 11 dias | NetCDF **global de 5,4 GB por horário** (`rainc` + `rainnc` acumulados) | Difícil: arquivo enorme; só lendo pedaços do NetCDF pela rede. Deixar para depois. |
| BAM | Global antigo do INPE, sendo substituído pelo MONAN | — | última pasta vista: ago/2026 | Não. |

- **Análise — vale a pena?** Vale, mas sem esperar milagre:
  - **A favor:** WRF e Eta têm grade fina (7–8 km, contra 9–25 km dos globais) e são ajustados para a América do Sul; o robô pode **verificar no placar se eles acertam mais em Campo Mourão** — é a única forma honesta de saber.
  - **Contra:** **uma rodada só por dia** (00 UTC), que chega com ~6 h de atraso — de tarde já é uma previsão de 12–18 h atrás; e cada um é **uma simulação só** (não é ensemble), então entra como os outros 10 determinísticos, não na porcentagem de chuva, até o placar mostrar que merece peso.
  - **Como faria:** passo novo no robô (`inpe.py`, 1×/dia ~07 UTC): WRF primeiro, depois Eta; série por hora dos pontos num JSON na branch `produtos` (o site lê de lá) e colunas `wrf_mm`/`eta_mm` nas previsões para o placar verificar.
- **Veredito:** fazer o **WRF** primeiro, depois o **Eta**; MONAN só quando houver recorte menor ou com o servidor próprio. **Esperar o Pedro pedir.**
- Fonte sobre o MONAN: <https://agenciabrasil.ebc.com.br/radioagencia-nacional/inovacao/audio/2026-09/inpe-comeca-operar-modelo-computacional-proprio-de-previsao-do-tempo>

## 02/12/2026 (10h50) — "Como está a precisão hoje?" (o Pedro passou a responsabilidade pela precisão para o Claude)

Diagnóstico conferido às 13:47 UTC:
- **O mais grave: o agendamento do GitHub nunca disparou** (`actions/runs?event=schedule` = 0, mesmo depois de registrar de novo às 10h16). Tudo que existe veio de execuções à mão. Efeitos: satélite e raios do robô parados desde 04:40/04:59 (o site mostra "falhou", 367 min); o placar só tem 4 emissões (04:56, 05:05, 09:59, 10:02 locais). Sem isso resolvido, o painel não aprende nada.
- **Placar (1 dia, 54 casos ponto × hora, 8 com chuva, 1 evento só):** todas as fontes com BSS negativo; o painel acertou 46% de chove/não chove, viu 75% da chuva, mas 82% de alarme falso: deu 75–89% para 09h–13h depois que a chuva da madrugada já tinha passado. O "melhor" foi o GEM determinístico porque nunca previu chuva. Amostra pequena demais para concluir qualquer coisa sobre os modelos.
- **CEMADEN em Campo Mourão:** o `64671850` marcou 0 o dia todo (com 11–20 mm nos outros); a mediana segura, mas com um sensor morto ela puxa para baixo em chuva fraca. Falta um controle de qualidade (descartar sensor que marca 0 quando os vizinhos marcam ≥5 mm no dia).
- Site ao vivo: radar, modelos, sondagem, INMET ok.

Ordem proposta: (1) fazer o robô rodar sozinho; (2) controle de qualidade dos pluviômetros; (3) probabilidade dos ensembles por vizinhança; (4) "nosso radar" com pySTEPS.
Opções para o (1): (a) workflow que roda em laço ~5 h 50 min (produtos a cada 5 min, horário às :17/:47) e se redispara pelo `workflow_dispatch` (o `GITHUB_TOKEN` pode disparar `workflow_dispatch`); não precisa de nada do Pedro; minutos grátis em repo público. (b) serviço externo de cron chamando o `workflow_dispatch` com um token do Pedro. (c) o outro computador do Pedro (já planejado para depois).

## 02/12/2026 — "Não sei o que são esses radares e modelos"

- **Pergunta:** o Pedro não entende o que são os radares, os modelos (ECMWF, GFS, ICON…), os ensembles, o que fazem e de onde vêm. Muita sigla no site sem explicação.
- **Análise:** é um problema real do site, não só dele: o Resumo é para leigos, mas o resto usa siglas cruas (ECMWF, AIFS, GEFS, MOGREPS, dBZ, CAPE…) e a seção "Como calculamos" explica o cálculo, mas não *quem* é cada fonte. Explicado no chat (radar = antena que mede chuva agora; satélite = foto das nuvens de cima; modelo = simulação da atmosfera em supercomputador de um centro meteorológico; ensemble = o mesmo modelo rodado dezenas de vezes com pequenas variações).
- **Ideia (não feita, esperar o Pedro pedir):** um **glossário "Quem é quem"** no site, atrás de clique como o "como calculamos": cada sigla vira link com nome em português, país/instituição, o que mede ou simula, de quanto em quanto tempo atualiza e para que serve no painel. Vale a pena: barato e resolve a confusão.

## 02/12/2026 — Atualização dos dados, servidor próprio e "como calculamos"

- **Com o site aberto** (feito): radar e satélite/raios do robô a cada 1 min; satélite da NASA, INMET e imagens a cada 5 min; modelos, sondagem e placar a cada 15 min. Só redesenha quando chega dado novo.
- **Com o site fechado** só o robô trabalha (placar, pesos e médias são do robô, não do site). Problema em aberto: o agendamento do GitHub não disparou sozinho nenhuma vez em 02/12 (só rodou disparado à mão).
- **Servidor próprio — DEPOIS** (o Pedro pediu para deixar para depois): ele tem **outro computador** (não o Mac) para deixar ligado. Plano: esse computador roda o robô no horário certo (a cada 1–5 min) e faz push para as branches `dados`/`produtos`; o site continua lendo do GitHub; nada de abrir portas para a internet; segredos guardados nesse computador; GitHub Actions fica como reserva. Alternativa sem computador: serviço externo de agendamento chamando o `workflow_dispatch` (precisa de um token do GitHub).
- **"Como calculamos"** (feito): cada número da tela tem um link "como?" que abre a explicação com o método, os números de agora e a confiabilidade (`como.js`).
- **Achado — pesos do placar cedo demais:** com 1 dia (54 horas, 8 com chuva) o robô já publicou pesos; todos os centros tiveram BSS muito negativo, foram para ×0,5 e ficaram em ×0,87 depois do encolhimento — iguais entre si. Efeito: o peso não diferencia ninguém e desliga a verificação de 2 h contra o radar (que diferenciava). **Sugestão:** só publicar pesos com ≥30 horas de chuva em ≥3 dias diferentes. ✅ Feito em 02/12/2026 (`MIN_HORAS_CHUVA`/`MIN_DIAS_CHUVA` em `robo/verifica.py`; horas contadas como ponto × hora).
- **Tempo severo vem de um modelo só (GFS).** Melhoria possível: calcular também com o ECMWF (o site já carrega o perfil dele na sondagem) e mostrar quando os dois concordam.

## 02/12/2026 — Estação Simepar de Campo Mourão, CEMADEN e o projeto "AgroRadar"

- **Estação Simepar Campo Mourão** (`https://www.simepar.br/simepar/dados_estacoes/24075240`): a página traz as últimas 24 h, de hora em hora, com chuva, temperatura, umidade, pressão e vento, embutidas no HTML do gráfico. Em 02/12 marcou 11,2 mm (03–04 h) e 3,0 mm (04–05 h). O radar do robô estimou ~9,3 e ~2,6 mm (média dos quadros num raio de 4 km; no raio de 15 km, ~6,1 e ~3,0): **o radar como verdade está razoável aqui**.
  - **Não dá para o robô ler a página**: o site responde 403 a qualquer acesso que não seja de navegador (Cloudflare) e o `robots.txt` bloqueia robôs. Não vamos driblar isso.
  - **Caminho certo**: o Pedro pedir acesso ao Simepar por e-mail (como estudante da UTFPR, projeto de pesquisa). Se derem uma chave ou link autorizado, entra no `robo/observacoes.py` como verdade principal de Campo Mourão.
  - Onde fica a estação: o mapa da própria página mostra o ponto; não consegui a coordenada exata por programa.
- ✅ **CEMADEN ligado** (02/12/2026): o Pedro fez a conta e salvou os segredos. Campo Mourão tem 4 pluviômetros no CEMADEN, **incluindo a estação do Simepar** (24075240, em −24,073; −52,404, ~3 km a sudoeste do centro) — então a estação do Simepar chega pelo caminho oficial. Conferido: 11,2 mm (06–07 UTC), 3,0 (07–08), 0,2 (09–10), igual ao site do Simepar. Detalhes técnicos no CLAUDE.md.
- (histórico) **CEMADEN**: cadastro em <https://ped.cemaden.gov.br/> → "Clique aqui para criar uma conta". Depois, salvar `CEMADEN_EMAIL` e `CEMADEN_SENHA` como segredos do repositório. Ver no mapa do CEMADEN se há pluviômetro em Campo Mourão. A tela de login do PED tem hCaptcha; falta confirmar se o pedido do token pelo robô (`sgaa.cemaden.gov.br`) funciona sem ele.
- **"AgroRadar"** = pacote R `RedeAgroRadar` (CRAN, 2026). Ele **não** usa as estações: baixa a mesma imagem do mosaico do Simepar que já mostramos (`lb01.simepar.br/riak/pgw-radar/product1.jpeg`) e tira a **média das cores** num círculo em volta de pixels fixos de algumas cidades. É bem mais simples que o nosso nowcast (que converte cada pixel do RainViewer em dBZ) e sofre com o fundo verde do mapa. **Veredito**: não acrescenta precisão; só confirma que a imagem do mosaico pode ser lida. A única ideia aproveitável é usar o mosaico do Simepar como segunda opinião de "está chovendo em cima" quando o RainViewer falhar.

---

## 02/12/2026 — "A análise de Campo Mourão é de outro lugar? E se eu trocar o local (Araçatuba), funciona igual? O robô vai junto?"

### O que o Pedro perguntou
- Se a "verdade" não é um pluviômetro em Campo Mourão, a análise é de outro lugar e fica imprecisa?
- Se escolher outra cidade no site (ex. Araçatuba/SP), funciona certinho? O robô passa a trabalhar para lá, continua em Campo Mourão, ou segue quem está acessando?

### Resposta (conferida no código)
- **A previsão é de Campo Mourão mesmo** (coordenadas da cidade). O que não é "de dentro" da cidade é só a **medição usada para conferir** se choveu: como não há pluviômetro automático lá, o robô usa a chuva que o radar viu num círculo de 15 km em volta da cidade. Os pontos vizinhos (estações do INMET até 150 km, ex. Nova Tebas, Goioerê, Maringá) são conferidos com o pluviômetro de verdade de cada estação.
- **Trocar o local no site: a parte ao vivo funciona em qualquer lugar do Brasil**, porque é calculada no navegador de quem abre — radar, previsão pelo radar, modelos, ensembles, sondagem, avisos e estações do INMET.
- **O robô NÃO segue o visitante.** O site é estático: ninguém avisa o robô do local escolhido. Ele só registra e verifica Campo Mourão + estações até 150 km (`robo/pontos.py`).
- Consequências ao trocar de cidade:
  1. Os **pesos e a calibração aprendidos em Campo Mourão são aplicados na cidade nova** (`Combina.pesoFamilia` não olha o local). Para Araçatuba (clima parecido, ~350 km) é razoável, mas não verificado; para o Nordeste pode ser errado.
  2. O texto "nos últimos 30 dias o painel acertou X%" e a seção Placar falam **de Campo Mourão**, mesmo com outra cidade escolhida — pode enganar.
  3. **Satélite do robô e raios** cobrem só a caixa lat −34…−16, lon −62…−42 (raios com 2° de folga): Sul, SP, MS, sul de MG/GO. Araçatuba está dentro; Alagoas, por ex., fica fora (sem raios e sem "nuvem crescendo" do robô; o satélite da NASA no mapa continua funcionando).

### Análise / o que vale fazer
- **Vale (fácil):** deixar claro no site quando o local escolhido está longe dos pontos do robô ("placar medido em Campo Mourão") e só usar pesos/calibração do robô até uns ~300 km dos pontos verificados; fora disso, voltar ao modo da verificação de 2 h contra o radar.
- **Vale (médio):** lista de cidades fixas no robô (ex. Campo Mourão + Araçatuba + outras que o Pedro usar), cada uma com suas estações vizinhas e seu placar. Custo: mais pedidos à Open-Meteo por hora (cabe no limite grátis para poucas cidades) e mais linhas nos CSV.
- **Não vale:** robô "seguir quem acessa" — exigiria um servidor recebendo os locais dos visitantes (custo, privacidade) e cada local novo começaria do zero no placar.

---

## 02/12/2026 — "Como o site é inteligente? Dá para pôr mais radares e satélites? Dá para fazer nosso próprio radar com dado cru?"

### O que o Pedro perguntou (resumo fiel)
1. O que o site faz para decidir a previsão, o que ele tem de diferente, o que está bom e funcionando.
2. O que pode melhorar para a medição ficar a mais precisa possível.
3. Procurar outros satélites e mais radares para pôr no site.
4. "Aquele lá que é o primeiro desenho" (o mapa de radar/satélite no topo da seção *Radar*): existe coisa melhor para pôr ali?
5. Dá para pegar dados **crus** de satélite e de radar e montar **o nosso próprio desenho** do radar, com as nuvens?
6. Era uma pergunta, não uma ordem: analisar se é bom ou não e anotar aqui.

### 1. O que o painel faz hoje (o que tem de "inteligente")
- **Junta três escalas de tempo**: radar (0–2 h), ensembles de 6 centros (212 membros: ECMWF 51, AIFS 51, GEFS 31, ICON 40, MOGREPS 18, GEM 21) e 10 modelos determinísticos. Quase nenhum site junta isso para um ponto.
- **Nowcast próprio**: lê os pixels do RainViewer, converte cor → dBZ, mede o campo de movimento (casamento de blocos entre agora e 30 min atrás) e empurra a chuva para frente. A chance de chuva é por **vizinhança** e o raio cresce com o prazo (incerteza honesta, não um "sim/não").
- **Passagem radar → modelos** com peso exp(−prazo/120 min): nas primeiras horas manda o radar, depois os ensembles.
- **Aprende sozinho** (robô no GitHub Actions): grava o que cada fonte previu, compara com o que choveu e ajusta o peso de cada família de modelo por prazo e a calibração das próprias porcentagens. Usa o **mesmo código** no site e no robô, então o que é avaliado é exatamente o que aparece na tela.
- **Verificação sem trapaça**: a hora que já estava em andamento quando a previsão saiu não entra; pesos encolhidos para ×1 com poucos casos; calibração só com ≥300 casos e ≥30 horas de chuva.
- **Satélite e raios próprios**: o robô baixa o GOES-19 banda 13 direto da NOAA a cada 10 min (topos de nuvem, "nuvem crescendo rápido") e os raios do GLM.
- **Sondagem completa** (CAPE/CIN, cisalhamento, SRH, SCP, STP…) conferida contra o MetPy, com os ajustes certos para o Hemisfério Sul.
- **Linguagem simples no topo** e detalhe técnico embaixo.

### 2. O que está bom e funcionando (conferido em 02/12/2026)
- Site no ar, robôs rodando (execuções de 02/12 com sucesso), `placar.json` sendo gerado.
- **Mas o placar ainda está vazio**: 0 casos, sem pesos e sem calibração. O robô começou hoje. Até juntar algumas semanas com chuva, o site usa o modo antigo (peso pela verificação das últimas 2 h contra o radar). Isso é esperado, não é defeito.
- Termodinâmica validada, nowcast coerente com o mosaico do Simepar (comparei os dois às 12:10–12:20 UTC: mesma chuva sobre Cascavel/Pato Branco e Londrina).

### 3. Onde o painel perde precisão hoje (do mais importante para o menos)
1. **A "verdade" de Campo Mourão é o próprio radar.** Não há estação automática do INMET na cidade e o CEMADEN ainda não está cadastrado. Então o robô verifica o radar contra o radar. Problemas: a conversão Z = 200·R^1,6 é genérica; o radar de Cascavel está a ~150 km (o feixe passa a ~2–3 km de altura e pode não ver chuva rasa). **Ação**: cadastrar o CEMADEN (já tem código pronto) e, se possível, um **pluviômetro próprio** (automático, com envio pela internet) em Campo Mourão — é a melhoria de maior impacto por real gasto. Com pluviômetros dá para corrigir o viés do radar (fator de correção médio por evento).
2. **Previsão de ponto único nos ensembles.** Cada membro é lido só no ponto exato. Em chuva de verão (pancadas), o modelo acerta a chuva mas erra o lugar por 20–50 km, e o ponto exato dá "seco". **Ação**: pedir à Open-Meteo uma pequena grade em volta (ex. 9 pontos a ~15–20 km; a API aceita listas) e usar a fração de membros com chuva **na vizinhança**. Barato e costuma melhorar muito o Brier em convecção.
3. **O peso radar × modelos é fixo** (exp(−t/120 min)). **Ação**: o robô já grava `painel_wradar`, `pn` e `pe`; dá para ajustar o tempo de 120 min por prazo a partir dos acertos (quando houver casos).
4. **O nowcast não prevê nascimento nem morte da chuva**, só empurra o que já existe. Os sinais que avisam antes (nuvem crescendo no satélite, aumento brusco de raios) aparecem na tela mas **não entram na porcentagem**. **Ação**: (a) trocar/complementar o casamento de blocos por **pySTEPS** no robô (biblioteca aberta, padrão em serviços meteorológicos: fluxo óptico + decaimento por escala + ensemble de nowcasts → probabilidade de verdade); (b) usar "nuvem crescendo a ≤30 km" e "salto de raios" como ajuste da chance na primeira hora, calibrado pelo placar.
5. **Só verifica "choveu ≥0,2 mm na hora".** Não diz se o painel acerta chuva forte. **Ação**: acrescentar limiares de 5 mm/h e 20 mm/dia, e verificar temperatura e rajada (já está nas pendências).
6. **Combinação linear das famílias.** Com algumas semanas de dados, uma regressão logística por prazo (entrada = probabilidade de cada família + nowcast) costuma superar média ponderada + calibração. Fazer só depois de ter ≥1–2 meses de dados.
7. **Cron do GitHub atrasa** (o `*/10` pode virar 15–25 min em horário de pico). Não dá para resolver de graça; só documentar e mostrar a idade do dado no site (já mostra).

### 4. Outras fontes — o que pesquisei e o veredito

| Fonte | O que é | Veredito |
|---|---|---|
| **Radares Simepar** (Cascavel, Teixeira Soares; novo radar banda S chegando) | Os radares que cobrem o PR de verdade | Sem API nem dado cru público. Só a imagem do mosaico (já está em "Mais mapas"). A imagem é 980×672 px (~1,1 km/px), sai a cada 10 min com ~15–20 min de atraso, **mas tem fundo de satélite verde por baixo e só 3 rótulos (fraco/moderado/forte)**: ler pixel → dBZ fica impreciso (verde do radar × verde da vegetação, JPEG). Não vale como dado numérico. Vale pedir ao Simepar acesso a dado (pesquisa/UTFPR) — e-mail institucional ajuda. |
| **Radares DECEA (REDEMET)** | Imagens CAPPI/MAXCAPPI | Continua dependendo da `REDEMET_API_KEY`. Só imagem, e o PR é pouco coberto por eles. Prioridade baixa. |
| **Radares CEMADEN** | Banda S/X, dado cru em formato Rainbow `.vol` | O dado cru existe, mas é **por formulário/e-mail** (Mapa Interativo → Downloads, ou radar@cemaden.gov.br), não em tempo real automático. Serve para estudo, não para o site ao vivo. |
| **RainViewer** (o que já usamos) | Mosaico mundial, inclui os radares do PR | Continua sendo a melhor fonte **ao vivo e de graça** para o mapa. Limites desde 01/2026: zoom 7, paleta fixa, ~100 req/min por IP. Já estamos dentro disso. |
| **GOES-19 L2 no bucket `noaa-goes19`** | Produtos prontos do satélite, de graça, sem conta | **Vale muito.** Além da banda 13 (já usada): `ABI-L2-DSIF` (CAPE/LI/K medidos pelo satélite, a cada 10 min — dá para checar se os modelos estão errando a instabilidade), `ABI-L2-ACHAF` (altura do topo), `ABI-L2-CTPF` (fase do topo: gelo/água), `ABI-L2-TPWF` (água precipitável), `ABI-L2-DMWF` (ventos pelas nuvens), `ABI-L2-CMIPM` (setores de 1 em 1 min, quando a NOAA aponta para a América do Sul — raro). Conferido: todos com arquivos de hoje. |
| **GOES-19 RRQPE** (chuva estimada pelo satélite) | Era a chuva em mm/h a cada 10 min | **Saiu do bucket público em 03/11/2026** (conferido: último arquivo no dia 306). A NOAA aposentou a versão antiga; a nova (Enterprise Rain Rate) só sai pelo sistema PDA, que não é aberto. Não dá para usar. |
| **GSMaP_NOW (JAXA)** | Chuva por satélite, global, atualiza a cada 30 min, quase sem atraso | Bom **tapa-buraco** onde o radar não alcança e para ver chuva chegando de longe. Exige cadastro grátis no FTP da JAXA (segredo no robô). Resolução ~10 km: não substitui radar. |
| **GPM IMERG Early (NASA)** | Chuva por satélite, 30 min, ~4 h de atraso | Não serve para "agora". Serve como **mais uma verdade** na verificação do robô. Exige conta Earthdata (grátis). |
| **MERGE/CPTEC (INPE)** | Chuva horária 10 km = pluviômetros + satélite | Ótimo como verdade para verificação (melhor que satélite sozinho). FTP aberto do INPE; falta confirmar o atraso do horário. |
| **Meteosat (MTG)** | Satélite europeu | Vê o PR de lado (ângulo ruim). GOES-19 é melhor para nós. Não vale. |
| **Blitzortung** | Rede amadora de raios | Termos proíbem redistribuir sem participar da rede. Já temos o GLM. Não vale. |

### 5. "O primeiro desenho" (mapa da seção Radar) — tem coisa melhor?
Para **ao vivo, de graça, sem chave e com leitura de pixel**, não achei nada melhor que o RainViewer para o radar nem que o GOES-19 para o satélite. O mosaico do Simepar é mais "bonito" para o PR mas é uma foto pronta (não dá para animar no mapa, dar zoom ou calcular em cima). A melhoria real não é trocar a fonte, é **desenhar o nosso** (próximo item).

### 6. Dá para montar o nosso próprio radar com dado cru?
**Satélite: sim, totalmente.** O GOES-19 é aberto e cru (o robô já faz isso com a banda 13). Dá para ir além: banda 2 (visível de 0,5 km) de dia, composição "sanduíche" (visível + infravermelho, mostra topos furando a tempestade), fase do topo, e a nossa própria cor real a partir das bandas 1–3.

**Radar cru (volumes): não, para o Paraná, ao vivo.** Simepar e DECEA não publicam; CEMADEN só por pedido. O que existe é o RainViewer em imagem — e nós **já convertemos essa imagem em número (dBZ)**, então na prática já temos uma grade de radar "nossa".

**O que vale fazer (o "nosso radar"):** um produto novo no robô (branch `produtos`, a cada 10 min):
1. Grade de dBZ a partir do RainViewer em zoom 7 (~1,1 km/px, ~16 tiles por quadro, longe do limite).
2. Onde o radar não cobre: chuva estimada pelo infravermelho do GOES (regressão temperatura de topo → chuva, **calibrada contra o próprio radar** onde os dois existem) ou GSMaP_NOW.
3. Raios do GLM por cima.
4. **Nowcast com pySTEPS** (ensemble de ~20 cenários) → mapas de "chance de chuva na próxima 1 h / 2 h" e o futuro animado.
5. Desenhar com **a nossa paleta** (PNG transparente em Web Mercator, igual ao `satelite/ir.png`) e mostrar no mapa no lugar das camadas de projeção atuais.

Vantagens: nowcast mais forte (com crescimento/decaimento e incerteza de verdade), o site fica mais leve (o celular não processa nada, só baixa um PNG), e o placar passa a verificar o nowcast do robô. Custo: 1–2 dias de trabalho; roda em ~1–2 min no Actions (grátis em repo público).

### 7. Ordem sugerida
1. Cadastro CEMADEN + pensar em pluviômetro próprio (a verdade do ponto).
2. Probabilidade dos ensembles por vizinhança (rápido, ganho grande em pancadas).
3. "Nosso radar" no robô com pySTEPS + paleta própria (item 6).
4. Produtos GOES-19 extras (DSIF para instabilidade, CTP/ACHA para o "nuvem crescendo") e satélite/raios entrando na chance da 1ª hora.
5. Verificar limiares de chuva forte, temperatura e rajada.
6. GSMaP_NOW / MERGE como fontes extras (tapa-buraco e verdade).
7. Depois de 1–2 meses de dados: aprender o peso radar × modelos e trocar a combinação por regressão logística.

### Fontes da pesquisa
- RainViewer: <https://www.rainviewer.com/api/transition-faq.html>, <https://rainviewer.com/api.html>
- Aposentadoria do RRQPE: <https://www.nesdis.noaa.gov/news/retirement-of-goes-r-rainfall-ratequantitative-precipitation-estimation-grrqpe>; Enterprise Rain Rate: <https://www.ospo.noaa.gov/products/atmosphere/err/>
- Bucket GOES-19 (listagem conferida em 02/12/2026): <https://noaa-goes19.s3.amazonaws.com/>
- GSMaP_NOW global: <https://www.eorc.jaxa.jp/en/news/2019/nw190701.html>, <https://sharaku.eorc.jaxa.jp/GSMaP/guide.html>
- MERGE/CPTEC: <https://ftp.cptec.inpe.br/modelos/tempo/MERGE/GPM/MERGE_READ-ME.pdf>
- CEMADEN (download de radar): <https://mapainterativo.cemaden.gov.br/arquivos/MapaInterativo.pdf>
- Radares do Simepar: <https://www.parana.pr.gov.br/aen/Noticia/Simepar-completa-33-anos-com-expansao-nos-sistemas-de-monitoramento>
- Radar da Colômbia no AWS (exemplo de país que publica dado cru): <https://registry.opendata.aws/ideam-radares/>
- pySTEPS: <https://pysteps.github.io/>

## 05/12/2026 — "Acho que não tem um pluviômetro em Campo Mourão, que era para ter"

### O que estava errado (medido)
- O site mostrava, quase toda hora, só **1 pluviômetro** em Campo Mourão (o do Simepar, `24075240`); os outros três ficavam "—" ou só com o travado em zero `(x)`. Em 04/12 22h e 23h UTC a hora foi gravada **só com o aparelho suspeito** (0 mm), que entrou como verdade.
- Causa: o robô gravava cada hora uma vez, logo que ela fechava, e nunca mais. Os aparelhos `64670011`, `64671600`, `64671850` são do **setor elétrico** (PCH Mourão I, PCH Salto Natal, CGH Maria Cavaleira), com telemetria da **ANA**; o CEMADEN os repassa aos lotes, horas depois. Quem chegava atrasado ficava de fora para sempre.

### O que foi feito ✅ (4aff93e, c18f0af)
- **ANA como fonte nova** (telemetria pública, sem senha: `telemetriaws1.ana.gov.br/ServiceANA.asmx/DadosHidrometeorologicos`). Os três aparelhos vêm completos, de hora em hora, com ~1 h de atraso. DataHora na hora de Brasília (conferido: 0,4 mm às "02:00" e "03:00" batem com o eco de 42 dBZ do radar às 04:50 UTC e com o Simepar).
- `pontos.py` lista, 1×/dia, as estações da ANA que mandam chuva a ≤15 km de Campo Mourão e ≤10 km das cidades do CEMADEN: **15 estações em 11 pontos**.
- `observacoes.py` regrava a hora (até 12 h depois) quando aparecem mais aparelhos ou valor diferente; hora só com aparelho suspeito não é gravada. Teste em 05/12: Campo Mourão passou de 1 para 3–4 aparelhos em todas as horas das últimas 12.
- Site: tabela com os nomes das estações; frase "por onde essa chuva passou" passa a usar também as cidades com pluviômetro (a1de160).

### O "pluviômetro que era para ter"
- A lista da ANA tem a estação **02452007 "CAMPO MOURÃO"** do IAT-PR a 1,6 km do centro, mas a telemetria não devolve nada: é um **pluviômetro convencional lido à mão às 07h e 17h** (cadastro errado como telemétrica). Os dados saem no SIH-web do IAT (`sih-web.aguasparana.pr.gov.br`, só HTTP, POST de formulário) com **~5 semanas de atraso**; na ANA (HidroSerieHistorica) até dez/2025. Não serve para conferir hora a hora. O Hidroinfo do IAT (ArcGIS) só tem total semanal e nenhuma estação em Campo Mourão. Simepar: 403 para robôs, sem dado aberto. HidroWebService REST da ANA exige cadastro com CPF (e-mail para hidro@ana.gov.br) e não traz nada novo. UTFPR, IDR-Paraná, Climatempo, Copel, Weather Underground: sem dado horário aberto (pesquisa de 05/12).
- Mais um aparelho de PCH pela ANA: **64672100 CGH Ouro Branco** (16,4 km); o raio de Campo Mourão foi para 17 km para pegá-lo.
- O 64671850 (CGH Maria Cavaleira) segue fora da mediana por "travado em zero" (2+ horas com 0 quando os outros marcaram ≥2 mm em 14 dias). Se a ANA mostrar que ele marca chuva, o controle libera sozinho.

### Ideias que ficam
- A ANA tem 5.527 estações telemétricas; perto dos pontos do robô só 43, das quais 15 mandam chuva. Dá para criar **pontos novos só de ANA** (cidades sem CEMADEN) para o placar ter mais horas de chuva; custa pedidos ao Open-Meteo (cada ponto conta). Vale quando o placar precisar de mais casos.
- A resolução de 1 h da ANA não serve para a chegada no chão (o `pluvio/` continua só com o CEMADEN, de 10 em 10 min).

## 05/12/2026 — Etapa 3 do Resumo ("frente fria chegando", "depois esfria"): testada e adiada
- Teste: 60 dias (05/10–05/12) de ECMWF, GFS e ICON em Campo Mourão (`wind_direction_10m`, `pressure_msl`, `dew_point_2m`), procurando vento de norte virando para sul e ficando sul ≥6 h, com pressão subindo ≥2 hPa e ponto de orvalho caindo ≥3 °C nas 6–12 h seguintes.
- Resultado: **nenhum caso** nos três modelos. Afrouxando (só a virada do vento), 7 casos no ECMWF, todos entre 15h e 17h (vento de tarde/convecção), com pressão subindo 0–1,8 hPa e orvalho caindo 0–2,8 °C — sinais do tamanho do ciclo diário (a maré de pressão sozinha faz ~1,5–2 hPa).
- Conclusão: na primavera/verão, no norte do Paraná, as frentes chegam fracas e a regra só daria alarme falso. **Calibrar no inverno** (maio–agosto), com o INMET conferindo (direção do vento e temperatura em `obs_tempo/`; falta gravar a direção). Não vale pôr no site antes disso.

## 05/12/2026 — C2: chance de "chuva sem aviso" (análise dos sinais C1)
- Amostra: só a noite de 05/12 (sinais C1 existem desde a madrugada de 05/12): 159 casos "sem aviso" (não chovia e sem chegada em ≤60 min), 5 emissões com desfecho; choveu em 34% (radar), 25% (pluviômetro a ≤5 km) e 31% (hora no pluviômetro/INMET). Nesses casos o `painel_j1` (chance da 1ª hora do topo) dava **2%** em média.
- Sinais: o que separa é **eco perto** — `eco_fraco20` ≥ 0,2 (AUC 0,77–0,83; lift ×4,5–8,6), `eco_chuva20` > 0, `eco_dfraco`/`eco_dchuva` crescendo. Satélite (`cresc30`) só ajuda junto com eco crescendo. `topo_min` muda de sinal entre réguas (efeito de região: não usar). Células, raios e topos ≤ −65 °C: sem nenhum caso (noite estratiforme, nenhum raio a ≤30 km nos 40 pontos em 02–05/12).
- Regra v0 (`Nowcast.pNasce`): 7% / 25% / 33% / 60% (ver CLAUDE.md, Métodos). Confiabilidade na amostra: 4% / 22% / 35% / 52%. Logística: z = −2,32 + 2,95·fraco20 + 0,90·chuva20 + 0,28·min(cresc30, 3). Deixando uma emissão ou um ponto de fora: BSS +0,14 a +0,24. Combinada com o j1: BSS +0,47 contra o j1 (39 casos).
- Avisos (p ≥ 0,5): chuva sem aviso cai pela metade (27 → 13 no pluviômetro); a FAR quase não muda (0,43 → 0,45), mas o número de alarmes falsos dobra (9 → 21). **Critério do aceite: a FAR**, não a contagem.
- Ressalvas: é mais "chuva espalhada perto que a advecção não pegou" do que chuva nascendo; os coeficientes são de chuva fraca estratiforme — numa tarde convectiva podem mudar. Esperar ≥3 dias com chuva sem aviso e validar deixando um dia de fora antes de ligar no site.

## 05/12/2026 — Conferências da noite (coordenador)
- **Raios zerados no placar não são defeito:** em 02–05/12 todos os raios do GLM perto do Brasil estavam em MG/GO; nenhum a ≤30 km dos 40 pontos. O `raios_pontos.csv` grava zero certo.
- **Satélite "quente" (+55 °C) às 06:00 UTC:** o GIBS mandou um quadro todo preto; preto puro não está na paleta e virava o tom mais perto (+55 °C). Agora o `nowcast.js` trata (0,0,0) como sem dado e, com mais da metade do quadro assim, recua 10 min. O descarte de núcleos com Δ > 40 °C (`satLimpo` no `app.js`) fica como segunda proteção.
- **Cron do GitHub:** continua quase sem disparar; quem roda o robô é o disparador do Mac. Sem o Mac ligado na tomada, o placar para.

## 05/12/2026 — Fase 3: milímetros do radar × pluviômetros (primeira olhada)
Pares ponto × hora em 02–05/12 (dados do robô: `radar/*.csv` × `obs/*.csv`, última linha de cada hora; "molhado" = ≥0,2 mm nos dois). Soma dos pluviômetros ÷ soma do radar (G/R) e erro médio absoluto (MAE, horas com chuva em pelo menos um):

| Conta do radar | casos | G/R | 02/12 (temporais) | 03/12 | 05/12 (chuva fraca contínua) | MAE |
|---|---|---|---|---|---|---|
| média a ~4 km, Z = 200R^1,6 (a de hoje, `mm_h_4km`) | 81 | 1,99 | 2,67 | 0,43 | 0,84 | 1,39 mm |
| máximo a ~4 km, Z = 200R^1,6 | 89 | 1,08 | 1,37 | 0,12 | 0,57 | 1,19 mm |
| máximo a ~4 km, Z = 300R^1,4 (WSR-88D) | 87 | 1,05 | 1,24 | 0,12 | 0,67 | 1,28 mm |

- A média num disco de ~4 km **dilui os núcleos dos temporais** (02/12: o radar deu 37% do que caiu). O máximo no disco quase acerta o total, mas exagera a chuva fraca (05/12: 0,57).
- O fator muda muito de um dia para outro (0,4 a 2,7): **um fator fixo não serve**. O que a literatura usa (ajuste radar × pluviômetro "mean field bias") é um fator recente, de poucas horas, só com chuva em vários pluviômetros — aqui seria: nas últimas 3–6 h, soma dos pluviômetros ÷ soma do radar nos pontos onde os dois mediram, encolhido para 1 com poucos pares.
- Só 3 dias com chuva (um deles quase nada). **Próximo passo** (depois do D e do C3): o robô gravar em sombra, no `radar/*.csv`, o mm/h pelo máximo e o fator recente; o placar compara MAE das três contas. Só trocar a estimativa do site ("~0,5 mm até agora") com ≥10 dias de chuva. Script da análise: refazer com `radar` × `obs` como acima (não versionado).
## 05/12/2026 — D: combinação da chance hora a hora (D1 e D2 em sombra)
- Gravado em sombra pelo robô (`Combina.variantes`, site sem mudança): a chance do radar e a média dos ensembles antes da mistura (`radar_p`, `mix_ens_p`), D1 (peso do radar aprendido por prazo, `combinacao.w_radar`) e D2 (só as 3 melhores famílias da banda). Tudo antes da calibração: a tabela foi ajustada no `painel_pb` e precisa ser refeita para a combinação nova.
- Retro D2 nos CSVs de 02–05/12 (30 dias de janela, 4 dias com chuva; ranking e pesos do placar atual, **dentro da amostra**):

| Banda | 2 melhores | 3 melhores | `painel_pb` | `painel_p` (site) | melhor família |
|---|---|---|---|---|---|
| 0–6 h (4.247 casos, 98 h com chuva) | **0,42** (AIFS+UKMO) | 0,39 (+GEM) | 0,32 | 0,21 | AIFS 0,26 |
| 6–12 h (4.181, 94 h) | **0,40** (AIFS+UKMO) | 0,37 (+ECMWF) | 0,14 | 0,14 | AIFS 0,30 |
| 12–24 h (2.374, 74 h) | 0,38 (AIFS+ECMWF) | **0,41** (+UKMO) | 0,23 | 0,26 | AIFS 0,30 |

- Leitura: tirar ICON e GFS (BSS −0,9 a −1,9 e −0,3 a −0,6) pesa mais do que qualquer ajuste de peso — os pesos atuais só vão até ×0,5, e com 6 famílias as duas ruins ainda puxam a média. Mas o ranking saiu dos mesmos dias em que é medido e são só 4 dias de chuva (um evento grande domina): por isso só sombra. Em 0–6 h a calibração está piorando o painel (0,32 → 0,21); o `calibracao.efeito` deve desligá-la quando juntar ≥10 horas com chuva em ≥3 dias calibrados.
- D1: o peso do radar (e^(−t/120): ~0,85 / 0,5 / 0,3 / 0,2 nos prazos 1–4) não tem como ser medido nos CSVs antigos (falta a chance do radar separada). Começa a aprender com o `radar_p` gravado; o prazo 1 quase sempre é a hora em andamento (fora do placar), então o que conta é 2–4 h.


## 05/12/2026 (manhã) — primeiros números em produção dos testes em sombra
- **C2 (chuva nascendo), placar das 12h23 UTC:** 150 casos sem aviso do radar, choveu em 10 (radar), 1 dia. A chance atual (`p60`) teve BSS +0,11; a regra `p_nasce` −0,11 (7 avisos, 5 falsos) e a logística −0,18. Na noite que gerou a regra ela ganhava (+0,23): é o risco de tirar regra de uma noite só. Continua em sombra; o aceite pede ≥3 dias. Se seguir negativa depois de 3 dias, refazer a regra com todos os dias (ou largar).
- **Chegada em sombra (B1):** 11 rodadas, 38–41 chegadas conferidas no radar por variante. Ainda 1 dia.
- **Calibração:** nos casos reais com ela ligada (`efeito`), 0–6 h piorou (BSS 0,42 → 0,32; 954 casos, 1 dia) e 6–12 h melhorou (0,34 → 0,46). A regra do `bandas_off` (≥3 dias) desliga 0–6 h sozinha se continuar assim. O retro D2 (agente da frente D) também mostrou a calibração tirando nota em 0–6 h.

- **Fase 3 conferida no placar (05/12, `radar_mm`):** nas mesmas 274 horas (02–05/12), erro médio por hora: conta do site 0,79 mm, máximo a ~4 km 1,04, **média × fator das 6 h anteriores 0,69**. O fator recente ganha porque acompanha o tipo de chuva do dia sem saber qual é. Falta: ≥10 dias de chuva (inclusive temporais) para ligar no "~X mm até agora" do site.
- **Chegada que aprende (B1 passo 3), conferida fora da amostra (05/12):** aprendendo por faixa de prazo um fator de tempo (mediana de real ÷ previsto) e um de largura da faixa e testando cada dia com os fatores dos outros, nada melhorou (0–30 min: 83% → 76% na faixa; 30–60: 61% → 58%; 60–120: 49% → 42%; 120–180: 17% → 17%; erro mediano quase igual). O viés muda de sinal entre dias (temporais de 02/12 chegaram antes; chuva fraca de 05/12, depois). Um fator único por prazo não serve; se for retomar, separar por velocidade/tipo (`por_velocidade` e `tipo` já gravados).
- **"Pode chegar chuva, mas sem certeza" (05/12, ligado no site):** nas rodadas sem horário de chegada (menos da metade dos 36 cenários), quando ≥5% dos cenários traziam chuva, choveu em até 2 h em 48 de 91 casos (53%, 4 dias); com nenhum cenário, 2%. O Resumo ficava calado nesses casos (só o detalhe técnico dizia "talvez chegue"). Agora há uma frase com o horário mediano e a fração de simulações, e ela cita a frequência do placar (`nowcast.talvez`) com ≥30 casos em ≥3 dias. Se a frequência cair muito (ex. <25%), subir o `talvezMin` ou tirar a frase.
- **Vento de 700 hPa como movimento de reserva (Fase 2):** não vale agora. Em 02–05/12, rodadas sem movimento medido em que choveu em até 2 h: 4 (de 432). O buraco está na chuva que o radar vê andando mas não traz com ≥50% dos cenários (acima).
