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
#        bash no-servidor.sh auto          liga a atualização automática do site
#                                          (a cada 10 min confere o GitHub; só publica
#                                          nas janelas 00h–07h, 12h–14h e 18h–24h de Cuiabá)
#        bash no-servidor.sh auto-desligar desliga a atualização automática
#
#  Baixa o pacote do GitHub numa pasta separada (/opt/site-sal/pacote).
#  Não mexe em /opt/zapdesk e não reinicia nenhum contêiner.
# =====================================================================
set -euo pipefail

MODO="${1:-diagnostico}"

# ---- Atualização automática: instala/remove só um arquivo do cron (/etc/cron.d/site-sal).
# Não toca no Caddy, no Docker nem em /opt/zapdesk.
if [ "$MODO" = "auto" ]; then
  mkdir -p /opt/site-sal/backups
  cat > /opt/site-sal/atualizar.sh <<'SCRIPT'
#!/bin/bash
# Atualização automática do site (instalada por no-servidor.sh auto).
set -euo pipefail
RAMO="claude/compassionate-meitner-msxhq6"
REPO="https://github.com/SALALUGUEL/zapdesk.git"
BASE=/opt/site-sal
H=$(TZ=America/Cuiaba date +%-H)
# Janelas de publicação: 00h–07h, 12h–14h, 18h–24h (Cuiabá)
if ! { [ "$H" -lt 7 ] || { [ "$H" -ge 12 ] && [ "$H" -lt 14 ]; } || [ "$H" -ge 18 ]; }; then exit 0; fi
mkdir -p "$BASE/html" "$BASE/backups"
exec 9>"$BASE/.atualizar.lock"; flock -n 9 || exit 0
NOVO=$(timeout 60 git ls-remote "$REPO" "refs/heads/$RAMO" | cut -f1)
[ -n "$NOVO" ] || exit 0
[ "$NOVO" = "$(cat "$BASE/.ultimo-commit" 2>/dev/null || true)" ] && exit 0
TMP="$BASE/pacote.auto"; rm -rf "$TMP"
timeout 300 git clone -q --depth 1 -b "$RAMO" "$REPO" "$TMP"
NOVOHTML="$TMP/site-aluguenasal/html"
if [ ! -f "$NOVOHTML/index.html" ]; then echo "$(TZ=America/Cuiaba date '+%F %T') pacote sem index.html, nada feito"; rm -rf "$TMP"; exit 0; fi
if diff -rq "$NOVOHTML" "$BASE/html" >/dev/null 2>&1; then
  echo "$NOVO" > "$BASE/.ultimo-commit"; rm -rf "$TMP"; exit 0
fi
DATA=$(date +%Y%m%d-%H%M%S)
tar -czf "$BASE/backups/html-$DATA.tgz" -C "$BASE" html
cp -a "$NOVOHTML/." "$BASE/html/"
chmod -R a+rX "$BASE/html"
echo "$NOVO" > "$BASE/.ultimo-commit"
rm -rf "$TMP"
echo "$(TZ=America/Cuiaba date '+%F %T') site atualizado para ${NOVO:0:7} (cópia anterior: backups/html-$DATA.tgz)"
SCRIPT
  chmod 755 /opt/site-sal/atualizar.sh
  echo '*/10 * * * * root /opt/site-sal/atualizar.sh >> /opt/site-sal/atualizar.log 2>&1' > /etc/cron.d/site-sal
  chmod 644 /etc/cron.d/site-sal
  echo "Atualização automática LIGADA."
  echo "  - Confere o GitHub a cada 10 minutos e só publica nas janelas permitidas."
  echo "  - Antes de cada troca guarda uma cópia em /opt/site-sal/backups/."
  echo "  - Histórico: /opt/site-sal/atualizar.log"
  echo "Rodando a primeira verificação agora (se estiver fora da janela, não faz nada)..."
  /opt/site-sal/atualizar.sh >> /opt/site-sal/atualizar.log 2>&1 || true
  tail -3 /opt/site-sal/atualizar.log 2>/dev/null || true
  exit 0
fi
if [ "$MODO" = "auto-desligar" ]; then
  rm -f /etc/cron.d/site-sal
  echo "Atualização automática DESLIGADA (o site continua no ar como está)."
  exit 0
fi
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
