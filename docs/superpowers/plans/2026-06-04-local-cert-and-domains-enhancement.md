# Local Certificate Mode + /domains Enhancement Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add local ACME (Pebble) support for offline development and enhance `/domains` to return per-domain certificate status (pending/issued/expired/error) with expiry metadata.

**Architecture:** `CERT_MODE` env var (local|staging|production) drives all configuration. In local mode, docker-compose starts Pebble + challtestsrv containers; OpenResty fetches Pebble's root CA at startup and points auto-ssl at Pebble's ACME directory. domain-service parses cert PEM from Redis and merges cert status into `/domains` responses.

**Tech Stack:** Node.js 20 (express, ioredis, crypto.X509Certificate), OpenResty (lua-resty-auto-ssl), Pebble (ACME test server), Docker Compose, Redis

---

### Task 1: Add Pebble + challtestsrv to docker-compose

**Files:**
- Modify: `docker-compose.yml`

- [ ] **Step 1: Add Pebble and challtestsrv services**

Add two new services to `docker-compose.yml`, after the `redis` service block. Both are conditional — only useful in local mode but always defined (compose profiles aren't needed since we control startup via the CERT_MODE check in OpenResty's entrypoint).

```yaml
  pebble:
    image: letsencrypt/pebble:latest
    ports:
      - "14000:14000"   # ACME directory (HTTP)
      - "15000:15000"   # management interface
    environment:
      PEBBLE_VA_NOSLEEP: "1"
      PEBBLE_WFE_NONCEREJECT: "0"
    extra_hosts:
      - "host.docker.internal:host-gateway"
    restart: unless-stopped

  challtestsrv:
    image: letsencrypt/pebble-challtestsrv:latest
    ports:
      - "8055:8055"
    extra_hosts:
      - "host.docker.internal:host-gateway"
    entrypoint:
      - "/bin/sh"
      - "-c"
      - |
        IP=$$(getent hosts host.docker.internal 2>/dev/null | awk '{print $$1}' || echo '127.0.0.1')
        echo "[challtestsrv] default IPv4 -> $$IP"
        exec pebble-challtestsrv -default-ipv4 "$${IP}" -management :8055
    restart: unless-stopped
```

The `entrypoint` override resolves `host.docker.internal` to an IP at container start and passes it to `-default-ipv4`. This way Pebble's DNS resolver (challtestsrv) returns the host IP for all test domains. When Pebble then does HTTP-01 validation against `http://<domain>/.well-known/acme-challenge/<token>`, it connects to the host IP, which Docker port-maps to OpenResty:80.

Also add `CERT_MODE` environment variable to the `domain-service` service block:

```yaml
  domain-service:
    environment:
      # ...existing vars...
      - CERT_MODE=${CERT_MODE:-staging}
```

And to the `openresty` service block:

```yaml
  openresty:
    environment:
      # ...existing vars...
      - CERT_MODE=${CERT_MODE:-staging}
```

- [ ] **Step 2: Verify docker-compose parses correctly**

```bash
docker compose config --quiet
```
Expected: no errors.

---

### Task 2: OpenResty entrypoint — fetch Pebble root CA and template nginx.conf

**Files:**
- Create: `openresty/entrypoint.sh`
- Modify: `openresty/Dockerfile`

- [ ] **Step 1: Create entrypoint.sh**

```sh
#!/bin/sh
set -e

CERT_MODE=${CERT_MODE:-staging}
CA_BUNDLE=/etc/ssl/certs/ca-certificates.crt

if [ "$CERT_MODE" = "local" ]; then
  echo "[entrypoint] CERT_MODE=local — waiting for Pebble..."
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
```

- [ ] **Step 2: Update Dockerfile**

Change `openresty/Dockerfile` to copy the entrypoint and use it as CMD:

```dockerfile
FROM openresty/openresty:alpine

RUN apk add --no-cache wget

COPY nginx.conf /usr/local/openresty/nginx/conf/nginx.conf
COPY entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh

EXPOSE 80 443
CMD ["/entrypoint.sh"]
```

---

### Task 3: Make nginx.conf CERT_MODE-aware

