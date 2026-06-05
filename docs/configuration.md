# 配置指南

CertFlow 使用环境变量进行配置。所有服务的配置项及默认值汇总如下。

---

## 证书模式 (`CERT_MODE`)

在所有服务中生效，决定使用的 ACME 证书颁发机构。

| 值 | 说明 | 建议场景 |
|----|------|----------|
| `local` | 使用本地 Pebble 测试服务器 | 本地开发与调试 |
| `staging` | 使用 Let's Encrypt 预生产环境（默认） | 测试、预发布 |
| `production` | 使用 Let's Encrypt 正式环境 | 生产环境 |

**设置方式**：

```bash
# 启动时指定
CERT_MODE=local docker compose up --build

# 或写入 docker-compose.yml 的 environment 中
environment:
  - CERT_MODE=local
```

---

## domain-service 环境变量

| 变量 | 默认值 | 必填 | 说明 |
|------|--------|------|------|
| `PORT` | `3000` | 否 | HTTP 服务监听端口 |
| `REDIS_HOST` | `redis` | 否 | Redis 主机地址 |
| `REDIS_PORT` | `6379` | 否 | Redis 端口 |
| `AUTOSSL_PREFIX` | `autossl` | 否 | auto-ssl 证书 Key 前缀，必须与 nginx.conf 中的 `prefix` 一致 |
| `OPENRESTY_HOST` | `openresty` | 否 | OpenResty 主机地址（预热签发用） |
| `OPENRESTY_HTTPS_PORT` | `443` | 否 | OpenResty HTTPS 端口 |
| `DNS_CHECK_ENABLED` | `false` | 否 | 是否启用 DNS 归属校验（建议生产环境启用） |
| `EXPECTED_CNAME` | 空 | 否 | 期望的 CNAME 记录值，如 `proxy.yoursaas.com` |
| `EXPECTED_IPS` | 空 | 否 | 期望的 A 记录 IP 列表（逗号分隔），如 `1.2.3.4,5.6.7.8` |

### DNS 校验配置

DNS 校验用于确认租户域名已解析到本系统，防止域名滥用。

**配置方式**：

```yaml
environment:
  - DNS_CHECK_ENABLED=true
  - EXPECTED_CNAME=proxy.yoursaas.com
  # 或使用 IP 校验（二选一或同时使用）
  - EXPECTED_IPS=1.2.3.4,5.6.7.8
```

**校验逻辑**：

1. 如果配置了 `EXPECTED_CNAME`，先检查域名的 CNAME 记录是否匹配
2. 如果配置了 `EXPECTED_IPS`，再检查 A 记录 IP 是否在允许列表中
3. 任意一项匹配即视为通过
4. 两项均未配置时校验跳过（视为通过）

---

## OpenResty 环境变量

| 变量 | 默认值 | 必填 | 说明 |
|------|--------|------|------|
| `CERT_MODE` | `staging` | 否 | 证书模式：`local` / `staging` / `production` |

OpenResty 的其余配置在 `openresty/nginx.conf` 中硬编码：

| 配置项 | 当前值 | 说明 |
|--------|--------|------|
| Redis 地址 | `redis:6379` | auto-ssl 存储后端 |
| Redis Key 前缀 | `autossl` | 必须与 `AUTOSSL_PREFIX` 一致 |
| domain-service 地址 | `domain-service:3000` | allow_domain 回调目标 |
| 后端代理目标 | `http://host.docker.internal:5500` | 证书验证通过后的流量转发目标 |
| DNS 解析器 | `127.0.0.11` | Docker 内置 DNS |

---

## Docker Compose 配置

### 服务依赖关系

```
redis (healthcheck) → domain-service
redis               → openresty
domain-service      → openresty
pebble              → openresty (CERT_MODE=local 时)
```

### 端口映射

如需修改端口映射，编辑 `docker-compose.yml` 的 `ports` 部分：

```yaml
services:
  openresty:
    ports:
      - "80:80"        # HTTP
      - "443:443"      # HTTPS
  domain-service:
    ports:
      - "3000:3000"    # 管理 API
```

### 数据持久化

Redis 数据通过 Docker 卷持久化：

```yaml
volumes:
  redis-data:        # 定义在 services.redis.volumes 中
```

> **⚠️ 注意**：`docker compose down -v` 会删除此卷，导致所有证书和绑定关系丢失。

---

## `nginx.conf` 关键配置

| 代码段 | 当前值 | 可调参数 |
|--------|--------|----------|
| `lua_shared_dict auto_ssl 1m` | 1MB | 预期域名较多时可增大 |
| `lua_ssl_verify_depth 5` | 5 | 证书链验证深度 |
| `proxy_pass` | `http://host.docker.internal:5500` | 后端服务地址 |

---

> 上一章：[API 参考](api-reference.md) · 下一章：[开发指南](development.md)
