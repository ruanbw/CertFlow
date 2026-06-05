# API 参考

## 概览

| 属性 | 值 |
|------|------|
| **基础 URL** | `http://<host>:3000` |
| **请求格式** | `application/json` |
| **响应格式** | `application/json` |

> **⚠️ 安全**: 生产环境中 `domain-service` 不应对外暴露。3000 端口应仅在内部网络可访问，通过反向代理进行访问控制。

---

## 健康检查

### `GET /health`

验证服务是否正常运行。

**请求示例**：

```bash
curl http://localhost:3000/health
```

**成功响应** (`200 OK`)：

```json
{
  "status": "ok",
  "service": "certflow-domain-service"
}
```

**失败响应** (`500 Internal Server Error`)：

```json
{
  "status": "error",
  "error": "Redis connection refused"
}
```

---

## 域名管理

### 绑定域名

```
POST /domains
```

绑定租户域名到本系统，触发证书自动签发。

**请求体**：

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `domain` | string | 是 | 完全限定域名（FQDN），如 `shop.example.com` |
| `tenantId` | string | 是 | 租户唯一标识，如 `t_1001` |

**请求示例**：

```bash
curl -X POST http://localhost:3000/domains \
  -H 'Content-Type: application/json' \
  -d '{"domain":"shop.example.com","tenantId":"t_1001"}'
```

**成功响应** (`201 Created`)：

```json
{
  "domain": "shop.example.com",
  "tenantId": "t_1001",
  "status": "active"
}
```

**错误响应**：

| 状态码 | 条件 | 示例 |
|--------|------|------|
| `400` | 域名格式非法或缺少 tenantId | `{"error":"invalid domain"}` |
| `409` | 域名已被其他租户绑定 | `{"error":"domain already bound by another tenant"}` |
| `422` | DNS 归属校验失败 | `{"error":"dns verification failed","reason":"域名未指向本系统..."}` |

> **域名校验规则**：
> - 自动转小写、去空格、去尾点
> - 不允许通配符（如 `*.example.com`）
> - 必须为合法 FQDN（如 `shop.example.com`）
> - 不能包含 `*` 通配符

> **DNS 校验**：默认关闭，需设置 `DNS_CHECK_ENABLED=true` 并配置 `EXPECTED_CNAME` 或 `EXPECTED_IPS`。

> **预签发机制**：绑定成功后，系统自动向 OpenResty 发起 HTTPS 请求（SNI 为目标域名）以触发证书签发，减少用户首访延迟。

---

### 查询所有域名

```
GET /domains
```

返回所有已绑定域名及其证书状态。

**请求示例**：

```bash
curl http://localhost:3000/domains
```

**成功响应** (`200 OK`)：

```json
[
  {
    "domain": "shop.example.com",
    "tenantId": "t_1001",
    "status": "active",
    "createdAt": "2026-01-01T00:00:00.000Z",
    "cert": {
      "status": "issued",
      "notBefore": "2026-01-01T00:00:00.000Z",
      "notAfter": "2026-07-01T00:00:00.000Z",
      "daysRemaining": 60
    }
  },
  {
    "domain": "blog.example.com",
    "tenantId": "t_1002",
    "status": "active",
    "createdAt": "2026-01-02T00:00:00.000Z",
    "cert": {
      "status": "pending"
    }
  }
]
```

**`cert` 对象说明**：

| 字段 | 类型 | 说明 |
|------|------|------|
| `status` | string | `pending` / `issued` / `expired` / `error` |
| `notBefore` | string (ISO8601) | 证书生效时间（`issued`/`expired` 时存在） |
| `notAfter` | string (ISO8601) | 证书到期时间（`issued`/`expired` 时存在） |
| `daysRemaining` | number | 剩余天数（`issued` 时存在，`expired` 时为 0） |
| `error` | string | 错误描述（`error` 时存在） |

**无绑定域名时**：返回空数组 `[]`。

---

### 查询单个域名

```
GET /domains/:domain
```

返回指定域名的绑定信息和证书状态。

**请求示例**：

```bash
curl http://localhost:3000/domains/shop.example.com
```

**成功响应** (`200 OK`)：

```json
{
  "domain": "shop.example.com",
  "tenantId": "t_1001",
  "status": "active",
  "createdAt": "2026-01-01T00:00:00.000Z",
  "cert": {
    "status": "issued",
    "notBefore": "2026-01-01T00:00:00.000Z",
    "notAfter": "2026-07-01T00:00:00.000Z",
    "daysRemaining": 60
  }
}
```

**错误响应** (`404 Not Found`)：

```json
{
  "error": "not found"
}
```

---

### 解绑域名

```
DELETE /domains/:domain
```

解绑域名，同时删除 Redis 中的绑定关系和证书数据。

**请求示例**：

```bash
curl -X DELETE http://localhost:3000/domains/shop.example.com
```

**成功响应** (`200 OK`)：

```json
{
  "domain": "shop.example.com",
  "status": "deleted"
}
```

**错误响应** (`400 Bad Request`)：

```json
{
  "error": "invalid domain"
}
```

> **事务性删除**：解绑操作使用 Redis MULTI 事务，确保绑定、索引、证书三者同时删除，不会残留脏数据。

---

## 内部接口

### 域名闸门校验

```
GET /internal/allow-domain?domain=shop.example.com
```

> **⚠️ 仅供内部使用**：此接口由 OpenResty 的 `lua-resty-auto-ssl` 回调调用，用于校验域名是否允许签发证书。

**请求示例**：

```bash
curl -i "http://localhost:3000/internal/allow-domain?domain=shop.example.com"
```

**允许** (`200 OK`)：
```
HTTP/1.1 200 OK
ok
```

**拒绝** (`403 Forbidden`)：
```
HTTP/1.1 403 Forbidden
not allowed
```

**参数校验失败** (`400 Bad Request`)：
```
HTTP/1.1 400 Bad Request
bad domain
```

> **性能要求**：该接口被 auto-ssl 高频调用，必须保持快速响应（预期 < 50ms）。
> 续期（renewal）请求不需要经过此闸门，auto-ssl 直接放行。

---

## HTTP 状态码汇总

| 状态码 | 含义 | 常用场景 |
|--------|------|----------|
| `200` | 成功 | GET 查询、DELETE 解绑 |
| `201` | 创建成功 | POST 绑定域名 |
| `400` | 请求参数错误 | 域名格式非法、缺少字段 |
| `403` | 拒绝访问 | 域名未绑定或非 active 状态 |
| `404` | 未找到 | 查询/解绑不存在的域名 |
| `409` | 资源冲突 | 域名已被其他租户绑定 |
| `422` | 语义错误 | DNS 校验不通过 |
| `500` | 服务器内部错误 | Redis 连接异常等 |

---

> 上一章：[快速开始](quickstart.md) · 下一章：[配置指南](configuration.md)
