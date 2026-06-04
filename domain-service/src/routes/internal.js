import { Router } from "express"
import { redis, bindingKey } from "../redis.js"
import { normalizeDomain } from "../lib/domain.js"

const router = Router()

// auto-ssl 的安全闸门：高频调用，必须快
// GET /internal/allow-domain?domain=shop.customer.com
// 已绑定且 active -> 200；否则 -> 403
router.get("/allow-domain", async (req, res, next) => {
  try {
    const domain = normalizeDomain(req.query.domain)
    if (!domain) return res.status(400).send("bad domain")

    const status = await redis.hget(bindingKey(domain), "status")
    if (status === "active") {
      return res.status(200).send("ok")
    }
    return res.status(403).send("not allowed")
  } catch (e) {
    next(e)
  }
})

export default router
