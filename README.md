# Tempo Agora

Painel meteorológico ao vivo: radar com projeção (nowcasting), satélite GOES-19, células de tempestade, previsão hora a hora combinando radar e 6 ensembles (212 rodadas), verificação dos modelos, risco de tempo severo, sondagem Skew-T com hodógrafo, avisos e estações do INMET.

Abra pelo GitHub Pages. Para rodar localmente: `python3 -m http.server 8000` e acesse http://localhost:8000.

Local padrão: Campo Mourão/PR. Para outro local, use "Trocar local" ou a URL `?lat=-23.42&lon=-51.93&nome=Maringá`.

Dados: Open-Meteo, RainViewer, NASA GIBS, NOAA, INMET, IBGE, Simepar, Windy.
