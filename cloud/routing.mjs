import {
  createHmac,
  randomBytes,
  timingSafeEqual,
  hkdfSync,
} from "node:crypto";

export const ROUTE_COOKIE = "__Host-vtodayBrowser";
export const DEVICE_COOKIE = "__Host-vtodayDevice";
const LIFE = 30 * 86400;
const DEVICE_LIFE = 365 * 86400;
export const opaque = (secret, purpose, value) =>
  createHmac("sha256", Buffer.from(secret, "base64"))
    .update(purpose + "\0" + value)
    .digest("hex");
function signedCookie(request, secret, name, purpose) {
  const raw = (request.headers.get("cookie") || "")
    .split(";")
    .map((c) => c.trim())
    .find((c) => c.startsWith(name + "="))
    ?.slice(name.length + 1);
  if (!raw || raw.length > 200) return null;
  const [id, expiry, signature, extra] = raw.split(".");
  if (
    extra ||
    !/^[a-f0-9]{64}$/.test(id || "") ||
    !/^\d{10}$/.test(expiry || "") ||
    !/^[a-f0-9]{64}$/.test(signature || "") ||
    Number(expiry) <= Date.now() / 1000
  )
    return null;
  const expected = opaque(secret, purpose, id + "." + expiry);
  if (!timingSafeEqual(Buffer.from(expected), Buffer.from(signature)))
    return null;
  return { id, expires: Number(expiry) };
}
export function browserRouteInfo(request, secret) {
  return signedCookie(request, secret, ROUTE_COOKIE, "browser-v2");
}
export function browserRoute(request, secret) {
  return browserRouteInfo(request, secret)?.id || null;
}
export function browserDevice(request, secret) {
  return signedCookie(request, secret, DEVICE_COOKIE, "device-v1");
}
function issue(secret, id, name, purpose, life) {
  const expiry = Math.floor(Date.now() / 1000) + life;
  const value = id + "." + expiry;
  return {
    id,
    cookie:
      name +
      "=" +
      value +
      "." +
      opaque(secret, purpose, value) +
      "; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=" +
      life,
  };
}
export function createBrowserRoute(
  secret,
  id = randomBytes(32).toString("hex"),
) {
  return issue(secret, id, ROUTE_COOKIE, "browser-v2", LIFE);
}
export function createBrowserDevice(secret, id) {
  return issue(secret, id, DEVICE_COOKIE, "device-v1", DEVICE_LIFE);
}
export function tenantKey(secret, tenant) {
  return Buffer.from(
    hkdfSync(
      "sha256",
      Buffer.from(secret, "base64"),
      Buffer.from("vtoday-public-storage-v2"),
      Buffer.from(tenant),
      32,
    ),
  ).toString("base64");
}
