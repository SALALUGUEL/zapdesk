#!/bin/bash
# =====================================================================
#  Site aluguenasal.com.br: configura o site no Caddy do servidor do ZapDesk.
#  Roda NO SERVIDOR, como root. Normalmente é chamado pelo publicar.sh do Mac.
#
#  Uso:  bash servidor.sh diagnostico   só mostra como o servidor está (não muda nada)
#        bash servidor.sh fase1         serve o site só em HTTP (para testar ANTES do DNS)
#        bash servidor.sh fase2         liga o HTTPS (DEPOIS que o DNS apontar para cá)
#        bash servidor.sh desfazer      volta o Caddyfile para a última cópia guardada
#
#  O que ele NUNCA faz: reiniciar contêiner, mexer no ZapDesk ou apagar arquivo.
#  Só acrescenta (ou troca) um bloco marcado no Caddyfile, valida antes e recarrega
#  o Caddy sem derrubar nada ("caddy reload"). Se a validação falhar, nada é gravado;
#  se o reload falhar, a cópia anterior volta sozinha.
# =====================================================================
set -euo pipefail

MODO="${1:-diagnostico}"
CADDYFILE="${CADDYFILE:-/opt/caddy/Caddyfile}"
SITE_DIR="${SITE_DIR:-/opt/site-sal/html}"
BACKUPS="/opt/caddy/backups"
INICIO="# >>> site-aluguenasal (gerenciado por site-aluguenasal/deploy/servidor.sh)"
FIM="# <<< site-aluguenasal"

falha() { echo "ERRO: $*" >&2; exit 1; }
titulo() { echo; echo "=== $* ==="; }

# ---------- 1. Onde está o Caddy ----------
acha_caddy() {
  local c
  # Preferência: contêiner que monta o Caddyfile de /opt/caddy
  for c in $(docker ps --format '{{.Names}}'); do
    if docker inspect -f '{{range .Mounts}}{{.Source}} {{end}}' "$c" | tr ' ' '\n' | grep -qx -e "$CADDYFILE" -e "$(dirname "$CADDYFILE")"; then
      echo "$c"; return
    fi
  done
  # Senão: o único contêiner com imagem caddy
  local lista
  lista=$(docker ps --format '{{.Names}} {{.Image}}' | awk '$2 ~ /(^|\/)caddy(:|$)/ {print $1}')
  [ "$(echo "$lista" | grep -c .)" = "1" ] && echo "$lista"
}

