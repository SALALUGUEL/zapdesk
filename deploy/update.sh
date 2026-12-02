#!/bin/bash
# Atualiza o ZapDesk agora e liga a atualização automática diária (4h da manhã).
# Uso no servidor:  cd /opt/zapdesk; git pull; bash deploy/update.sh
cd /opt/zapdesk || exit 1
(crontab -l 2>/dev/null | grep -v zapdesk; echo "0 4 * * * cd /opt/zapdesk && git pull -q && docker compose up -d --build >> /var/log/zapdesk-update.log 2>&1") | crontab -
nohup sh -c "docker compose up -d --build" > /var/log/zapdesk-update.log 2>&1 &
echo ""
echo "OK! Atualizacao iniciada e atualizacao automatica ligada (todo dia as 4h)."
echo "Aguarde uns 3 minutos e abra o ZapDesk. Pode fechar esta tela."
