#!/bin/bash
# Disparador do robô do painel-tempo (no lugar do agendamento do GitHub, que não dispara).
# Roda a cada 5 min pelo launchd do Mac (ver instalar.sh). Só pede ao GitHub para rodar os workflows:
# o trabalho e os segredos (CEMADEN etc.) ficam no GitHub Actions; nada pesado roda no Mac.
#   - robo-produtos.yml (satélite e raios): toda vez
#   - robo-horario.yml (previsões, observações e placar): se já passaram ≥29 min desde o último
unset GITHUB_TOKEN GH_TOKEN   # o ~/.zshrc do Pedro tem um token velho; o gh usa o login do chaveiro
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
REPO=PedroH-Tardivo/painel-tempo
DIR="$HOME/Library/Application Support/painel-tempo"; mkdir -p "$DIR"
EST="$DIR/ultimo-horario"
log() { echo "$(date '+%Y-%m-%d %H:%M:%S') $*"; }

if gh workflow run robo-produtos.yml -R "$REPO" >/dev/null 2>&1; then log "satélite/raios: disparado"; else log "satélite/raios: FALHOU (sem internet ou gh deslogado?)"; fi

agora=$(date +%s); ult=$(cat "$EST" 2>/dev/null || echo 0)
if [ $((agora - ult)) -ge 1740 ]; then
  if gh workflow run robo-horario.yml -R "$REPO" >/dev/null 2>&1; then echo "$agora" > "$EST"; log "previsões/placar: disparado"; else log "previsões/placar: FALHOU"; fi
fi
