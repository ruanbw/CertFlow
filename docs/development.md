# 开发指南

## 项目结构

```
certflow/
├── docker-compose.yml              # Docker Compose 编排文件
├── docs/                           # 文档
├── domain-service/                 # Node.js 域名管理服务
│   ├── Dockerfile                  # 生产镜像构建
│   ├── package.json                # 依赖与脚本
│   └── src/
│       ├── index.js                # 入口：Express 应用
│       ├── redis.js                # Redis 连接与 Key 管理
│       ├── routes/
│       │   ├── domains.js          # 域名 CRUD 路由
│       │   └── internal.js         # 内部闸门接口
│       └── lib/
│           ├── cert.js             # 证书解析与状态判定
│           ├── dns.js              # DNS 归属校验
│           ├── domain.js           # 域名工具函数
│           └── warm.js             # 预签发触发
├── openresty/                      # OpenResty 反向代理
│   ├── Dockerfile                  # 镜像构建（安装 auto-ssl 等）
│   ├── nginx.conf                  # nginx 配置 + Lua 逻辑
│   ├── entrypoint.sh               # 启动脚本
│   ├── dehydrated                  # ACME 客户端（v0.7.1）
│   └── certs/
│       ├── fallback.crt            # 兜底证书
│       └── fallback.key            # 兜底密钥
└── README.md                       # 项目简介
```

---

## 本地开发环境

### 启动开发模式

```bash
# 使用 Pebble 本地 ACME 服务器（推荐）
CERT_MODE=local docker compose up --build
```

### 热重载

`domain-service` 在 Docker Compose 中挂载了本地目录，并支持 `node --watch`：

```bash
# 在容器内实现热重载
cd domain-service
node --watch src/index.js
```

如需启用热重载，可在 `docker-compose.yml` 中将 `command` 改为：

```yaml
command: ["sh", "-c", "npm install && node --watch src/index.js"]
```

### 日志查看

```bash
# 查看所有服务日志
docker compose logs -f

# 查看特定服务日志
docker compose logs -f domain-service
docker compose logs -f openresty
```

---

## 调试技巧

### 检查 Redis 数据

```bash
# 进入 Redis 容器
docker exec -it $(docker compose ps -q redis) redis-cli

# 常用命令
KEYS *                          # 列出所有 Key
HGETALL binding:example.com     # 查看绑定关系
GET autossl:domain:example.com:latest  # 查看证书数据
SMEMBERS bindings:index         # 查看所有已绑定域名
```

### 测试 Pebble ACME 服务器

```bash
# 查看 Pebble ACME 目录
curl -k https://localhost:14000/dir

# 获取 Pebble 根证书
curl -k https://localhost:15000/roots/0
```

### 验证 SNI 证书

```bash
# 使用 openssl 检查证书
openssl s_client -connect localhost:443 -servername test.certflow.local

# 使用 curl
curl -k --resolve test.certflow.local:443:127.0.0.1 \
  https://test.certflow.local/ -v
```

---

## 单独构建服务

### domain-service

```bash
# 构建镜像
docker compose build domain-service

# 本地运行（不通过 Docker）
cd domain-service
npm install
PORT=3000 REDIS_HOST=localhost node src/index.js
```

### OpenResty

```bash
# 构建镜像
docker compose build openresty
```

---

## 代码规范

### Node.js

- 使用 ES Modules (`"type": "module"`)
- 异步路由错误通过 `next(e)` 传递给全局错误处理中间件
- 模块职责单一，每个文件一个主要功能

### Lua

- Lua 代码嵌入在 `nginx.conf` 的 `init_by_lua_block` 中
- 关键变量使用环境变量注入，避免硬编码

### 命名规范

| 类型 | 规范 | 示例 |
|------|------|------|
| 变量 | camelCase | `domainName`, `tenantId` |
| 函数/方法 | camelCase | `normalizeDomain()`, `warmCertificate()` |
| 文件 | kebab-case | `domain-service`, `allow-domain` |
| 常量 | UPPER_SNAKE_CASE | `EXPECTED_CNAME`, `DOMAIN_RE` |

---

## 测试

> **当前状态**：项目暂未集成测试框架。

### 手动测试流程

```bash
# 1. 健康检查
curl http://localhost:3000/health

# 2. 绑定域名
curl -X POST http://localhost:3000/domains \
  -H 'Content-Type: application/json' \
  -d '{"domain":"test.certflow.local","tenantId":"t_1001"}'

# 3. 等待签发（local 模式下约 3-5 秒）

# 4. 验证签发成功
curl http://localhost:3000/domains/test.certflow.local

# 5. 测试 SNI
curl -k --resolve test.certflow.local:443:127.0.0.1 \
  https://test.certflow.local/

# 6. 解绑
curl -X DELETE http://localhost:3000/domains/test.certflow.local
```

---

> 上一章：[配置指南](configuration.md) · 下一章：[生产部署](deployment.md)
