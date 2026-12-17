import {
  createHash, createPublicKey, randomBytes, timingSafeEqual, verify as verifySignature,
} from "node:crypto";

const base64url = value => Buffer.from(value).toString("base64url");
const decodeJsonSegment = segment => {
  if (typeof segment !== "string" || !/^[A-Za-z0-9_-]+$/.test(segment)) throw new Error("malformed_jwt");
  return JSON.parse(Buffer.from(segment, "base64url").toString("utf8"));
};

export function createPkceTransaction() {
  const verifier = base64url(randomBytes(32));
  return Object.freeze({
    state: base64url(randomBytes(32)),
    nonce: base64url(randomBytes(32)),
    verifier,
    challenge: createHash("sha256").update(verifier).digest("base64url"),
    challengeMethod: "S256",
  });
}

export function safeEqualText(left, right) {
  if (typeof left !== "string" || typeof right !== "string") return false;
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function validateIdToken(token, {
  issuer, audience, nonce, jwks, now = Math.floor(Date.now() / 1000), clockSkewSeconds = 60,
}) {
  if (typeof token !== "string" || token.length > 16_384) throw new Error("invalid_id_token");
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("malformed_jwt");
  const header = decodeJsonSegment(parts[0]);
  const claims = decodeJsonSegment(parts[1]);
  if (header.alg !== "RS256" || typeof header.kid !== "string" || !header.kid) {
    throw new Error("unsupported_jwt_header");
  }
  if (!jwks || !Array.isArray(jwks.keys)) throw new Error("invalid_jwks");
  const jwk = jwks.keys.find(key =>
    key && key.kid === header.kid && key.kty === "RSA" &&
    (!key.use || key.use === "sig") && (!key.alg || key.alg === "RS256") &&
    typeof key.n === "string" && typeof key.e === "string"
  );
  if (!jwk) throw new Error("signing_key_not_found");
  let publicKey;
  try { publicKey = createPublicKey({ key: jwk, format: "jwk" }); }
  catch { throw new Error("invalid_signing_key"); }
  if (publicKey.asymmetricKeyType !== "rsa" ||
      Number(publicKey.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) {
    throw new Error("weak_signing_key");
  }
  const signingInput = parts[0] + "." + parts[1];
  if (!verifySignature("RSA-SHA256", Buffer.from(signingInput), publicKey, Buffer.from(parts[2], "base64url"))) {
    throw new Error("invalid_signature");
  }
  if (claims.iss !== issuer) throw new Error("issuer_mismatch");
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!audiences.includes(audience)) throw new Error("audience_mismatch");
  if (claims.azp !== undefined && claims.azp !== audience) throw new Error("authorized_party_mismatch");
  if (audiences.length > 1 && claims.azp !== audience) throw new Error("authorized_party_required");
  if (typeof claims.sub !== "string" || !claims.sub) throw new Error("subject_missing");
  if (!Number.isFinite(claims.exp) || claims.exp <= now - clockSkewSeconds) throw new Error("token_expired");
  if (!Number.isFinite(claims.iat) || claims.iat > now + clockSkewSeconds) throw new Error("invalid_issued_at");
  if (claims.nbf !== undefined &&
      (!Number.isFinite(claims.nbf) || claims.nbf > now + clockSkewSeconds)) throw new Error("token_not_yet_valid");
  if (typeof nonce !== "string" || !safeEqualText(claims.nonce, nonce)) throw new Error("nonce_mismatch");
  return Object.freeze({
    sub: claims.sub, issuer: claims.iss, audience,
    username: typeof claims.preferred_username === "string" ? claims.preferred_username : "",
    issuedAt: claims.iat, expiresAt: claims.exp,
  });
}
