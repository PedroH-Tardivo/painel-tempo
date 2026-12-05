# Plano: site mais leve, com a mesma informação

> **Feito em 05/12/2026** (aprovado pelo Pedro com as 3 escolhas recomendadas). Resultado medido no computador: página de ~17.900 px para ~10.600 px com tudo fechado (−41%; a meta de metade não foi atingida porque o radar, os avisos do INMET e as tabelas do andar 4 continuam à vista). Inventário de textos: todos presentes; mudaram só o menu (13 links → 5), a frase repetida das Células (ficou uma) e "Os quadros acima…" (os quadros de risco ficaram em outro andar). Diferenças em relação ao plano: os modelos viraram uma seção do andar 4 (`#modelos`) com a tabela hora a hora fechada; avisos e previsão do INMET lado a lado; "Como calculamos" em 2 colunas no computador; "Fontes" com resumo e a tabela fechada; os andares 3–5 têm ícone em vez de número. **Depois, a pedido do Pedro:** os divisores ficaram só uma linha (sem título, frase nem ícone: "pouco profissional") e o menu usa os nomes das seções (Resumo, Radar, Previsão, Dados técnicos, Placar). Em "Mais mapas", o Simepar e o GOES voltaram a ficar à vista, menores e lado a lado embaixo do Windy (um grande e dois pequenos), com "Ampliar" para qualquer um virar o grande. "Agora em detalhe" voltou para entre o Resumo e o radar (o Pedro gosta dele ali), redesenhado num cartão só.

Pedido do Pedro (05/12/2026): o site tem informação e explicação demais **à vista**. Quem entra só quer saber se vai chover. Nada sai, nada é reescrito: só muda **onde** cada coisa fica e **quando** ela aparece. Quanto mais a pessoa desce, mais específico fica. O radar continua lá em cima, grande.

## 1. Como está hoje (medido no site rodando, computador)

- A página tem **~17.900 px de altura** (umas 30 telas de notebook), 13 seções e 13 links no menu.
- Seções mais compridas: Placar **3.400 px**, Sondagem 2.700, Previsão 1.900, Radar 1.400, Acertos e erros 1.200.
- As explicações aparecem de **4 jeitos diferentes**: caixa "Como interpretar" sempre aberta (7 seções), "Legenda técnica" / "Como ler" recolhidas (~15), links "como?" soltos e a linha "Como cada número é calculado: …" no Resumo. Além disso, várias frases cinzas de descrição abaixo dos títulos.
- Logo abaixo do Resumo vem "Agora em detalhe", que repete a mesma resposta em linguagem técnica **antes** do radar.
- O Resumo termina com 3 linhas de rodapé (confiança, pluviômetros, links "como").
- Há texto repetido no mesmo bloco (ex.: em Células, "Até ~250 km. Chegada estimada…" aparece embaixo do título e de novo na legenda técnica).

## 2. A ideia: um funil em 5 andares

Cada andar tem um divisor visível (título grande + uma frase), para a pessoa saber que dali para baixo é mais detalhe e que pode parar.

```
┌──────────────────────────────────────────────┐
│ 1  VAI CHOVER?                                │  primeira tela do celular
│    veredito · temperatura · conselhos         │
│    frases · gráfico de força · 12 horas       │
│    Confiança alta · Pluviômetros 0 mm   (i)   │  ← rodapé numa linha só
├──────────────────────────────────────────────┤
│ 2  RADAR                                (?)   │  grande, logo em seguida
│    mapa · play · barra de cores               │
│    "Em cima de você": medido e projetado      │
╞══════ Para planejar o dia ═══════════════════╡
│ 3  Previsão hora a hora + janela seca   (?)   │
│    Avisos oficiais e previsão do INMET        │
│    Risco de tempo severo (os 3 quadros)  (?)  │
╞══════ Para quem gosta de meteorologia ═══════╡
│ 4  Agora em detalhe (medidores, chips)  (?)   │
│    Células · Nuvens crescendo           (?)   │
│    Modelos e ensembles                  (?)   │
│    Estações e pluviômetros              (?)   │
│    Parâmetros de tempo severo (tabela)  (?)   │
│    Sondagem (Skew-T e hodógrafo)        (?)   │
│    Mais mapas (Windy, Simepar, GOES)          │
╞══════ Bastidores: o painel confere a si mesmo╡
│ 5  Placar · Acertos e erros                   │
│    Como cada número é calculado · Fontes      │
└──────────────────────────────────────────────┘
```

O que muda de lugar:
- **"Agora em detalhe" desce** para o andar 4. Com isso o radar sobe um degrau e fica colado no Resumo (é o que dá credibilidade e é bonito de ver passando).
- **Avisos do INMET e risco severo sobem** para o andar 3 (interessam a qualquer pessoa planejando o dia); a tabela técnica de parâmetros fica no andar 4.
- **Estações e pluviômetros** ficam no andar 4; o resumo deles já está no andar 1.
- **Placar e Acertos e erros** vão para os bastidores, junto com "Como calculamos" e Fontes.

## 3. Explicações: um botão só, tudo começa fechado

Hoje são 4 formatos. Passa a ser **um**: um botão redondo **?** ao lado do título de cada bloco (e um **(i)** no rodapé do Resumo).

