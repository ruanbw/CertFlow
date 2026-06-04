import crypto from "node:crypto"
import { redis, certKey } from "../redis.js"

// Possible cert states
export const CERT_STATUS = {
  PENDING: "pending",   // no cert data in Redis yet
  ISSUED: "issued",     // cert present and valid
  EXPIRED: "expired",   // cert present but past notAfter
  ERROR: "error",       // data present but unparseable
}

// Fetch cert PEM from Redis (auto-ssl key), parse expiry, return status blob.
// Returns null when no cert data exists (pending state).
export async function getCertInfo(domain) {
  const raw = await redis.get(certKey(domain))
  if (!raw) return null

  let certPem
  try {
    const parsed = JSON.parse(raw)
    // lua-resty-auto-ssl stores { cert, key, chain } as JSON
    certPem = parsed.cert || parsed.certificate || (typeof parsed === "string" ? parsed : null)
  } catch {
    // raw might be the PEM directly (varies by adapter version)
    certPem = typeof raw === "string" && raw.includes("BEGIN CERTIFICATE") ? raw : null
  }

  if (!certPem) return { status: CERT_STATUS.ERROR, error: "unrecognized cert format" }

  try {
    const x509 = new crypto.X509Certificate(certPem)
    const now = new Date()
    const notAfter = new Date(x509.validTo)

    if (notAfter < now) {
      return {
        status: CERT_STATUS.EXPIRED,
        notBefore: x509.validFrom,
        notAfter: x509.validTo,
        daysRemaining: 0,
      }
    }

    const daysRemaining = Math.max(0, Math.floor((notAfter - now) / 86400000))
    return {
      status: CERT_STATUS.ISSUED,
      notBefore: x509.validFrom,
      notAfter: x509.validTo,
      daysRemaining,
    }
  } catch (e) {
    return { status: CERT_STATUS.ERROR, error: e.message }
  }
}
