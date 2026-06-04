import { Router } from "express"
import {
  redis,
  bindingKey,
  certKey,
  BINDINGS_INDEX,
} from "../redis.js"
import { normalizeDomain, isValidDomain } from "../lib/domain.js"
import { verifyDomainPointsToUs } from "../lib/dns.js"
import { warmCertificate } from "../lib/warm.js"
import { getCertInfo, parseCertData } from "../lib/cert.js"

const router = Router()

// 绑定域名
// POST /domains  body: { domain, tenantId }
router.post("/", async (req, res, next) => {
  try {
    const domain = normalizeDomain(req.body?.domain)
    const tenantId = req.body?.tenantId

    if (!domain || !isValidDomain(domain)) {
      return res.status(400).json({ error: "invalid domain" })
    }
    if (!tenantId) {
      return res.status(400).json({ error: "tenantId required" })
    }

    // 是否已被其他租户绑定
    const existing = await redis.hgetall(bindingKey(domain))
    if (existing?.tenantId && existing.tenantId !== String(tenantId) && existing.status === "active") {
      return res.status(409).json({ error: "domain already bound by another tenant" })
    }

    // DNS 归属校验
    const dnsCheck = await verifyDomainPointsToUs(domain)
    if (!dnsCheck.ok) {
      return res.status(422).json({ error: "dns verification failed", reason: dnsCheck.reason })
    }

    await redis.hset(bindingKey(domain), {
      domain,
      tenantId: String(tenantId),
      status: "active",
      createdAt: new Date().toISOString(),
    })
    await redis.sadd(BINDINGS_INDEX, domain)

    // 触发预签发（异步 best-effort）
    warmCertificate(domain).then((r) =>
      console.log(`[warm] ${domain}:`, JSON.stringify(r))
    )

    return res.status(201).json({ domain, tenantId, status: "active" })
  } catch (e) {
    next(e)
  }
})

// 列出全部绑定（含证书状态）
router.get("/", async (_req, res, next) => {
  try {
    const domains = await redis.smembers(BINDINGS_INDEX)
    if (!domains.length) return res.json([])

    const pipeline = redis.pipeline()
    domains.forEach((d) => pipeline.hgetall(bindingKey(d)))
    const results = await pipeline.exec()
    const bindings = results.map(([, v]) => v).filter((v) => v && v.domain)
    if (!bindings.length) return res.json([])

    // Batch all cert lookups in a single pipeline
    const certPipeline = redis.pipeline()
    bindings.forEach((b) => certPipeline.get(certKey(b.domain)))
    const certResults = await certPipeline.exec()

    const enriched = bindings.map((b, i) => {
      const [err, raw] = certResults[i] || []
      const cert = err ? { status: "error", error: err.message } : parseCertData(raw)
      return { ...b, cert: cert || { status: "pending" } }
    })

    res.json(enriched)
  } catch (e) {
    next(e)
  }
})

// 查询单个（含证书状态）
router.get("/:domain", async (req, res, next) => {
  try {
    const domain = normalizeDomain(req.params.domain)
    const data = await redis.hgetall(bindingKey(domain))
    if (!data?.domain) return res.status(404).json({ error: "not found" })

    const cert = await getCertInfo(domain)
    res.json({ ...data, cert: cert || { status: "pending" } })
  } catch (e) {
    next(e)
  }
})

// 解绑域名：删绑定 + 删证书（事务化清理）
// DELETE /domains/:domain
router.delete("/:domain", async (req, res, next) => {
  try {
    const domain = normalizeDomain(req.params.domain)
    if (!domain) return res.status(400).json({ error: "invalid domain" })

    const pipeline = redis.multi()
    pipeline.del(bindingKey(domain)) // 删业务绑定
    pipeline.srem(BINDINGS_INDEX, domain) // 删索引
    pipeline.del(certKey(domain)) // 删 auto-ssl 证书
    await pipeline.exec()

    console.log(`[unbind] ${domain} removed (binding + cert)`)
    res.json({ domain, status: "deleted" })
  } catch (e) {
    next(e)
  }
})

export default router
