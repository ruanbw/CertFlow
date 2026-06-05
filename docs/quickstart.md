# 快速开始

本文档带你 5 分钟内本地启动 CertFlow，体验域名绑定与证书自动签发全流程。

## 前提条件

- **Docker** 和 **Docker Compose**（V2，即 `docker compose` 命令）
- **Git**（克隆仓库）
- **curl**（测试 API）

## 第 1 步：克隆并进入项目

```bash
git clone <仓库地址> certflow
cd certflow
```

## 第 2 步：启动所有服务

使用 Docker Compose 一键启动：

```bash
docker compose up --build
```

首次启动会自动构建 OpenResty 镜像（安装 lua-resty-auto-ssl 等依赖），耗时约 1-3 分钟。

启动成功后将看到以下日志：

```
redis            | Ready to accept connections
pebble           | Pebble is running...
challtestsrv     | Listening on :8053
domain-service   | [domain-service] listening on :3000
openresty        | [entrypoint] Pebble ready, CA bundle prepared.
```

> **💡 提示**: 启动默认使用 `CERT_MODE=staging`（Let's Encrypt 预生产环境）。
> 本地开发建议使用 `CERT_MODE=local`（内置 Pebble 测试服务器），见下文。

## 第 3 步：使用本地模式（推荐开发用）

设置环境变量，使用 Pebble 本地 ACME 服务器：

```bash
CERT_MODE=local docker compose up --build
```

或编辑 `docker-compose.yml` 取消 `CERT_MODE` 注释并设为 `local`：

```yaml
environment:
  - CERT_MODE=local
```

## 第 4 步：验证服务健康

```bash
curl http://localhost:3000/health
```

预期响应：

```json
{"status":"ok","service":"certflow-domain-service"}
```

## 第 5 步：绑定一个测试域名

```bash
curl -X POST http://localhost:3000/domains \
  -H 'Content-Type: application/json' \
  -d '{"domain":"test.certflow.local","tenantId":"t_1001"}'
```

预期响应：

```json
{"domain":"test.certflow.local","tenantId":"t_1001","status":"active"}
```

## 第 6 步：查看所有绑定域名

```bash
curl http://localhost:3000/domains
```

预期响应会显示域名列表及证书状态（首次可能为 `pending`，稍后自动变为 `issued`）：

```json
[
  {
    "domain": "test.certflow.local",
    "tenantId": "t_1001",
    "status": "active",
    "createdAt": "2026-01-01T00:00:00.000Z",
    "cert": {
      "status": "pending"
    }
  }
]
```

## 第 7 步：确认证书已签发

等待约 5-10 秒后重新查询：

```bash
curl http://localhost:3000/domains/test.certflow.local
```

看到 `"status": "issued"` 及 `"daysRemaining"` 字段即表示证书签发成功：

```json
{
  "domain": "test.certflow.local",
  "tenantId": "t_1001",
  "status": "active",
  "createdAt": "2026-01-01T00:00:00.000Z",
  "cert": {
    "status": "issued",
    "notBefore": "2026-01-01T00:00:00.000Z",
    "notAfter": "2026-01-02T00:00:00.000Z",
    "daysRemaining": 1
  }
}
```

## 第 8 步：测试 SNI 证书匹配

使用 curl 通过 SNI 访问 OpenResty：

```bash
curl -k --resolve test.certflow.local:443:127.0.0.1 \
  https://test.certflow.local/ -v
```

`-k` 跳过证书验证（Pebble 签发的是自签名 CA）。`--resolve` 强制域名解析到本机。

## 第 9 步：解绑域名

```bash
curl -X DELETE http://localhost:3000/domains/test.certflow.local
```

## 清理

停止所有服务并清理数据：

```bash
docker compose down -v
```

> **⚠️ 注意**: `-v` 会删除 Redis 数据卷，包括所有证书和绑定关系。

---

## 下一步

- [API 参考](api-reference.md) — 完整的 API 接口文档
- [配置指南](configuration.md) — 环境变量与配置项说明
- [生产部署](deployment.md) — 生产环境部署指南
