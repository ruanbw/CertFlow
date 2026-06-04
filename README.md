# CertFlow

多租户自定义域名 SSL 证书自动签发与管理系统。

基于 OpenResty + lua-resty-auto-ssl + Node.js 实现动态证书签发、SNI 自动匹配、域名绑定/解绑全流程。

## 架构

```
用户浏览器 ──TLS(SNI)──> OpenResty ──Redis查证书──> 有证书则直接返回
                                │
                                └──无证书──> 回调 allow-domain API ──> Node 域名服务
                                                              │
                                                              └──允许──> ACME 签发 ──> 存 Redis
```

## 核心组件

| 服务 | 职责 |
|------|------|
| `domain-service` | Node.js 域名绑定管理、DNS 校验、allow-domain 闸门 |
| `openresty` | OpenResty + lua-resty-auto-ssl，按 SNI 动态匹配/签发证书 |
| `redis` | 存储域名绑定关系 + auto-ssl 证书（多节点共享） |

## 快速开始

```bash
docker compose up --build
```

## API 接口

### 域名管理

```bash
# 绑定域名
curl -X POST http://localhost:3000/domains \
  -H 'Content-Type: application/json' \
  -d '{"domain":"shop.customer.com","tenantId":"t_1001"}'

# 查询所有绑定
curl http://localhost:3000/domains

# 查询单个域名
curl http://localhost:3000/domains/shop.customer.com

# 解绑域名
curl -X DELETE http://localhost:3000/domains/shop.customer.com
```

### 内部接口（供 auto-ssl 调用）

```bash
# 校验域名是否允许签发证书
curl -i "http://localhost:3000/internal/allow-domain?domain=shop.customer.com"
# 200 = 允许，403 = 拒绝
```

## 环境变量

### domain-service

| 变量 | 默认值 | 说明 |
|------|--------|------|
| `PORT` | `3000` | 服务端口 |
| `REDIS_HOST` | `redis` | Redis 地址 |
| `REDIS_PORT` | `6379` | Redis 端口 |
| `AUTOSSL_PREFIX` | `autossl` | auto-ssl 证书 key 前缀 |
| `OPENRESTY_HOST` | `openresty` | OpenResty 地址（预热签发用） |
| `OPENRESTY_HTTPS_PORT` | `443` | OpenResty HTTPS 端口 |
| `DNS_CHECK_ENABLED` | `false` | 是否启用 DNS 归属校验 |
| `EXPECTED_CNAME` | - | 期望的 CNAME 记录 |
| `EXPECTED_IPS` | - | 期望的 A 记录 IP（逗号分隔） |

## 生产部署注意事项

1. **测试阶段**：在 `openresty/nginx.conf` 中取消注释 staging CA，避免触发 Let's Encrypt 限流
2. **Redis 安全**：配置密码、启用 TLS、禁止公网访问
3. **域名服务**：生产环境不要对外暴露 3000 端口
4. **DNS 校验**：生产环境设置 `DNS_CHECK_ENABLED=true`
5. **后端服务**：修改 `openresty/nginx.conf` 中的 `upstream app_backend` 为实际后端地址
