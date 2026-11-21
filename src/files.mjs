import { AppError } from "./errors.mjs";
export const FILE_ORIGINS = new Set([
  "https://schoolappweb.blob.core.windows.net",
]);
export function externalFileUrl(value, base) {
  try {
    const u = new URL(value, base);
    return FILE_ORIGINS.has(u.origin) &&
      u.protocol === "https:" &&
      !u.username &&
      !u.password
      ? u
      : null;
  } catch {
    return null;
  }
}
export async function readAttachment(client, resource) {
  if (!resource.external) return client.request(resource.url, { binary: true });
  let url = externalFileUrl(resource.url);
  if (!url) throw new AppError("file-origin-not-allowed", 403);
  for (let hop = 0; hop < 4; hop++) {
    let r;
    try {
      r = await client.fetchImpl(url, {
        method: "GET",
        headers: { Accept: "*/*" },
        redirect: "manual",
        credentials: "omit",
        signal: AbortSignal.timeout(25_000),
      });
    } catch {
      throw new AppError("attachment-network-unavailable", 503);
    }
    if ([301, 302, 303, 307, 308].includes(r.status)) {
      const location = r.headers.get("location");
      await r.body?.cancel();
      url = location ? externalFileUrl(location, url) : null;
      if (!url) throw new AppError("file-redirect-not-allowed", 403);
      continue;
    }
    if (r.status >= 400) {
      await r.body?.cancel();
      throw new AppError(
        r.status === 403 ? "attachment-link-expired" : "attachment-unavailable",
        r.status === 403 ? 403 : 502,
      );
    }
    const chunks = [];
    let size = 0;
    try {
      if (r.body) {
        const reader = r.body.getReader();
        for (;;) {
          const part = await reader.read();
          if (part.done) break;
          size += part.value.length;
          if (size > 40_000_000) {
            await reader.cancel();
            throw new AppError("attachment-too-large", 413);
          }
          chunks.push(Buffer.from(part.value));
        }
      }
      const bytes = Buffer.concat(chunks);
      return {
        bytes,
        contentType:
          r.headers.get("content-type") || "application/octet-stream",
        status: r.status,
      };
    } catch (e) {
      if (e instanceof AppError) throw e;
      throw new AppError("attachment-network-unavailable", 503);
    } finally {
      for (const c of chunks) c.fill(0);
    }
  }
  throw new AppError("file-redirect-limit", 502);
}
