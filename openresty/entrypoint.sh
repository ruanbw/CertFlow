#!/bin/sh
set -e

CERT_MODE=${CERT_MODE:-staging}
CA_BUNDLE=/etc/ssl/certs/ca-certificates.crt

if [ "$CERT_MODE" = "local" ]; then
  echo "[entrypoint] CERT_MODE=local — waiting for Pebble..."
  for i in $(seq 30); do
    if wget -q --no-check-certificate -O /dev/null https://pebble:14000/dir 2>/dev/null; then
      break
    fi
    echo "[entrypoint] waiting for Pebble ACME directory (attempt $i/30)..."
    sleep 2
  done

  echo "[entrypoint] Fetching Pebble root CA..."
  wget -q --no-check-certificate -O /tmp/pebble-root.crt https://pebble:15000/roots/0

  echo "[entrypoint] Combining CA bundles..."
  cat /etc/ssl/certs/ca-certificates.crt /tmp/pebble-root.crt \
    > /tmp/ca-bundle.crt
  # 也注入系统 CA，让 dehydrated 的 curl 调用也能信任 Pebble
  cat /tmp/pebble-root.crt >> /etc/ssl/certs/ca-certificates.crt
  CA_BUNDLE=/tmp/ca-bundle.crt

  echo "[entrypoint] Pebble ready, CA bundle prepared."

  # 让 dehydrated 的 curl 信任 Pebble 自签名证书（本地开发环境使用 -k）
  mkdir -p /etc/resty-auto-ssl/letsencrypt/conf.d
  cat > /etc/resty-auto-ssl/letsencrypt/conf.d/cacert.sh <<'CACERT'
CURL_OPTS="-k"
CACERT
fi

# Template the CA bundle path into nginx.conf
sed -i "s|__CA_BUNDLE__|${CA_BUNDLE}|g" /usr/local/openresty/nginx/conf/nginx.conf

exec /usr/local/openresty/bin/openresty -g "daemon off;"
