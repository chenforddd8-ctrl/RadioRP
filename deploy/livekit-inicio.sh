#!/bin/sh
# Monta a configuração do LiveKit e usa o certificado do Caddy no TURN com TLS.
set -eu

certificado() { find /caddy/caddy/certificates -name "$DOMINIO.crt" 2>/dev/null | head -n 1; }
assinatura() { [ -n "$1" ] && md5sum "$1" 2>/dev/null | cut -d ' ' -f 1 || echo nenhum; }

CERT=$(certificado)
ANTES=$(assinatura "$CERT")

{
  cat <<FIM
port: 7880
rtc:
  tcp_port: 7881
  udp_port: 7882-7892
  use_external_ip: true
token_revocation:
  enabled: true
room:
  empty_timeout: 60
  departure_timeout: 20
  enabled_codecs:
    - mime: audio/opus
    - mime: audio/red
logging:
  level: warn
keys:
  $LIVEKIT_API_KEY: $LIVEKIT_API_SECRET
turn:
  enabled: true
  domain: $DOMINIO
  udp_port: 3478
FIM
  if [ -n "$CERT" ]; then
    echo "  tls_port: 5349"
    echo "  cert_file: $CERT"
    echo "  key_file: ${CERT%.crt}.key"
  else
    echo "  tls_port: 0"
  fi
} > /tmp/livekit.yaml
chmod 600 /tmp/livekit.yaml

/livekit-server --config /tmp/livekit.yaml &
PID=$!
trap 'kill -TERM $PID 2>/dev/null; wait $PID; exit 0' TERM INT

# Quando o certificado aparece ou é renovado, encerra. O Docker reinicia já com o novo.
while kill -0 $PID 2>/dev/null; do
  sleep 60 & wait $! || true
  if [ "$(assinatura "$(certificado)")" != "$ANTES" ]; then
    echo "Certificado HTTPS novo: reiniciando a voz."
    kill -TERM $PID
    break
  fi
done
wait $PID || true
exit 1
