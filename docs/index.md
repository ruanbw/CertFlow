# CertFlow

多租户自定义域名 SSL 证书自动签发与管理系统。

**CertFlow** 为 SaaS 平台提供多租户自定义域名（Custom Domain）的 SSL 证书全生命周期管理。租户将自有域名绑定到平台后，CertFlow 自动通过 ACME 协议（Let's Encrypt）为其签发证书，并通过 SNI（Server Name Indication）动态匹配，无需人工干预。

---

## 核心能力

| 能力 | 说明 |
|------|------|
| **自动签发** | 绑定域名后自动触发 ACME 证书签发，用户首访零等待 |
| **SNI 动态匹配** | 根据客户端 TLS 握手时的域名，自动返回对应证书 |
| **证书生命周期** | 自动跟踪签发、生效、到期状态，支持到期前自动续期 |
| **DNS 归属校验** | 可选校验域名是否已解析至本系统，防止滥用 |
| **多租户隔离** | 域名绑定到特定租户，禁止跨租户绑定 |
| **本地开发模式** | 内置 Pebble ACME 测试服务器，零成本本地调试 |

## 技术栈

| 组件 | 技术 | 职责 |
|------|------|------|
| **OpenResty** | OpenResty + Lua + `lua-resty-auto-ssl` | HTTPS 反向代理，SNI 动态证书匹配与签发 |
| **domain-service** | Node.js + Express + ioredis | 域名绑定管理 REST API，DNS 校验，签发闸门 |
| **Redis** | Redis 7 | 证书与绑定关系存储，集群共享 |
| **Pebble** | Let's Encrypt Pebble | ACME 测试服务器（仅本地开发模式） |

## 工作原理

```
用户浏览器 ──TLS(SNI)──> OpenResty :443
                               │
                     ssl_certificate_by_lua_block
                               │
                    ┌──────────┴──────────┐
                    │  Redis 查证书是否存在 │
                    └──────────┬──────────┘
                               │
                  ┌──── YES ───┴─── NO ────┐
                  │                        │
             返回证书 → 代理请求   回调 allow_domain API
                  │                        │
                  │              domain-service 校验租户绑定
                  │                        │
                  │              ┌─ 200 ───┴─── 403 ──┐
                  │              │                     │
                  │         ACME 签发           拒绝连接
                  │              │
                  │         存证书到 Redis
                  │              │
                  └──────────────┘
              (下次 SNI 命中即返回新证书)
```

## 文档导航

| 文档 | 说明 |
|------|------|
| [快速开始](quickstart.md) | 5 分钟本地启动，上手体验 |
| [系统架构](architecture.md) | 详细架构设计、数据流、组件交互 |
| [API 参考](api-reference.md) | 完整的 REST API 接口文档 |
| [配置指南](configuration.md) | 所有环境变量与配置项说明 |
| [开发指南](development.md) | 本地开发、调试、构建 |
| [生产部署](deployment.md) | 生产环境部署与运维 |
| [常见问题](faq.md) | 常见问题排查与答案 |
