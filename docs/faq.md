# 常见问题

## 启动问题

### Q: 启动时 OpenResty 报 "failed to connect to redis"

**可能原因**：Redis 尚未就绪，OpenResty 启动过快。

**解决方案**：启动脚本已包含依赖等待逻辑，但如果仍然出现，可手动检查：

```bash
# 确认 Redis 已启动
docker compose ps redis
# 检查 Redis 日志
docker compose logs redis
```

也可在 `docker-compose.yml` 中为 OpenResty 增加 `depends_on` 的 `condition`：

```yaml
depends_on:
  redis:
    condition: service_healthy
```

### Q: Pebble 启动失败，端口被占用

```bash
Error: listen tcp :14000: bind: address already in use
```

**解决方案**：检查并释放端口：

```bash
# 查找占用 14000 端口的进程
lsof -i :14000
# 或修改 docker-compose.yml 中的端口映射
```

---

## 证书签发问题

### Q: 绑定域名后证书状态一直为 `pending`

**可能原因**：

1. **ACME 挑战失败**：检查 OpenResty 日志
2. **allow-domain 返回 403**：检查 domain-service 日志
3. **local 模式下 Pebble 未就绪**：确认 Pebble 日志正常

**排查步骤**：

```bash
# 1. 检查当前证书模式
docker compose exec openresty env | grep CERT_MODE

# 2. 查看 OpenResty 日志
docker compose logs openresty | grep -i "auto-ssl\|acme\|error"

# 3. 查看 domain-service 日志
docker compose logs domain-service

# 4. 手动测试 allow-domain 接口
curl -i "http://localhost:3000/internal/allow-domain?domain=test.certflow.local"

# 5. 检查 Redis 中是否有证书数据
docker compose exec redis redis-cli GET "autossl:domain:test.certflow.local:latest"
```

### Q: Let's Encrypt 返回 429 Too Many Requests

**原因**：触发了 Let's Encrypt 的速率限制。

**解决方案**：

1. 开发/测试阶段使用 `CERT_MODE=staging`（限流更宽松）
2. 本地开发使用 `CERT_MODE=local`（Pebble，完全无限制）
3. 等待限流窗口重置（通常 1 周）

**Let's Encrypt 主要限流规则**：

| 限制项 | 配额 | 重置周期 |
|--------|------|----------|
| 证书数/域名 | 50 | 每周 |
| 失败验证数/域名 | 5 | 每小时 |
| 证书数/注册账户 | 300 | 3 小时 |

### Q: local 模式下证书签发失败

**排查步骤**：

```bash
# 1. 确认 Pebble 正常运行
curl -k https://localhost:14000/dir

# 2. 确认 challtestsrv 正常运行
curl http://localhost:8055/

# 3. 检查 OpenResty 能否访问 Pebble
docker compose exec openresty wget -q --no-check-certificate -O - https://pebble:14000/dir

# 4. 检查 CA 证书是否已正确注入
docker compose exec openresty cat /etc/ssl/certs/ca-certificates.crt | grep -c "PEBBLE"
```

---

## DNS 校验问题

### Q: DNS 校验提示 "域名未指向本系统"

**可能原因**：

1. `DNS_CHECK_ENABLED=false` 时不应出现此错误——检查配置
2. DNS 记录尚未生效（TTL 缓存）
3. CNAME 或 A 记录值不匹配

**解决方案**：

```bash
# 1. 检查 CNAME 记录
dig CNAME test.certflow.local

# 2. 检查 A 记录
dig A test.certflow.local

# 3. 确认期望值与 DNS 记录匹配
# 在 domain-service 容器内
echo $EXPECTED_CNAME
echo $EXPECTED_IPS
```

### Q: 本地测试没有公网 DNS 记录怎么办？

**解决方案**：

1. 设置 `DNS_CHECK_ENABLED=false` 跳过 DNS 校验
2. 或修改本地 hosts 文件，但 DNS 库不读取 hosts 文件
3. 或在 docker-compose 的 `extra_hosts` 中添加映射

---

## 运维问题

### Q: 如何查看已签发的证书内容？

```bash
# 从 Redis 获取证书 PEM
docker compose exec redis redis-cli GET "autossl:domain:test.certflow.local:latest" | \
  python3 -c "import sys,json; print(json.load(sys.stdin)['cert'])" | \
  openssl x509 -text -noout
```

### Q: 如何强制重新签发证书？

```bash
# 1. 删除 Redis 中的证书
docker compose exec redis redis-cli DEL "autossl:domain:test.certflow.local:latest"

# 2. 触发重新签发（向 OpenResty 发起 HTTPS 请求）
curl -k --resolve test.certflow.local:443:127.0.0.1 \
  https://test.certflow.local/
```

### Q: 证书到期后会自动续期吗？

**是的**。`lua-resty-auto-ssl` 在 `init_worker_by_lua_block` 中启动后台协程，定期检查证书到期时间并在到期前 30 天自动续期。

续期请求**不需要**通过 `allow-domain` 闸门验证，确保即使绑定已删除，已签发的证书仍能续期至自然到期。

### Q: 所有 Redis 数据丢失了怎么办？

证书和绑定关系存储在 Redis 中。如果数据丢失：

```bash
# 1. 重新绑定所有域名（从业务数据库或日志恢复）
curl -X POST http://localhost:3000/domains \
  -H 'Content-Type: application/json' \
  -d '{"domain":"shop.example.com","tenantId":"t_1001"}'

# 2. 绑定后系统会自动触发签发
# 3. 或者等待用户下次访问时自动签发
```

> **建议**：业务系统中的域名绑定关系应持久化到数据库，Redis 仅作为缓存层。如需持久化 Redis 数据，确保 `dump.rdb`（AOF 持久化时）或 AOF 文件定期备份。

---

## 网络问题

### Q: OpenResty 代理到后端服务返回错误

**解决方案**：

1. 确认 `nginx.conf` 中的 `proxy_pass` 地址正确
2. 确认后端服务容器在网络中可达：

```bash
# 从 OpenResty 容器内测试连通性
docker compose exec openresty wget -q -O - http://host.docker.internal:5500/health
```

### Q: host.docker.internal 在 Linux 上不可用

`host.docker.internal` 默认仅在 Docker Desktop（macOS/Windows）上可用。Linux 上需要：

1. 使用 `--add-host` 参数（`docker-compose.yml` 中已配置 `extra_hosts`）
2. 或直接使用宿主机 IP 地址

```yaml
extra_hosts:
  - "host.docker.internal:host-gateway"
```

确保 Docker Compose V2 且 Docker Engine 版本 >= 20.10。

---

## 其他问题

### Q: 什么是有状态的服务需要扩展？

**状态说明**：

| 服务 | 有状态 | 扩展方式 |
|------|--------|----------|
| Redis | 是 | 主从复制或 Redis 集群 |
| domain-service | 无状态 | 水平扩展（增加副本数） |
| OpenResty | 无状态 | 水平扩展（前挂负载均衡） |

### Q: 如何升级 lua-resty-auto-ssl？

修改 `openresty/Dockerfile` 中的 luarocks 安装版本，然后重新构建：

```bash
docker compose build --no-cache openresty
docker compose up -d
```

---

> 上一章：[生产部署](deployment.md)
