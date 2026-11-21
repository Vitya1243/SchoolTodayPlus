// Short-lived own-session read models only. Native editor forms, confirmations
// and authority checks never use this cache. No persistence or stale-on-error.
const sessions = new WeakMap();
export function laboratoryReads(session) {
  if (
    sessions.has(session) &&
    sessions.get(session).scope !== session.cacheScope
  ) {
    sessions.get(session).clear();
    sessions.delete(session);
  }
  if (!sessions.has(session))
    sessions.set(session, new LaboratoryReads(session));
  return sessions.get(session);
}
export function clearLaboratoryReads(session) {
  sessions.get(session)?.clear();
}
export class LaboratoryReads {
  constructor(
    session,
    { now = () => Date.now(), ttl = 30_000, limit = 24 } = {},
  ) {
    Object.assign(this, {
      session,
      scope: session.cacheScope,
      now,
      ttl,
      limit,
    });
    this.entries = new Map();
    this.pending = new Map();
    this.epoch = 0;
  }
  enabled() {
    if (
      this.scope !== this.session.cacheScope ||
      !this.session.authenticated ||
      !["owner", "admin"].includes(this.session.admin?.role)
    ) {
      this.clear();
      return false;
    }
    return !!this.scope;
  }
  clear() {
    this.epoch++;
    this.entries.clear();
    this.pending.clear();
    this.lastVisit = null;
  }
  async read(key, loader, { fresh = false } = {}) {
    if (!this.enabled()) return loader();
    const entry = this.entries.get(key);
    if (!fresh && entry && this.now() - entry.at < this.ttl) return entry.value;
    if (!fresh && this.pending.has(key)) return this.pending.get(key);
    const epoch = this.epoch;
    const pending = Promise.resolve()
      .then(loader)
      .then((value) => {
        if (epoch === this.epoch && this.enabled()) {
          this.entries.delete(key);
          this.entries.set(key, { value, at: this.now() });
          while (this.entries.size > this.limit)
            this.entries.delete(this.entries.keys().next().value);
        }
        return value;
      })
      .catch((e) => {
        if ([401, 403, 404].includes(e?.status)) this.clear();
        throw e;
      })
      .finally(() => {
        if (this.pending.get(key) === pending) this.pending.delete(key);
      });
    this.pending.set(key, pending);
    return pending;
  }
  preferences(value) {
    for (const [key, entry] of this.entries)
      if (key.split("?")[0] === "/api/laboratory/catalog")
        entry.value.preferences = value;
  }
}
