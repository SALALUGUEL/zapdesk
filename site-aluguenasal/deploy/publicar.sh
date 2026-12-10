#!/bin/bash
# =====================================================================
#  Publica o site aluguenasal.com.br no servidor do ZapDesk (VPS Hostinger).
#  Roda NO MAC que tem a chave SSH do servidor.
#
#  Uso (de dentro da pasta site-aluguenasal):
#     bash deploy/publicar.sh diagnostico   mostra como o servidor está (não muda nada)
#     bash deploy/publicar.sh arquivos      só envia/atualiza os arquivos do site
#     bash deploy/publicar.sh fase1         envia os arquivos e liga o site em HTTP (teste antes do DNS)
#     bash deploy/publicar.sh fase2         liga o HTTPS (só depois que o DNS apontar para o servidor)
#     bash deploy/publicar.sh desfazer      volta o Caddyfile anterior
#
#  Para atualizar o site no futuro: edite os arquivos do site e rode "bash deploy/publicar.sh arquivos".
# =====================================================================
set -euo pipefail

MODO="${1:-diagnostico}"
SERVIDOR="${SERVIDOR:-root@189.24.41.14}"
CHAVE="${CHAVE:-$HOME/.ssh/id_ed25519_hostinger}"
DESTINO="/opt/site-sal/html"
PASTA="$(cd "$(dirname "$0")/.." && pwd)"
SSH=(ssh -i "$CHAVE" -o IdentitiesOnly=yes "$SERVIDOR")

[ -f "$CHAVE" ] || { echo "Não achei a chave $CHAVE"; exit 1; }
# Os arquivos do site ficam em html/ (repositório) ou soltos na pasta (Dropbox)
if [ -f "$PASTA/html/index.html" ]; then ORIGEM="$PASTA/html"; else ORIGEM="$PASTA"; fi
[ -f "$ORIGEM/index.html" ] || { echo "Não achei index.html em $PASTA"; exit 1; }

envia_arquivos() {
  local data; data=$(date +%Y%m%d-%H%M%S)
  echo "Guardando cópia do site que está no servidor (/opt/site-sal/backups/html-$data.tgz)..."
  "${SSH[@]}" "mkdir -p /opt/site-sal/backups $DESTINO && tar -czf /opt/site-sal/backups/html-$data.tgz -C /opt/site-sal html"
  echo "Enviando arquivos..."
  rsync -az --delete --exclude .DS_Store --exclude deploy --exclude html --exclude serve.mjs --exclude 'LEIA-ME*' \
        --exclude logo-sal-leao-original.jpg --exclude 'backup-locaweb-*' \
        -e "ssh -i $CHAVE -o IdentitiesOnly=yes" "$ORIGEM/" "$SERVIDOR:$DESTINO/"
  "${SSH[@]}" "chmod -R a+rX $DESTINO"
  echo "Arquivos publicados em $DESTINO."
}

roda_no_servidor() {
  "${SSH[@]}" "bash -s $1" < "$PASTA/deploy/servidor.sh"
}

case "$MODO" in
  diagnostico) roda_no_servidor diagnostico ;;
  arquivos)    envia_arquivos ;;
  fase1)       envia_arquivos; roda_no_servidor fase1; bash "$PASTA/deploy/testar.sh" antes ;;
  fase2)       roda_no_servidor fase2; echo "Aguardando o certificado (até 60 s)..."; sleep 20; bash "$PASTA/deploy/testar.sh" depois ;;
  desfazer)    roda_no_servidor desfazer ;;
  *) echo "Modo desconhecido: $MODO"; exit 1 ;;
esac
