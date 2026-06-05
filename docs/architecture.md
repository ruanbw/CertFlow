# 系统架构

## 整体架构

CertFlow 由 5 个 Docker 服务组成，通过 Docker Compose 编排：

```
┌─────────────────────────────────────────────────────────────────┐
│                        Docker Network                           │
│                                                                  │
│  ┌──────────┐    ┌──────────────┐    ┌──────────────────────┐  │
│  │          │    │              │    │                      │  │
│  │  Redis   │◄──►│ domain-     │◄──►│   OpenResty          │  │
│  │  :6379   │    │ service     │    │   :443 (HTTPS)        │  │
│  │          │    │  :3000      │    │   :80  (HTTP)         │  │
│  └──────────┘    └──────┬───────┘    │   :8999 (hook)       │  │
│                         │            └──────────┬───────────┘  │
│                         │                       │              │
│                         │           ┌───────────┴───────┐      │
│                         │           │                   │      │
│                         │      ┌────▼────┐       ┌──────▼───┐ │
│                         │      │         │       │          │ │
│                         └──────► Pebble  │       │chall-    │ │
│                                │ :14000  │       │testsrv   │ │
│                                │ :15000  │       │:8053/8055│ │
│                                └─────────┘       └──────────┘ │
│                                   (local 模式)                  │
└─────────────────────────────────────────────────────────────────┘
```

### 服务端口映射

| 服务 | 端口 | 协议 | 用途 |
|------|------|------|------|
| `openresty` | 443 | HTTPS | 公网 HTTPS 接入，SNI 证书匹配 |
| `openresty` | 80 | HTTP | HTTP-01 ACME 挑战 + 跳转 HTTPS |
| `domain-service` | 3000 | HTTP | 域名绑定管理 API |
| `redis` | 6379 | TCP | 存储绑定关系与证书 |
| `pebble` | 14000 | HTTPS | ACME 目录端点（仅 local 模式） |
| `pebble` | 15000 | HTTPS | 管理接口（获取根证书等） |
| `challtestsrv` | 8055 | HTTP | ACME 挑战测试 DNS 管理（仅 local 模式） |
| `challtestsrv` | 8053 | DNS | ACME 挑战 DNS 解析（仅 local 模式） |

## 组件详解

### 1. domain-service (Node.js)

**入口文件**: `domain-service/src/index.js`

基于 Express 框架的 REST API 服务，提供域名绑定管理能力。

**路由结构**:
- `GET /health` — 健康检查
- `POST /domains` — 绑定域名
- `GET /domains` — 列出所有绑定
- `GET /domains/:domain` — 查询单个域名
- `DELETE /domains/:domain` — 解绑域名
- `GET /internal/allow-domain` — 内部闸门接口

**模块组成**:

| 模块 | 文件 | 职责 |
|------|------|------|
| **路由** | `routes/domains.js` | 域名 CRUD 路由处理 |
| **路由** | `routes/internal.js` | 内部闸门接口 |
| **Redis** | `redis.js` | Redis 连接与 Key 管理 |
| **域名工具** | `lib/domain.js` | 域名归一化与合法性校验 |
| **DNS 校验** | `lib/dns.js` | CNAME/A 记录归属校验 |
| **证书解析** | `lib/cert.js` | PEM 解析、到期状态判定 |
| **预签发** | `lib/warm.js` | TLS 握手触发证书预签发 |

### 2. OpenResty

**入口文件**: `openresty/nginx.conf` + `entrypoint.sh`

基于 OpenResty (nginx + Lua) 的反向代理，核心功能是 `lua-resty-auto-ssl` 库实现动态 SNI 证书匹配。

**三个 Server 块**:

| Server 块 | 监听端口 | 职责 |
|-----------|----------|------|
| HTTPS | 443 | SNI 动态证书匹配，代理后端流量 |
| HTTP | 80, 5002 | ACME HTTP-01 挑战响应，HTTP→HTTPS 跳转 |
| Hook | 127.0.0.1:8999 | `lua-resty-auto-ssl` 内部 hook 端点 |

