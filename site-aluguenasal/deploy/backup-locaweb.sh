#!/bin/bash
# Guarda uma cópia do site ANTIGO (Locaweb) antes da troca do DNS. Roda no Mac.
#   bash deploy/backup-locaweb.sh
# Salva em ./backup-locaweb-AAAAMMDD (páginas, imagens, CSS e JS que o site mostra)
# e também o DNS atual, para referência. Não muda nada em lugar nenhum.
set -euo pipefail
DESTINO="${1:-backup-locaweb-$(date +%Y%m%d)}"
mkdir -p "$DESTINO"
echo "Registrando o DNS atual em $DESTINO/dns-atual.txt..."
{
  for t in A AAAA CNAME MX TXT NS SOA CAA; do echo "== aluguenasal.com.br $t"; dig +short aluguenasal.com.br "$t"; done
  echo "== www CNAME/A"; dig +short www.aluguenasal.com.br
  for s in autodiscover autoconfig mail smtp pop imap webmail ftp _dmarc default._domainkey atendimento novo; do
    echo "== $s.aluguenasal.com.br"; dig +short "$s.aluguenasal.com.br" ANY
  done
} > "$DESTINO/dns-atual.txt" 2>&1
echo "Baixando o site antigo (pode levar alguns minutos)..."
if command -v wget >/dev/null; then
  wget --mirror --page-requisites --adjust-extension --convert-links --no-parent \
       --span-hosts --domains=aluguenasal.com.br,www.aluguenasal.com.br \
       -e robots=off --wait=0.3 -P "$DESTINO" http://www.aluguenasal.com.br/ || true
else
  echo "wget não instalado (instale com: brew install wget). Baixando só a página inicial com curl."
  curl -sSL http://www.aluguenasal.com.br/ -o "$DESTINO/index.html"
fi
echo "Pronto: $(du -sh "$DESTINO" | cut -f1) em $DESTINO"
