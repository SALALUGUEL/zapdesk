#!/bin/bash
# =====================================================================
#  Site aluguenasal.com.br: faz tudo DIRETO NO SERVIDOR, sem precisar do Mac.
#  Para usar no terminal do navegador do hPanel (Hostinger › VPS › Terminal).
#
#  Uso:  bash no-servidor.sh diagnostico   só mostra como o servidor está
#        bash no-servidor.sh fase1         backup da Locaweb + publica + liga em HTTP + testa
#        bash no-servidor.sh fase2         liga o HTTPS (depois do DNS) + checklist
#        bash no-servidor.sh arquivos      só atualiza os arquivos do site
#        bash no-servidor.sh desfazer      volta o Caddyfile anterior
#
#  Baixa o pacote do GitHub numa pasta separada (/opt/site-sal/pacote).
#  Não mexe em /opt/zapdesk e não reinicia nenhum contêiner.
# =====================================================================
set -euo pipefail

MODO="${1:-diagnostico}"
RAMO="${RAMO:-claude/compassionate-meitner-msxhq6}"
REPO="https://github.com/SALALUGUEL/zapdesk.git"
BASE=/opt/site-sal
PACOTE="$BASE/pacote"
SITE_DIR="$BASE/html"
DATA=$(date +%Y%m%d-%H%M%S)

echo "Baixando o pacote do site (ramo $RAMO)..."
mkdir -p "$BASE/backups"
rm -rf "$PACOTE.novo"
git clone -q --depth 1 -b "$RAMO" "$REPO" "$PACOTE.novo"
rm -rf "$PACOTE"; mv "$PACOTE.novo" "$PACOTE"
D="$PACOTE/site-aluguenasal"

backup_locaweb() {
  local dest="$BASE/backups/locaweb-$DATA"
  mkdir -p "$dest"
  echo "Backup do site antigo da Locaweb em $dest ..."
  if command -v dig >/dev/null; then
    { for t in A AAAA MX TXT NS CAA; do echo "== @ $t"; dig +short aluguenasal.com.br "$t"; done
      for s in www autodiscover autoconfig mail smtp pop imap webmail _dmarc default._domainkey atendimento novo; do
        echo "== $s"; dig +short "$s.aluguenasal.com.br"; done; } > "$dest/dns-atual.txt" 2>&1
  fi
  ( cd "$dest" && timeout 300 wget -q --mirror --page-requisites --adjust-extension --convert-links --no-parent \
      -e robots=off --wait=0.2 --timeout=20 --tries=2 http://www.aluguenasal.com.br/ ) || true
  echo "Backup: $(du -sh "$dest" | cut -f1)"
}

publica_arquivos() {
  [ -f "$D/html/index.html" ] || { echo "ERRO: pacote sem html/index.html"; exit 1; }
  mkdir -p "$SITE_DIR"
  echo "Cópia do site atual: $BASE/backups/html-$DATA.tgz"
  tar -czf "$BASE/backups/html-$DATA.tgz" -C "$BASE" html
  cp -a "$D/html/." "$SITE_DIR/"
  chmod -R a+rX "$SITE_DIR"
  echo "Arquivos publicados em $SITE_DIR."
}

case "$MODO" in
  diagnostico) bash "$D/deploy/servidor.sh" diagnostico ;;
  arquivos)    publica_arquivos ;;
  fase1)
    backup_locaweb
    bash "$D/deploy/servidor.sh" diagnostico
    publica_arquivos
    bash "$D/deploy/servidor.sh" fase1
    echo; IP=127.0.0.1 bash "$D/deploy/testar.sh" antes || true ;;
  fase2)
    bash "$D/deploy/servidor.sh" fase2
    echo "Aguardando o certificado..."; sleep 30
    bash "$D/deploy/testar.sh" depois || true ;;
  desfazer)    bash "$D/deploy/servidor.sh" desfazer ;;
  *) echo "Modo desconhecido: $MODO"; exit 1 ;;
esac