**Files:**
- Modify: `openresty/nginx.conf`

- [ ] **Step 1: Add env directive and replace CA/trust config**

At the top of the `http` block (before `init_by_lua_block`), add:

```nginx
env CERT_MODE;
```

Replace the static CA and trust config in `init_by_lua_block`:

Current (lines 40, 17-18):
```nginx
init_by_lua_block {
    auto_ssl = (require "resty.auto-ssl").new()
    ...
    auto_ssl:set("ca", "https://acme-staging-v02.api.letsencrypt.org/directory")
    ...
}

lua_ssl_trusted_certificate /etc/ssl/certs/ca-certificates.crt;
```

Replace with:
```nginx
lua_ssl_trusted_certificate __CA_BUNDLE__;

init_by_lua_block {
    auto_ssl = (require "resty.auto-ssl").new()

    auto_ssl:set("storage_adapter", "resty.auto-ssl.storage_adapters.redis")
    auto_ssl:set("redis", {
        host = "redis",
        port = 6379,
        db = 0,
        prefix = "autossl",
    })

    -- CERT_MODE-driven CA selection
    local cert_mode = os.getenv("CERT_MODE") or "staging"
    local ca_urls = {
        local      = "https://pebble:14000/dir",
        staging    = "https://acme-staging-v02.api.letsencrypt.org/directory",
        production = "https://acme-v02.api.letsencrypt.org/directory",
    }
    local ca_url = ca_urls[cert_mode] or ca_urls.staging
    ngx.log(ngx.NOTICE, "[auto-ssl] CERT_MODE=", cert_mode, " CA=", ca_url)
    auto_ssl:set("ca", ca_url)

    auto_ssl:set("allow_domain", function(domain, auto_ssl_instance, ssl_options, renewal)
        if renewal then
            return true
        end

        local http = require "resty.http"
        local httpc = http.new()
        httpc:set_timeout(2000)
        local res, err = httpc:request_uri(
            "http://domain-service:3000/internal/allow-domain?domain=" .. ngx.escape_uri(domain),
            { method = "GET" }
        )
        if not res then
            ngx.log(ngx.ERR, "[auto-ssl] allow_domain check error: ", err)
            return false
        end
        return res.status == 200
    end)

    auto_ssl:init()
}
```

The `__CA_BUNDLE__` placeholder gets replaced by the entrypoint script (Task 2).

- [ ] **Step 2: Verify syntax**

```bash
docker compose run --rm openresty openresty -t 2>&1 || true
```
The `__CA_BUNDLE__` placeholder won't be a valid path yet, but the Lua syntax should be clean. (The actual path is filled at container start by entrypoint.sh.)

---

### Task 4: Add certificate parsing library

**Files:**
- Create: `domain-service/src/lib/cert.js`

- [ ] **Step 1: Write cert.js**

```javascript
import crypto from "node:crypto"
import { redis, certKey } from "../redis.js"

// Possible cert states
export const CERT_STATUS = {
  PENDING: "pending",   // no cert data in Redis yet
  ISSUED: "issued",     // cert present and valid
  EXPIRED: "expired",   // cert present but past notAfter
  ERROR: "error",       // data present but unparseable
}

// Fetch cert PEM from Redis (auto-ssl key), parse expiry, return status blob.
// Returns null when no cert data exists (pending state).
export async function getCertInfo(domain) {
  const raw = await redis.get(certKey(domain))
  if (!raw) return null

  let certPem
  try {
    const parsed = JSON.parse(raw)
    // lua-resty-auto-ssl stores { cert, key, chain } as JSON
    certPem = parsed.cert || parsed.certificate || (typeof parsed === "string" ? parsed : null)
  } catch {
    // raw might be the PEM directly (varies by adapter version)
    certPem = typeof raw === "string" && raw.includes("BEGIN CERTIFICATE") ? raw : null
  }

  if (!certPem) return { status: CERT_STATUS.ERROR, error: "unrecognized cert format" }

  try {
    const x509 = new crypto.X509Certificate(certPem)
    const now = new Date()
    const notAfter = new Date(x509.validTo)

    if (notAfter < now) {
      return {
        status: CERT_STATUS.EXPIRED,
        notBefore: x509.validFrom,
        notAfter: x509.validTo,
        daysRemaining: 0,
      }
    }

    const daysRemaining = Math.max(0, Math.floor((notAfter - now) / 86400000))
    return {
      status: CERT_STATUS.ISSUED,
      notBefore: x509.validFrom,
      notAfter: x509.validTo,
      daysRemaining,
    }
  } catch (e) {
    return { status: CERT_STATUS.ERROR, error: e.message }
  }
}
```

