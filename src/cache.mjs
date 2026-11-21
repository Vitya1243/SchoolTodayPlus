export class Cache {
  constructor({ ttl = 120_000, max = 100 } = {}) {
    this.ttl = ttl;
    this.max = max;
    this.entries = new Map();
    this.pending = new Map();
    this.epoch = 0;
  }
  async load(key, loader, { force = false, allowStale = true } = {}) {
    const cached = this.entries.get(key);
    if (!force && cached && Date.now() - cached.time < this.ttl)
      return {
        value: cached.value,
        cached: true,
        stale: false,
        updatedAt: new Date(cached.time).toISOString(),
      };
    if (this.pending.has(key)) return this.pending.get(key);
    const epoch = this.epoch;
    const request = (async () => {
      try {
        const value = await Promise.resolve().then(loader);
        const time = Date.now();
        if (this.epoch === epoch) {
          this.entries.set(key, { value, time });
          while (this.entries.size > this.max)
            this.entries.delete(this.entries.keys().next().value);
        }
        return {
          value,
          cached: false,
          stale: false,
          updatedAt: new Date(time).toISOString(),
        };
      } catch (e) {
        if (
          allowStale &&
          cached &&
          this.epoch === epoch &&
          (!e.status || e.status >= 500 || e.status === 429) &&
          ![
            "session-expired",
            "access-denied",
            "local-session-revoked",
          ].includes(e.code)
        )
          return {
            value: cached.value,
            cached: true,
            stale: true,
            updatedAt: new Date(cached.time).toISOString(),
            warning: e.code || "upstream-unavailable",
          };
        throw e;
      } finally {
        if (this.pending.get(key) === request) this.pending.delete(key);
      }
    })();
    this.pending.set(key, request);
    return request;
  }
  clear() {
    this.epoch++;
    this.entries.clear();
    this.pending.clear();
  }
  serialize() {
    return [...this.entries.entries()];
  }
  restore(entries) {
    for (const [key, value] of entries || []) this.entries.set(key, value);
    while (this.entries.size > this.max)
      this.entries.delete(this.entries.keys().next().value);
  }
}
