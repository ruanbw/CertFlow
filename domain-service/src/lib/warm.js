import https from "node:https"

const OPENRESTY_HOST = process.env.OPENRESTY_HOST || "openresty"
const OPENRESTY_PORT = Number(process.env.OPENRESTY_HTTPS_PORT || 443)

// 绑定成功后主动发一次 TLS 握手，触发 auto-ssl 预签发，避免用户首访延迟
// best-effort：失败不影响绑定结果（本地无公网时 ACME 验证会失败，属正常）
export function warmCertificate(domain) {
  return new Promise((resolve) => {
    const req = https.request(
      {
        host: OPENRESTY_HOST,
        port: OPENRESTY_PORT,
        servername: domain, // 关键：SNI
        method: "HEAD",
        path: "/",
        headers: { Host: domain },
        rejectUnauthorized: false, // 我们只为触发签发，不校验证书
        timeout: 15000,
      },
      (res) => {
        res.resume()
        resolve({ ok: true, status: res.statusCode })
      }
    )
    req.on("timeout", () => req.destroy(new Error("warm timeout")))
    req.on("error", (e) => resolve({ ok: false, error: e.message }))
    req.end()
  })
}
