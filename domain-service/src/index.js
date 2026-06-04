import express from "express"
import { redis } from "./redis.js"
import domainsRouter from "./routes/domains.js"
import internalRouter from "./routes/internal.js"

const app = express()
app.use(express.json())

// 健康检查
app.get("/health", async (_req, res) => {
  try {
    await redis.ping()
    res.json({ status: "ok", service: "certflow-domain-service" })
  } catch (e) {
    res.status(500).json({ status: "error", error: e.message })
  }
})

// 域名绑定管理 API
app.use("/domains", domainsRouter)

// 内部接口：供 auto-ssl 回调校验
app.use("/internal", internalRouter)

const port = Number(process.env.PORT || 3000)
app.listen(port, () => console.log(`[domain-service] listening on :${port}`))
