# 生产部署

## 前置检查清单

- [ ] 选择适当的证书模式（`CERT_MODE=production`）
- [ ] 配置 Redis 密码与 TLS（未提供密码则禁止公网访问）
- [ ] 配置 DNS 归属校验
- [ ] 不对外暴露 `domain-service` 的 3000 端口
- [ ] 修改 OpenResty 的后端代理地址
- [ ] 使用反向代理或防火墙限制访问

---

## 第 1 步：选择证书模式

生产环境必须使用 Let's Encrypt 正式环境：

```yaml
# docker-compose.yml
environment:
  - CERT_MODE=production
```

> **⚠️ 注意**：Let's Encrypt 正式环境有严格的限流策略：
> - **每周最多 50 个证书**（每个域名）
> - 测试阶段务必使用 `staging` 模式
> - 建议先在 staging 环境验证流程正常

---

## 第 2 步：配置 Redis 安全

### 选项 A：设置密码（推荐）

```yaml
services:
  redis:
    command: ["redis-server", "--appendonly", "yes", "--requirepass", "your-strong-password"]
```

然后在 `domain-service` 和 `openresty` 中使用密码连接：

```yaml
# domain-service 需要修改 redis.js 增加密码参数
environment:
  - REDIS_PASSWORD=your-strong-password
```

```lua
-- nginx.conf 增加 password
auto_ssl:set("redis", {
    host = "redis",
    port = 6379,
    password = "your-strong-password",
    db = 0,
    prefix = "autossl",
})
```

### 选项 B：网络隔离

将 Redis 置于内部网络，不对外映射端口：

```yaml
services:
  redis:
    ports: []     # 不暴露到宿主机
```

---

## 第 3 步：配置 DNS 归属校验

防止租户绑定未授权的域名：

```yaml
environment:
  - DNS_CHECK_ENABLED=true
  - EXPECTED_CNAME=proxy.yoursaas.com       # 期望 CNAME 记录
  # 或
  - EXPECTED_IPS=1.2.3.4,5.6.7.8           # 期望 A 记录 IP
```

> **建议**：同时配置 CNAME 和 IP 双校验，至少配置一项。

---

## 第 4 步：配置后端服务地址

修改 `openresty/nginx.conf` 中的 `proxy_pass` 目标：

```nginx
location / {
    proxy_pass http://your-backend-service:port;
    # 或者指向具体的后端服务地址
    # proxy_pass http://192.168.1.100:8080;
}
```

---

## 第 5 步：生产环境 compose 示例

```yaml
services:
  redis:
    image: redis:7-alpine
    command: ["redis-server", "--appendonly", "yes"]
    volumes:
      - redis-data:/data
    restart: unless-stopped
    healthcheck:
      test: ["CMD", "redis-cli", "ping"]
      interval: 10s
      timeout: 3s
      retries: 5
    ports: []   # 不对外暴露

  domain-service:
    build: ./domain-service
    environment:
      - PORT=3000
      - REDIS_HOST=redis
      - REDIS_PORT=6379
      - CERT_MODE=production
      - DNS_CHECK_ENABLED=true
      - EXPECTED_CNAME=proxy.yoursaas.com
      - EXPECTED_IPS=1.2.3.4,5.6.7.8
      - OPENRESTY_HOST=openresty
      - OPENRESTY_HTTPS_PORT=443
    depends_on:
      redis:
        condition: service_healthy
    restart: unless-stopped
    ports: []   # 不对外暴露，仅内部网络访问

  openresty:
    build: ./openresty
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - ./openresty/certs:/etc/openresty/certs:ro
    depends_on:
      - redis
      - domain-service
    restart: unless-stopped
    environment:
      - CERT_MODE=production

volumes:
  redis-data:
```

---

## 第 6 步：启动生产集群

```bash
# 后台启动
docker compose up --build -d

# 检查状态
docker compose ps

# 查看日志
docker compose logs -f
```

---

## 第 7 步：配置 DNS

将客户域名的 DNS 解析指向本系统：

| 记录类型 | 目标 | 示例 |
|----------|------|------|
| **CNAME** | 你的反向代理域名 | `proxy.yoursaas.com` |
| **A 记录** | 你的服务器 IP | `1.2.3.4` |

> 客户需要将自定义域名的 CNAME 或 A 记录指向你的代理入口。

---

## 运维指南

### 监控指标

建议监控以下指标：

| 指标 | 说明 | 建议告警阈值 |
|------|------|-------------|
| `/health` 响应状态 | 服务可用性 | 连续 3 次失败告警 |
| 证书剩余天数 | 即将到期的证书 | 不足 7 天告警 |
| Redis 内存使用 | 存储空间 | 超过 80% 告警 |
| OpenResty 错误日志 | ACME 签发失败 | 任何错误日志 |

### 日志管理

```bash
# 持久化日志
docker compose logs -f > certflow.log

# 使用 Docker 日志驱动
docker compose logs --tail=100 domain-service
```

### 备份策略

```bash
# Redis 数据备份
docker exec <redis-container> redis-cli SAVE
# dump.rdb 位于容器内 /data 目录
```

### 证书续期

`lua-resty-auto-ssl` 内置自动续期机制。在 `init_worker_by_lua_block` 中启动后台协程，定期检查并更新即将到期的证书。

**续期判断逻辑**：auto-ssl 会在证书到期前 30 天自动尝试续期。续期请求不会触发 `allow_domain` 校验，确保即使域名从业务系统解除绑定，已签发的证书仍能自动续期到到期。

---

## 性能考量

| 场景 | 建议 |
|------|------|
| 少量域名（< 100） | 默认配置即可 |
| 中等数量（100-1000） | 增大 `lua_shared_dict auto_ssl` 为 `10m` |
| 大量域名（> 1000） | 使用 Redis 集群，配置多个 Redis 节点 |

---

## 安全建议

1. **网络隔离**：所有服务使用 Docker 内部网络，仅暴露 OpenResty 的 80/443 端口
2. **Redis 防护**：配置密码、启用 TLS、不对外映射端口
3. **API 鉴权**：`domain-service` 不应暴露到公网；如需对外暴露，请在前置代理添加鉴权
4. **密钥管理**：使用 Docker secrets 或外部密钥管理系统存储敏感信息
5. **证书轮换**：`fallback.crt` 和 `fallback.key` 为测试用途，生产环境应替换为真实证书
6. **TLS 配置**：建议启用到 `HSTS`、`OCSP Stapling` 等高级 TLS 特性

---

> 上一章：[开发指南](development.md) · 下一章：[常见问题](faq.md)
