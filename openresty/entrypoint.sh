#!/bin/sh
set -e

CERT_MODE=${CERT_MODE:-staging}
CA_BUNDLE=/etc/ssl/certs/ca-certificates.crt

if [ "$CERT_MODE" = "local" ]; then
  echo "[entrypoint] CERT_MODE=local -- waiting for Pebble..."
  until wget -qO- http://pebble:14000/dir 2>/dev/null | grep -q directory; do
    echo "[entrypoint] waiting for Pebble ACME directory..."
    sleep 2
  done

  echo "[entrypoint] Fetching Pebble root CA..."
  wget -qO /etc/openresty/certs/pebble-root.crt http://pebble:15000/roots/0

  echo "[entrypoint] Combining CA bundles..."
  cat /etc/ssl/certs/ca-certificates.crt /etc/openresty/certs/pebble-root.crt \
    > /etc/openresty/certs/ca-bundle.crt
  CA_BUNDLE=/etc/openresty/certs/ca-bundle.crt

  echo "[entrypoint] Pebble ready, CA bundle prepared."
fi

# Template the CA bundle path into nginx.conf
sed -i "s|__CA_BUNDLE__|${CA_BUNDLE}|g" /usr/local/openresty/nginx/conf/nginx.conf

exec /usr/local/openresty/bin/openresty -g "daemon off;"
