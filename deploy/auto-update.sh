#!/bin/sh
# Roda dentro do serviço "updater": a cada 10 min confere se há versão nova no GitHub e atualiza o ZapDesk.
apk add --no-cache git >/dev/null 2>&1
git config --global --add safe.directory /opt/zapdesk
cd /opt/zapdesk || exit 1
# Confere logo ao ligar (ex.: depois de reiniciar o servidor) e depois a cada 10 min
while true; do
  if git fetch -q origin main 2>/dev/null && [ "$(git rev-parse HEAD)" != "$(git rev-parse origin/main)" ]; then
    echo "$(date) nova versão encontrada, atualizando..."
    git pull -q origin main && { docker compose -p zapdesk up -d --build zapdesk caddy || echo "$(date) ATUALIZAÇÃO NÃO APLICADA (testes ou build falharam) — a versão anterior continua no ar"; }
  fi
  sleep 600
done