**关键 Lua 逻辑 (`init_by_lua_block`)**:

1. **CA 选择**: 根据环境变量 `CERT_MODE` 选择 ACME 目录：
   - `local` → Pebble (`https://pebble:14000/dir`)
   - `staging` → Let's Encrypt 预生产
   - `production` → Let's Encrypt 正式环境

2. **域名闸门 (`allow_domain` 回调)**: 当 auto-ssl 需要为新域名签发证书时，回调 `domain-service:3000/internal/allow-domain` 检查域名是否已绑定且为 `active` 状态。续期请求始终通过。

3. **Redis 存储**: 证书存储在 Redis，Key 格式为 `autossl:domain:<domain>:latest`。

### 3. Redis

证书和业务数据的统一存储层。

**Key 设计**:

| Key 模式 | 类型 | 用途 |
|----------|------|------|
| `binding:<domain>` | Hash | 业务绑定关系 `{domain, tenantId, status, createdAt}` |
| `bindings:index` | Set | 所有已绑定域名的索引 |
| `autossl:domain:<domain>:latest` | String | auto-ssl 签发的证书数据（JSON: `{cert, key, chain}`） |

### 4. Pebble

Let's Encrypt 官方 ACME 测试服务器，仅在 `CERT_MODE=local` 时启用。

- `PEBBLE_VA_NOSLEEP=1` — 跳过验证等待，加速本地开发
- `PEBBLE_WFE_NONCEREJECT=0` — 允许重复 Nonce，简化本地测试

### 5. challtestsrv

配合 Pebble 的 DNS/HTTP 挑战测试服务器。在 local 模式下将 ACME 挑战默认解析到 OpenResty 容器。

## 数据流详解

### 域名绑定流程

```
Client                    domain-service                  Redis          OpenResty
  │                            │                          │                │
  │  POST /domains             │                          │                │
  │  {domain, tenantId}        │                          │                │
  │ ─────────────────────────►│                          │                │
  │                            │                          │                │
  │                            │ 域名归一化/合法性校验     │                │
  │                            │ DNS归属校验 (可选)        │                │
  │                            │                          │                │
  │                            │ HSET binding:<domain>    │                │
  │                            │ ───────────────────────►│                │
  │                            │ SADD bindings:index      │                │
  │                            │ ───────────────────────►│                │
  │                            │                          │                │
  │                            │ warmCertificate(domain)  │                │
  │                            │ HTTPS HEAD ────────────────►  SNI: domain │
  │ 201 { domain, status }    │                          │                │
  │ ◄─────────────────────────│                          │                │
```

### 证书签发流程

```
OpenResty                        domain-service         Redis     Let's Encrypt / Pebble
  │                                    │                  │              │
  │  TLS 握手 (SNI: domain)            │                  │              │
  │  auto_ssl:ssl_certificate()        │                  │              │
  │                                    │                  │              │
  │  ── 查 Redis ───────────────────────────────────────►│              │
  │  ◄── 未找到 ─────────────────────────────────────────│              │
  │                                    │                  │              │
  │  allow_domain(domain)             │                  │              │
  │  ── GET /internal/allow-domain ──►│                  │              │
  │  ◄── 200 OK ◄────────────────────│                  │              │
  │                                    │                  │              │
  │  ── HTTP-01 挑战 ─────────────────────────────────────────────────►│
  │  ◄── 挑战通过 ◄────────────────────────────────────────────────────│
  │                                    │                  │              │
  │  ── 存证书到 Redis ──────────────────────────────────►│              │
  │                                    │                  │              │
  │  返回证书给客户端                  │                  │              │
```

## 证书状态模型

| 状态 | 含义 | 判定条件 |
|------|------|----------|
| `pending` | 待签发 | Redis 中无该域名对应的证书数据 |
| `issued` | 已签发 | 证书存在且 `now < notAfter` |
| `expired` | 已过期 | 证书存在且 `now >= notAfter` |
| `error` | 异常 | 证书数据格式无法解析 |

---

> 下一章：[快速开始](quickstart.md)
