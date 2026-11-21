const keys = new Map();
const decode = (value) =>
  JSON.parse(Buffer.from(value, "base64url").toString());

// Fail closed even if Access is accidentally disabled on a route or preview.
// An arbitrary client-supplied Cf-Access header is never trusted.
export async function verifyAccess(request, env, fetchImpl = fetch) {
  const issuer = env.ACCESS_ISSUER;
  if (
    !/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer || "") ||
    !env.ACCESS_AUD
  )
    return { allowed: false, status: 503 };
  const token = request.headers.get("Cf-Access-Jwt-Assertion") || "";
  if (token.length > 16000) return { allowed: false, status: 403 };
  try {
    const [head, body, signature, extra] = token.split(".");
    if (!head || !body || !signature || extra) throw new Error();
    const header = decode(head),
      payload = decode(body);
    const now = Date.now() / 1000;
    if (
      header.alg !== "RS256" ||
      typeof header.kid !== "string" ||
      payload.iss !== issuer ||
      !Array.isArray(payload.aud) ||
      !payload.aud.includes(env.ACCESS_AUD) ||
      !(payload.exp > now) ||
      !(payload.iat <= now + 60) ||
      (payload.nbf && payload.nbf > now + 60)
    )
      throw new Error();
    let cached = keys.get(issuer);
    if (
      !cached ||
      cached.expires < Date.now() ||
      !cached.keys.some((k) => k.kid === header.kid)
    ) {
      const response = await fetchImpl(issuer + "/cdn-cgi/access/certs", {
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) throw new Error();
      const data = await response.json();
      cached = {
        keys: data.keys.filter((k) => k.kty === "RSA" && k.use !== "enc"),
        expires: Date.now() + 3_600_000,
      };
      keys.set(issuer, cached);
    }
    const jwk = cached.keys.find((k) => k.kid === header.kid);
    if (!jwk) throw new Error();
    const key = await crypto.subtle.importKey(
      "jwk",
      jwk,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );
    const valid = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      key,
      Buffer.from(signature, "base64url"),
      Buffer.from(head + "." + body),
    );
    return { allowed: valid, status: 403 };
  } catch {
    return { allowed: false, status: 403 };
  }
}

export function denied(status) {
  return new Response(
    status === 503
      ? "Приватний доступ SchoolToday+ ще налаштовується."
      : "Потрібна авторизація Cloudflare Access.",
    {
      status,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
      },
    },
  );
}
