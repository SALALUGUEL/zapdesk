#!/bin/bash
# Confere o site, os redirecionamentos, o ZapDesk e o e-mail.
#   bash deploy/testar.sh antes    antes de trocar o DNS (força o IP novo com --resolve)
#   bash deploy/testar.sh depois   depois do DNS: confere HTTPS de verdade
IP="${IP:-189.24.41.14}"
MODO="${1:-depois}"
ok=0; ruim=0
confere() { # descrição, esperado (regex), comando...
  local desc="$1" esperado="$2"; shift 2
  local r; r=$("$@" 2>&1 | tr -d '\r')
  if echo "$r" | grep -qE "$esperado"; then echo "  OK    $desc"; ok=$((ok+1)); else echo "  FALHA $desc"; echo "        $(echo "$r" | head -3 | tr '\n' ' ')"; ruim=$((ruim+1)); fi
}
# Consulta DNS: usa dig se existir; senão pergunta ao DNS público do Google por HTTPS
dns() {
  if command -v dig >/dev/null; then dig +short "$1" "$2"
  else curl -s --max-time 15 "https://dns.google/resolve?name=$1&type=$2" | grep -o '"data": *"[^"]*"' | sed 's/.*: *"//; s/"$//'
  fi
}
cabecalho() { curl -sS -o /dev/null -w '%{http_code} %{redirect_url}' --max-time 20 "$@"; }

if [ "$MODO" = "antes" ]; then
  R=(--resolve www.aluguenasal.com.br:80:$IP --resolve aluguenasal.com.br:80:$IP)
  echo "Teste no servidor novo ($IP), sem depender do DNS:"
  confere "www em HTTP abre o site"             '^200'                                cabecalho "${R[@]}" http://www.aluguenasal.com.br/
  confere "página institucional"                 '^200'                                cabecalho "${R[@]}" http://www.aluguenasal.com.br/institucional.html
  confere "página reservar"                      '^200'                                cabecalho "${R[@]}" http://www.aluguenasal.com.br/reservar.html
  confere "logo oficial (manual da marca)"       '^200'                                cabecalho "${R[@]}" http://www.aluguenasal.com.br/assets/img/marca/sal-logo.svg
  confere "aluguenasal.com.br vai para o www"    '^30[18] http://www\.aluguenasal\.com\.br/' cabecalho "${R[@]}" http://aluguenasal.com.br/
  confere "conteúdo é o site novo"               'Liberte-se'                          curl -sS --max-time 20 "${R[@]}" http://www.aluguenasal.com.br/
else
  echo "Teste pelo DNS público:"
  confere "DNS de aluguenasal.com.br aponta para $IP"     "^$IP$"   dns aluguenasal.com.br A
  confere "DNS de www aponta para $IP"                     "$IP"     dns www.aluguenasal.com.br A
  confere "https://www abre com cadeado (200)"             '^200'    cabecalho https://www.aluguenasal.com.br/
  confere "https://aluguenasal.com.br vai para o www"      '^30[18] https://www\.aluguenasal\.com\.br/' cabecalho https://aluguenasal.com.br/
  confere "http://www vai para https"                      '^30[18] https://www\.aluguenasal\.com\.br/' cabecalho http://www.aluguenasal.com.br/
  confere "http://aluguenasal.com.br vai para https"       '^30[18] https://' cabecalho http://aluguenasal.com.br/
  confere "certificado cobre o domínio"                    'aluguenasal\.com\.br' sh -c "echo | openssl s_client -connect www.aluguenasal.com.br:443 -servername www.aluguenasal.com.br 2>/dev/null | openssl x509 -noout -ext subjectAltName"
fi
echo "Serviços que NÃO podem mudar:"
confere "ZapDesk responde (atendimento.aluguenasal.com.br)" '^200' cabecalho https://atendimento.aluguenasal.com.br/healthz
confere "MX continua na Locaweb"                         'locaweb' dns aluguenasal.com.br MX
echo "Resultado: $ok OK, $ruim com falha."
[ "$ruim" = 0 ]
