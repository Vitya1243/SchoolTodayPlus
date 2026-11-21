import { DurableObject } from "cloudflare:workers";
import { AdminState } from "./admin-state.mjs";
import { ADAPTER_VERSION } from "../src/version.mjs";

// Only bindings can invoke RPC. No public fetch route or client-selected actor.
export class AdminControl extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.state = new AdminState(ctx.storage.sql, {
      secret: env.VTODAY_CLOUD_KEY,
      ownerEmail: env.ADMIN_OWNER_EMAIL,
      privacyContact: env.PRIVACY_CONTACT_EMAIL,
    });
  }
  async call(action, identity, data) {
    try {
      if (!(await this.ctx.storage.getAlarm()))
        await this.ctx.storage.setAlarm(Date.now() + 86400000);
      const value = this.ctx.storage.transactionSync(() => {
        if (action === "enroll") return this.state.enroll(identity);
        if (action === "check") return this.state.check(identity);
        if (action === "end") return this.state.end(identity, data);
        if (action === "source") return this.state.source(identity);
        if (action === "activity") return this.state.activity(identity, data);
        if (action === "reconcile") return this.state.reconcile(identity, data);
        if (action === "legacy") return this.state.legacy(identity);
        const result = this.state.admin(identity, action, data);
        if (action === "system") {
          result.adminStorageBytes = Number.isFinite(
            this.ctx.storage.sql.databaseSize,
          )
            ? this.ctx.storage.sql.databaseSize
            : null;
          result.backendVersion = ADAPTER_VERSION;
        }
        return result;
      });
      return { ok: true, value };
    } catch (e) {
      return {
        ok: false,
        code: /^[a-z][a-z-]{1,80}$/.test(e.code || "")
          ? e.code
          : "admin-storage-unavailable",
        status: e.status || 503,
      };
    }
  }
  async privacy() {
    return this.state.publicInfo();
  }
  async telemetry(batch) {
    this.state.telemetry(batch);
    if (!(await this.ctx.storage.getAlarm()))
      await this.ctx.storage.setAlarm(Date.now() + 86400000);
  }
  async alarm() {
    this.ctx.storage.transactionSync(() => this.state.prune());
    await this.ctx.storage.setAlarm(Date.now() + 86400000);
  }
}
