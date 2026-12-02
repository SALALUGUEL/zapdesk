#!/bin/bash
# ============================================================
#  ZapDesk - instalação automática (Oracle Cloud)
#  Funciona em Oracle Linux 9, Rocky Linux 9 e Ubuntu.
#  Cole este script em: Criar instância › Opções avançadas ›
#  Gerenciamento › "Colar script cloud-init"
# ============================================================

# >>> Edite só estas duas linhas <<<
REPO="${REPO:-https://github.com/SALALUGUEL/zapdesk.git}"
SENHA_ADMIN="${SENHA_ADMIN:-troque-esta-senha}"

exec > >(tee -a /var/log/zapdesk-install.log) 2>&1
set -eux

# Máquinas pequenas (1 GB): cria 2 GB de memória extra (swap) no disco
if [ "$(awk '/MemTotal/ {print $2}' /proc/meminfo)" -lt 2000000 ] && [ ! -f /swapfile ]; then
  dd if=/dev/zero of=/swapfile bs=1M count=2048
  chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

if command -v apt-get >/dev/null; then
  # ----- Ubuntu -----
  iptables -I INPUT 1 -p tcp --dport 80 -j ACCEPT
  iptables -I INPUT 1 -p tcp --dport 443 -j ACCEPT
  netfilter-persistent save || true
  curl -fsSL https://get.docker.com | sh
  apt-get install -y git
else
  # ----- Oracle Linux / Rocky Linux -----
  if systemctl is-active --quiet firewalld; then
    firewall-cmd --permanent --add-service=http --add-service=https
    firewall-cmd --reload
  fi
  dnf install -y dnf-plugins-core git
  dnf config-manager --add-repo https://download.docker.com/linux/centos/docker-ce.repo
  dnf install -y --allowerasing docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi
systemctl enable --now docker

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

# Atualização automática todo dia às 4h
(crontab -l 2>/dev/null | grep -v zapdesk; echo "0 4 * * * cd /opt/zapdesk && git pull -q && docker compose up -d --build >> /var/log/zapdesk-update.log 2>&1") | crontab -
echo "ZapDesk pronto em https://${IP//./-}.sslip.io"
