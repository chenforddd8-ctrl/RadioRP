#!/usr/bin/env bash
# Comandos do servidor. Uso: sudo bash deploy/radio.sh <instalar|admin|senha|status|registros|backup|restaurar|atualizar>
set -euo pipefail
cd "$(dirname "$0")"

erro() { echo; echo "ERRO: $*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || erro "rode com sudo na frente: sudo bash deploy/radio.sh ${1:-}"
dc() { docker compose --env-file .env "$@"; }
precisa_env() { [ -f .env ] || erro "o servidor ainda não foi instalado. Rode: sudo bash deploy/radio.sh instalar"; }

instalar() {
  if [ ! -f .env ]; then
    echo "Qual é o domínio do servidor? Exemplo: radio.seudominio.com"
    read -rp "Domínio: " DOMINIO
    DOMINIO=$(echo "$DOMINIO" | tr 'A-Z' 'a-z' | sed -E 's#^https?://##; s#/.*$##; s/[[:space:]]//g')
    echo "$DOMINIO" | grep -Eq '^([a-z0-9-]+\.)+[a-z]{2,}$' || erro "este domínio não parece válido: $DOMINIO"
    umask 077
    {
      echo "DOMINIO=$DOMINIO"
      echo "LIVEKIT_API_KEY=radio$(od -An -N6 -tx1 /dev/urandom | tr -d ' \n')"
      echo "LIVEKIT_API_SECRET=$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')"
    } > .env
  fi
  . ./.env

  command -v curl >/dev/null || { apt-get update -q && apt-get install -yq curl; }
  MEU_IP=$(curl -4fsS --max-time 10 https://api.ipify.org || true)
  IP_DOMINIO=$(getent ahostsv4 "$DOMINIO" | awk 'NR==1{print $1}' || true)
  if [ -n "$MEU_IP" ] && [ "$MEU_IP" != "$IP_DOMINIO" ]; then
    echo
    echo "ATENÇÃO: o domínio $DOMINIO aponta para '${IP_DOMINIO:-nenhum lugar}', mas este servidor é $MEU_IP."
    echo "Corrija o registro A no site do domínio e espere alguns minutos. O HTTPS só funciona depois disso."
    read -rp "Continuar mesmo assim? (s/N) " R
    [ "$R" = s ] || [ "$R" = S ] || exit 1
  fi

  if ! command -v docker >/dev/null; then
    echo "Instalando o Docker…"
    curl -fsSL https://get.docker.com -o /tmp/instalar-docker.sh
    sh /tmp/instalar-docker.sh
  fi

  # Servidores pequenos: memória extra em disco evita falha na montagem.
  if [ "$(awk '/MemTotal/{print int($2/1024)}' /proc/meminfo)" -lt 1800 ] && [ -z "$(swapon --show)" ]; then
    fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile
    grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  fi

  if command -v ufw >/dev/null; then
    PORTA_SSH=$(echo "${SSH_CONNECTION:-}" | awk '{print $4}')
    ufw allow "${PORTA_SSH:-22}/tcp" >/dev/null
    for p in 80/tcp 443/tcp 443/udp 3478/udp 5349/tcp 7881/tcp 7882:7892/udp; do ufw allow "$p" >/dev/null; done
    ufw --force enable >/dev/null
    echo "Firewall do servidor configurado."
  fi

  dc up -d --build
  agendar_backup
  echo "Esperando o HTTPS ficar pronto…"
  for _ in $(seq 1 45); do
    if curl -fsS --max-time 5 "https://$DOMINIO/api/saude" >/dev/null 2>&1; then
      echo; echo "PRONTO! O servidor está em https://$DOMINIO"
      echo "Agora crie o Administrador Geral: sudo bash deploy/radio.sh admin"
      return
    fi
    sleep 4
  done
  erro "o endereço https://$DOMINIO ainda não respondeu. Veja 'Problemas comuns' no LEIA-ME e rode: sudo bash deploy/radio.sh registros"
}

agendar_backup() {
  printf '#!/bin/sh\nbash "%s/radio.sh" backup >/dev/null\n' "$PWD" > /etc/cron.daily/radio-rp-backup
  chmod 755 /etc/cron.daily/radio-rp-backup
}

backup() {
  precisa_env
  mkdir -p backups && chmod 700 backups
  local nome; nome="radio-$(date +%Y-%m-%d-%H%M%S).db"
  dc exec -T servidor node dist/cli.js backup "/dados/$nome"
  dc cp "servidor:/dados/$nome" "backups/$nome"
  dc exec -T servidor rm "/dados/$nome"
  # Mantém os 14 mais novos.
  ls -1t backups/radio-*.db | tail -n +15 | xargs -r rm --
  echo "Backup salvo em $PWD/backups/$nome"
}

restaurar() {
  precisa_env
  local arquivo="${1:-}"
  [ -f "$arquivo" ] || erro "informe o arquivo. Exemplo: sudo bash deploy/radio.sh restaurar deploy/backups/radio-2026-01-31-030000.db"
  read -rp "Isso troca todos os dados atuais pelos do backup. Digite SIM para continuar: " R
  [ "$R" = SIM ] || exit 1
  backup
  dc stop servidor
  dc run --rm -T --no-deps --user root --entrypoint sh servidor -c \
    'cat > /dados/radio.db.novo && rm -f /dados/radio.db-wal /dados/radio.db-shm && mv /dados/radio.db.novo /dados/radio.db && chown node:node /dados/radio.db' < "$arquivo"
  dc start servidor
  echo "Backup restaurado."
}

ORIGEM=$OLDPWD
case "${1:-}" in
  instalar) instalar ;;
  admin) precisa_env; dc exec servidor node dist/cli.js criar-admin ;;
  senha) precisa_env; dc exec servidor node dist/cli.js redefinir-senha "${2:?Informe o usuário}" ;;
  status) precisa_env; dc ps ;;
  registros) precisa_env; dc logs --tail 100 ;;
  backup) backup ;;
  restaurar) A="${2:-}"; case "$A" in /*|'') ;; *) A="$ORIGEM/$A" ;; esac; restaurar "$A" ;;
  atualizar) precisa_env; backup; [ -d ../.git ] && git -C .. pull --ff-only; dc up -d --build; docker image prune -f >/dev/null; echo "Servidor atualizado." ;;
  *) echo "Uso: sudo bash deploy/radio.sh <instalar|admin|senha usuario|status|registros|backup|restaurar arquivo|atualizar>" ;;
esac
