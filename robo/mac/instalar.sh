#!/bin/bash
# Instala o disparador do robô no Mac: roda a cada 5 min, volta sozinho depois de reiniciar (quando você entra na conta).
# Também impede o Mac de dormir enquanto estiver na tomada (caffeinate -s; a tela pode apagar).
# Desinstalar: bash robo/mac/instalar.sh --remover
set -e
DIR="$HOME/Library/Application Support/painel-tempo"; LA="$HOME/Library/LaunchAgents"
P1=com.painel-tempo.disparador; P2=com.painel-tempo.acordado
if [ "$1" = "--remover" ]; then
  for p in $P1 $P2; do launchctl bootout "gui/$(id -u)/$p" 2>/dev/null || true; rm -f "$LA/$p.plist"; done
  echo "Removido. (Os registros ficam em ~/Library/Logs/painel-tempo.log)"; exit 0
fi
mkdir -p "$DIR" "$LA"
cp "$(dirname "$0")/disparar.sh" "$DIR/disparar.sh"; chmod +x "$DIR/disparar.sh"
cat > "$LA/$P1.plist" <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$P1</string>
  <key>ProgramArguments</key><array><string>/bin/bash</string><string>$DIR/disparar.sh</string></array>
  <key>StartInterval</key><integer>300</integer>
  <key>RunAtLoad</key><true/>
  <key>StandardOutPath</key><string>$HOME/Library/Logs/painel-tempo.log</string>
  <key>StandardErrorPath</key><string>$HOME/Library/Logs/painel-tempo.log</string>
</dict></plist>
PL
cat > "$LA/$P2.plist" <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$P2</string>
  <key>ProgramArguments</key><array><string>/usr/bin/caffeinate</string><string>-s</string></array>
  <key>RunAtLoad</key><true/><key>KeepAlive</key><true/>
</dict></plist>
PL
for p in $P1 $P2; do launchctl bootout "gui/$(id -u)/$p" 2>/dev/null || true; launchctl bootstrap "gui/$(id -u)" "$LA/$p.plist"; done
echo "Instalado. Registros: tail -f ~/Library/Logs/painel-tempo.log"
