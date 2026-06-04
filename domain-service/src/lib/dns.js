import dnsPromises from "node:dns/promises"

// 期望客户把域名 CNAME 到这里，或 A 记录指向这些 IP
const EXPECTED_CNAME = (process.env.EXPECTED_CNAME || "").toLowerCase()
const EXPECTED_IPS = (process.env.EXPECTED_IPS || "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean)
const ENABLED = process.env.DNS_CHECK_ENABLED === "true"

// 校验域名是否已正确解析到我们这里
// 返回 { ok: boolean, reason?: string }
export async function verifyDomainPointsToUs(domain) {
  if (!ENABLED) return { ok: true } // 本地/测试环境可关闭

  // 1) 先看 CNAME
  if (EXPECTED_CNAME) {
    try {
      const cnames = await dnsPromises.resolveCname(domain)
      if (cnames.some((c) => c.toLowerCase().replace(/\.$/, "") === EXPECTED_CNAME)) {
        return { ok: true }
      }
    } catch {
      /* 无 CNAME，继续看 A 记录 */
    }
  }

  // 2) 再看 A 记录
  if (EXPECTED_IPS.length) {
    try {
      const ips = await dnsPromises.resolve4(domain)
      if (ips.some((ip) => EXPECTED_IPS.includes(ip))) {
        return { ok: true }
      }
    } catch {
      /* ignore */
    }
  }

  return {
    ok: false,
    reason: `域名未指向本系统（需 CNAME 到 ${EXPECTED_CNAME || "<未配置>"} 或 A 记录指向 ${
      EXPECTED_IPS.join(", ") || "<未配置>"
    }）`,
  }
}
