import Redis from "ioredis"

export const redis = new Redis({
  host: process.env.REDIS_HOST || "redis",
  port: Number(process.env.REDIS_PORT || 6379),
  maxRetriesPerRequest: 3,
})

redis.on("error", (e) => console.error("[redis] error:", e.message))

// auto-ssl 在 Redis 里存证书时用的前缀（必须与 nginx.conf 里的 prefix 一致）
export const AUTOSSL_PREFIX = process.env.AUTOSSL_PREFIX || "autossl"

// 业务绑定关系的 key
export const bindingKey = (domain) => `binding:${domain}`
// auto-ssl 证书 key：<prefix>:domain:<domain>:latest
export const certKey = (domain) => `${AUTOSSL_PREFIX}:domain:${domain}:latest`
// 全部绑定域名的索引
export const BINDINGS_INDEX = "bindings:index"
