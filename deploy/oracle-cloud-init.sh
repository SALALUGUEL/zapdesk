#!/bin/bash
# ============================================================
#  ZapDesk - instalação automática (Oracle Cloud, Ubuntu)
#  Cole este script em: Criar instância › Opções avançadas ›
#  Gerenciamento › "Colar script cloud-init"
# ============================================================

# >>> Edite só estas duas linhas <<<
REPO="https://github.com/SALALUGUEL/zapdesk.git"
SENHA_ADMIN="troque-esta-senha"

exec > /var/log/zapdesk-install.log 2>&1
set -eux

# Libera as portas 80 e 443 no firewall interno do Ubuntu da Oracle
iptables -I INPUT 1 -p tcp --dport 80 -j ACCEPT
iptables -I INPUT 1 -p tcp --dport 443 -j ACCEPT
netfilter-persistent save || true

# Docker e Git
curl -fsSL https://get.docker.com | sh
apt-get install -y git

# Baixa o ZapDesk
git clone "$REPO" /opt/zapdesk
cd /opt/zapdesk

# Endereço gratuito com HTTPS a partir do IP: 1-2-3-4.sslip.io
IP=$(curl -fsS https://api.ipify.org)
cat > .env <<EOF
DOMINIO=${IP//./-}.sslip.io
ADMIN_PASSWORD=${SENHA_ADMIN}
EOF

docker compose up -d --build
echo "ZapDesk pronto em https://${IP//./-}.sslip.io"