---

### Task 5: Enhance /domains routes with cert status

**Files:**
- Modify: `domain-service/src/routes/domains.js`

- [ ] **Step 1: Add import for cert.js**

At the top of `domains.js`, add:

```javascript
import { getCertInfo } from "../lib/cert.js"
```

- [ ] **Step 2: Enhance GET / (list all) to include cert info**

Replace the list handler:

```javascript
// 列出全部绑定（含证书状态）
router.get("/", async (_req, res) => {
  const domains = await redis.smembers(BINDINGS_INDEX)
  if (!domains.length) return res.json([])

  const pipeline = redis.pipeline()
  domains.forEach((d) => pipeline.hgetall(bindingKey(d)))
  const results = await pipeline.exec()
  const bindings = results.map(([, v]) => v).filter((v) => v && v.domain)

  // Resolve cert status for each domain in parallel
  const enriched = await Promise.all(
    bindings.map(async (b) => {
      const cert = await getCertInfo(b.domain)
      return {
        ...b,
        cert: cert || { status: "pending" },
      }
    })
  )

  res.json(enriched)
})
```

- [ ] **Step 3: Enhance GET /:domain (single) to include cert info**

Replace the single-get handler:

```javascript
// 查询单个（含证书状态）
router.get("/:domain", async (req, res) => {
  const domain = normalizeDomain(req.params.domain)
  const data = await redis.hgetall(bindingKey(domain))
  if (!data?.domain) return res.status(404).json({ error: "not found" })

  const cert = await getCertInfo(domain)
  res.json({ ...data, cert: cert || { status: "pending" } })
})
```

---

### Task 6: Build and verify

- [ ] **Step 1: Build and start with CERT_MODE=local**

```bash
CERT_MODE=local docker compose up --build -d
```

- [ ] **Step 2: Verify services are healthy**

```bash
docker compose ps
curl http://localhost:3000/health
curl http://localhost:14000/dir
```

Expected: all services up, health returns `{"status":"ok"}`, Pebble directory returns JSON with `newOrder` etc.

- [ ] **Step 3: Bind a test domain**

```bash
curl -X POST http://localhost:3000/domains \
  -H 'Content-Type: application/json' \
  -d '{"domain":"test.certflow.local","tenantId":"t_test001"}'
```

Expected: 201 with domain/tenantId/status.

- [ ] **Step 4: Verify /domains shows binding (cert pending)**

```bash
curl http://localhost:3000/domains | python3 -m json.tool
```

Expected:
```json
[
  {
    "domain": "test.certflow.local",
    "tenantId": "t_test001",
    "status": "active",
    "createdAt": "...",
    "cert": { "status": "pending" }
  }
]
```

- [ ] **Step 5: Trigger cert issuance (warm) and re-check**

The warmCertificate call in the POST handler should trigger Pebble issuance. Wait a few seconds, then:

```bash
sleep 5
curl http://localhost:3000/domains | python3 -m json.tool
```

Expected: `cert.status` changes from `"pending"` to `"issued"` with `notBefore`, `notAfter`, `daysRemaining` populated.

- [ ] **Step 6: Verify single domain endpoint**

```bash
curl http://localhost:3000/domains/test.certflow.local | python3 -m json.tool
```

Expected: same enriched structure for the single domain.

- [ ] **Step 7: Verify staging mode still works**

```bash
docker compose down
CERT_MODE=staging docker compose up --build -d
curl http://localhost:3000/domains  # should return [] or existing data
```

Expected: no Pebble services running, domain-service and OpenResty operational.

---

### Task 7: Cleanup

- [ ] **Step 1: Tear down**

```bash
docker compose down -v
```
