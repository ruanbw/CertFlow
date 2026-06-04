// 域名归一化：转小写、去空格、去尾点
export function normalizeDomain(input) {
  if (typeof input !== "string") return null
  const d = input.trim().toLowerCase().replace(/\.$/, "")
  return d || null
}

// 基础合法性校验（FQDN，不允许通配符）
const DOMAIN_RE =
  /^(?=.{1,253}$)(?!-)([a-z0-9-]{1,63}\.)+[a-z]{2,63}$/

export function isValidDomain(domain) {
  if (!domain) return false
  if (domain.includes("*")) return false // 禁止通配符
  return DOMAIN_RE.test(domain)
}
