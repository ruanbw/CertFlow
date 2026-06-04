import crypto from "node:crypto"
import { redis, certKey } from "../redis.js"

// Possible cert states
export const CERT_STATUS = {
  PENDING: "pending",   // no cert data in Redis yet
  ISSUED: "issued",     // cert present and valid
  EXPIRED: "expired",   // cert present but past notAfter
  ERROR: "error",       // data present but unparseable
}

// Parse raw cert data from Redis (JSON with PEM fields, or raw PEM).
// Returns null when no data provided. Never throws.
export function parseCertData(raw) {
  if (!raw) return null

  let certPem
  try {
    const parsed = JSON.parse(raw)
    // lua-resty-auto-ssl stores { cert, key, chain } as JSON
    certPem = parsed.cert || parsed.certificate || null
  } catch {
    // raw might be the PEM directly (varies by adapter version)
    certPem = typeof raw === "string" && raw.includes("BEGIN CERTIFICATE") ? raw : null
  }

  if (!certPem) return { status: CERT_STATUS.ERROR, error: "unrecognized cert format" }

  try {
    const x509 = new crypto.X509Certificate(certPem)
    const now = Date.now()
    const notAfter = Date.parse(x509.validTo)
    const notBefore = Date.parse(x509.validFrom)

    if (isNaN(notAfter) || isNaN(notBefore)) {
      return { status: CERT_STATUS.ERROR, error: "invalid cert dates" }
    }

    if (notAfter <= now) {
      return {
        status: CERT_STATUS.EXPIRED,
        notBefore: new Date(notBefore).toISOString(),
        notAfter: new Date(notAfter).toISOString(),
        daysRemaining: 0,
      }
    }

    const daysRemaining = Math.max(0, Math.floor((notAfter - now) / 86400000))
    return {
      status: CERT_STATUS.ISSUED,
      notBefore: new Date(notBefore).toISOString(),
      notAfter: new Date(notAfter).toISOString(),
      daysRemaining,
    }
  } catch (e) {
    return { status: CERT_STATUS.ERROR, error: e.message }
  }
}

// Fetch cert PEM from Redis (auto-ssl key), parse expiry, return status blob.
// Returns null when no cert data exists (pending state).
export async function getCertInfo(domain) {
  const raw = await redis.get(certKey(domain))
  return parseCertData(raw)
}