# Caminho, DENTRO do contêiner, de um arquivo/pasta do servidor (pelas montagens)
caminho_no_conteiner() {
  local alvo="$1" c="$2"
  docker inspect -f '{{range .Mounts}}{{.Source}}|{{.Destination}}{{"\n"}}{{end}}' "$c" | while IFS='|' read -r src dst; do
    [ -z "$src" ] && continue
    if [ "$alvo" = "$src" ]; then echo "$dst"; return; fi
    case "$alvo" in "$src"/*) echo "$dst${alvo#"$src"}"; return;; esac
  done
}

# ---------- Diagnóstico (só leitura) ----------
diagnostico() {
  titulo "Contêineres no ar"
  docker ps --format 'table {{.Names}}\t{{.Image}}\t{{.Status}}\t{{.Ports}}'
  titulo "Caddyfile ($CADDYFILE)"
  if [ -f "$CADDYFILE" ]; then cat "$CADDYFILE"; else echo "(não existe)"; find / -name Caddyfile -not -path '*/proc/*' 2>/dev/null | head; fi
  titulo "Pasta do site ($SITE_DIR)"
  ls -la "$SITE_DIR" 2>/dev/null || echo "(não existe)"
  local c; c=$(acha_caddy || true)
  titulo "Contêiner do Caddy"
  if [ -n "$c" ]; then
    echo "$c"
    docker inspect -f '{{range .Mounts}}{{.Source}} -> {{.Destination}}{{"\n"}}{{end}}' "$c"
    echo "Caddyfile visto de dentro: $(caminho_no_conteiner "$CADDYFILE" "$c")"
    echo "Site visto de dentro:      $(caminho_no_conteiner "$SITE_DIR" "$c")"
  else
    echo "(não encontrado com segurança)"
  fi
  titulo "Portas 80/443"
  ss -ltnp 2>/dev/null | grep -E ':(80|443|8080)\s' || true
}

# ---------- Blocos do site ----------
blocos() {
  local fase="$1" raiz="$2"
  echo "$INICIO"
  if [ "$fase" = "fase1" ]; then
    cat <<EOF
# Fase 1: só HTTP, para testar antes de trocar o DNS (o Caddy não pede certificado ainda)
http://www.aluguenasal.com.br {
	root * $raiz
	encode zstd gzip
	try_files {path} {path}.html {path}/index.html
	file_server
}
http://aluguenasal.com.br {
	redir http://www.aluguenasal.com.br{uri} permanent
}
EOF
  else
    cat <<EOF
# Fase 2: HTTPS com Let's Encrypt (o Caddy redireciona HTTP -> HTTPS sozinho)
www.aluguenasal.com.br {
	root * $raiz
	encode zstd gzip
	try_files {path} {path}.html {path}/index.html
	header {
		Strict-Transport-Security "max-age=86400"
		X-Content-Type-Options nosniff
		Referrer-Policy strict-origin-when-cross-origin
	}
	@estaticos path /assets/*
	header @estaticos Cache-Control "public, max-age=604800"
	file_server
}
aluguenasal.com.br {
	redir https://www.aluguenasal.com.br{uri} permanent
}
EOF
  fi
  echo "$FIM"
}

# Caddyfile atual sem o nosso bloco (se já existir)
sem_bloco() { awk -v i="$INICIO" -v f="$FIM" '$0==i{p=1;next} $0==f{p=0;next} !p' "$CADDYFILE"; }

aplica() {
  local fase="$1"
  [ -f "$CADDYFILE" ] || falha "não achei $CADDYFILE. Rode 'diagnostico' e me mande a saída."
  [ -f "$SITE_DIR/index.html" ] || falha "não achei $SITE_DIR/index.html. Publique os arquivos antes."
  local c; c=$(acha_caddy) || true
  [ -n "${c:-}" ] || falha "não achei o contêiner do Caddy com segurança. Rode 'diagnostico'."
  local cf_dentro raiz
  cf_dentro=$(caminho_no_conteiner "$CADDYFILE" "$c")
  raiz=$(caminho_no_conteiner "$SITE_DIR" "$c")
  [ -n "$cf_dentro" ] || falha "o Caddyfile não está montado no contêiner $c."
  [ -n "$raiz" ] || falha "a pasta $SITE_DIR não está montada no contêiner $c (precisaria recriar o Caddy: não faço isso sozinho)."

  # Conflito: outro bloco (fora do nosso) já usa estes domínios?
  if sem_bloco | grep -vE '^\s*#' | grep -qE '(^|[ ,/])(www\.)?aluguenasal\.com\.br([ ,:{]|$)'; then
    falha "o Caddyfile já tem aluguenasal.com.br fora do bloco gerenciado. Não vou mexer; confira à mão."
  fi

  local novo; novo=$(mktemp)
  { sem_bloco; echo; blocos "$fase" "$raiz"; } | cat -s > "$novo"

  echo "Validando a configuração nova dentro do contêiner $c..."
  docker exec -i "$c" sh -c 'cat > /tmp/Caddyfile.novo && caddy validate --config /tmp/Caddyfile.novo --adapter caddyfile' < "$novo" \
    || { rm -f "$novo"; falha "a configuração nova NÃO passou na validação. Nada foi alterado."; }

  mkdir -p "$BACKUPS"
  local copia="$BACKUPS/Caddyfile.$(date +%Y%m%d-%H%M%S)"
  cp -p "$CADDYFILE" "$copia"
  echo "Cópia do Caddyfile atual: $copia"

  # Grava no mesmo arquivo (mantém o inode: funciona mesmo se só o arquivo estiver montado)
  cat "$novo" > "$CADDYFILE"; rm -f "$novo"

  if docker exec "$c" caddy reload --config "$cf_dentro" --adapter caddyfile; then
    echo "OK: Caddy recarregado com o site em modo $fase (nenhum contêiner reiniciado)."
  else
    echo "O reload falhou: voltando a cópia anterior..." >&2
    cat "$copia" > "$CADDYFILE"
    docker exec "$c" caddy reload --config "$cf_dentro" --adapter caddyfile || true
    falha "reload falhou; o Caddyfile anterior foi restaurado."
  fi
}

desfazer() {
  local ultima; ultima=$(ls -1t "$BACKUPS"/Caddyfile.* 2>/dev/null | head -1)
  [ -n "$ultima" ] || falha "não há cópia em $BACKUPS."
  local c; c=$(acha_caddy) || falha "contêiner do Caddy não encontrado."
  cat "$ultima" > "$CADDYFILE"
  docker exec "$c" caddy reload --config "$(caminho_no_conteiner "$CADDYFILE" "$c")" --adapter caddyfile
  echo "OK: Caddyfile voltou para $ultima."
}

case "$MODO" in
  diagnostico) diagnostico ;;
  fase1|fase2) aplica "$MODO" ;;
  desfazer) desfazer ;;
  *) falha "modo desconhecido: $MODO (use diagnostico, fase1, fase2 ou desfazer)" ;;
esac
