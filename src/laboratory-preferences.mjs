import { AppError } from "./errors.mjs";
const validKey = (value) =>
  typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
export function laboratoryPreferences(value = {}, change) {
  const unique = (items, max) =>
    [...new Set((Array.isArray(items) ? items : []).filter(validKey))].slice(
      0,
      max,
    );
  const result = {
    pinned: unique(value?.pinned, 50),
    recent: unique(value?.recent, 12),
  };
  if (!change) return result;
  if (
    Object.keys(change).some((k) => !["key", "action"].includes(k)) ||
    !validKey(change.key) ||
    !["pin", "unpin", "visit"].includes(change.action)
  )
    throw new AppError("invalid-laboratory-preference", 400);
  const { key, action } = change;
  if (action === "pin" && !result.pinned.includes(key)) {
    if (result.pinned.length >= 50)
      throw new AppError("laboratory-pins-limit", 429);
    result.pinned.unshift(key);
  }
  if (action === "unpin")
    result.pinned = result.pinned.filter((k) => k !== key);
  if (action === "visit")
    result.recent = [key, ...result.recent.filter((k) => k !== key)].slice(
      0,
      12,
    );
  return result;
}