```
Radar, satélite e para onde a chuva vai   (?)
─────────────────────────────────────────────
 clique no (?) abre, logo abaixo do título:
 ┌───────────────────────────────────────────┐
 │ EM PALAVRAS SIMPLES                       │  texto atual do "Como interpretar"
 │ Sua posição está no centro dos anéis…     │
 │                                           │
 │ LEGENDA TÉCNICA                           │  texto atual, letra menor
 │ Relógio branco ou amarelo · Setas · …     │
 │                                           │
 │ Como calculamos →                         │  leva ao item em "Como calculamos"
 └───────────────────────────────────────────┘
```

- **Um clique mostra tudo daquele bloco**; outro clique fecha. Começa fechado.
- **Chave no topo: "Explicações: mostrar todas / esconder"**, lembrada no aparelho, para quem gosta de ler tudo aberto.
- Vão para dentro do **?**: as caixas "Como interpretar", as "Legendas técnicas" e "Como ler", as frases cinzas de descrição embaixo dos títulos e as chaves de cor dos gráficos (a barra de cores do radar **fica à vista**: faz parte do mapa).
- A linha "Como cada número é calculado: chuva agora · frases · …" do Resumo vai para dentro do **(i)** do rodapé, junto com o texto completo de confiança e pluviômetros.
- Os links "como?" ao lado dos números continuam funcionando: abrem o item em "Como calculamos" e qualquer bloco fechado no caminho.
- Texto repetido dentro do mesmo bloco fica uma vez só (é a única coisa que "sai", e não é informação a menos).

## 4. Seções pesadas: o primeiro nível à vista, o segundo fechado

Regra: o que responde à pergunta da seção aparece; tabelas de segundo nível começam fechadas, com uma frase no botão dizendo o que tem dentro.

| Seção | À vista | Fechado (abre com um clique) |
|---|---|---|
| Previsão | gráfico hora a hora, janela seca | "Ver os modelos um a um": quem está acertando hoje, ensembles por centro, cada modelo hora a hora |
| Sondagem | a avaliação em palavras, Skew-T e hodógrafo, escolha de modelo e hora | parâmetros (lista de números), passos "como ler os gráficos" |
| Placar | 3 números grandes: % das horas que acertou, nota da chance do topo, quem acerta mais esta semana | todos os blocos que já existem (janelas, temperatura, rajada, pesos, calibração, nowcast, mm do radar, métodos em teste, erros feios) |
| Acertos e erros | uma frase com o principal número | as tabelas |
| Mais mapas | as abas do Windy | Simepar e GOES (carregam só ao abrir: página mais leve) |

## 5. Visual

- **Divisores de andar**: faixa com título grande, uma frase ("Daqui para baixo: o detalhe técnico, para quem gosta de meteorologia") e respiro maior acima e abaixo.
- **Menu do topo: de 13 para 5 links** (Agora · Radar · Planejar · Meteorologia · Bastidores); no celular cabe sem rolar de lado.
- Cartões com o mesmo estilo em todo o site; título + **?** sempre alinhados do mesmo jeito.
- Menos texto cinza solto no meio da página (vai para o **?**).
- Mantém o que já foi feito de acessibilidade: botões com `aria-expanded`, foco visível, contraste, nada de animação com "menos movimento".

## 6. Como saber que deu certo

- **Inventário de textos**: um script extrai todos os textos de legendas e explicações antes e depois; tem que dar 100% presentes (só a repetição dentro do mesmo bloco pode sumir, listada).
- **Celular (375×812)**: a primeira tela responde "vai chover?" sem rolar e sem nenhuma legenda.
- **Altura da página com tudo fechado**: meta de menos da metade dos 17.900 px de hoje.
- Gráficos (barras da previsão, Skew-T, hodógrafo) desenham certo quando o bloco é aberto (hoje eles medem a largura da caixa; fechada, ela mede 0: redesenhar ao abrir).
- Nenhum erro no console; Safari iOS; `tempo-agora.html` gerado de novo.
- Capturas de antes e depois (celular e computador).

## 7. Ordem de execução (cada passo testado antes do próximo)

0. Backup da `main` (regra dos 3 backups) e inventário de textos "antes".
1. Componente **?** e chave "mostrar todas"; passar todas as legendas para ele (sem mudar a ordem das seções ainda).
2. Reordenar em andares, divisores, menu de 5 links.
3. Resumo enxuto (rodapé numa linha + **(i)**).
4. Segundo nível fechado nas seções pesadas (Previsão, Sondagem, Placar com os 3 números, Acertos, Mais mapas).
5. Acabamento visual; links `#como-` e âncoras abrindo os blocos do caminho; redesenho dos gráficos ao abrir.
6. Gerar `tempo-agora.html`, inventário "depois", capturas, atualizar a ordem das seções no `CLAUDE.md`.

Arquivos: `index.html` (estrutura e CSS), `app.js` (Resumo, Placar, botão **?**, abrir blocos ao seguir link, redesenho), `como.js` (só se precisar no comportamento dos links), `CLAUDE.md`, `tempo-agora.html` (gerado). **O robô não muda.**

## 8. Decisões do Pedro antes de começar

1. "Agora em detalhe" desce para o andar 4 e o radar fica logo depois do Resumo? (recomendado)
2. O **?** abre o simples **e** o técnico juntos (um clique), ou o técnico fica num segundo clique dentro dele? (recomendado: juntos)
3. Placar abrindo com 3 números grandes e o resto fechado? (recomendado)
