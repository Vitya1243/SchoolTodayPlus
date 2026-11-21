import { Sessions, sessionDeadline } from "../src/sessions.mjs";
import { AppError } from "../src/errors.mjs";

const HOUR = 3_600_000;
const pendingId = (s, key) => `pending:${s.id}:${key}`;
const fileId = (s, key, i) => `upload:${s.id}:${key}:${i}`;

export class CloudSessions extends Sessions {
  async create() {
    const index = (await this.vault.get("cloud-sessions")) || [];
    while (index.length >= 8) {
      const oldest = index.shift();
      const old = await this.get(oldest.id);
      if (old) await this.logout(old);
      else await this.vault.delete("session:" + oldest.id);
    }
    const s = await super.create();
    s.expires = Date.now() + HOUR / 2;
    await this.persist(s);
    index.push({ id: s.id });
    await this.vault.set("cloud-sessions", index);
    return s;
  }
  async get(id) {
    const alreadyLoaded = this.sessions.has(id);
    const s = await super.get(id);
    if (s && !alreadyLoaded) {
      if (s.cloudAuthForm?.expires > Date.now()) {
        s.client.authForm = s.cloudAuthForm.form;
        for (const path of s.cloudAuthForm.posts) s.client.authPosts.add(path);
      }
      s.cloudSavedPending = new Set();
      for (const key of s.cloudPending || []) {
        const action = await this.vault.get(pendingId(s, key));
        if (!action || action.expires <= Date.now()) continue;
        let complete = true;
        for (let i = 0; i < action.files.length; i++) {
          action.files[i].bytes = await this.vault.getBytes(fileId(s, key, i));
          if (!action.files[i].bytes) complete = false;
        }
        if (complete) {
          s.pending.set(key, action);
          s.cloudSavedPending.add(key);
        } else for (const f of action.files) f.bytes?.fill(0);
      }
    }
    return s;
  }
  async persist(s) {
    if (s.revoked) return;
    if (s.authenticated && !this.backgroundRead) s.expires = sessionDeadline(s);
    s.cloudSavedPending ||= new Set();
    let pendingBytes = 0;
    for (const [key, action] of s.pending) {
      if (action.expires <= Date.now()) {
        for (const f of action.files) f.bytes.fill(0);
        s.pending.delete(key);
        continue;
      }
      pendingBytes += action.files.reduce((n, f) => n + f.bytes.length, 0);
      if (pendingBytes > 30_000_000)
        throw new AppError("cloud-pending-upload-limit", 413);
      if (s.cloudSavedPending.has(key)) continue;
      for (let i = 0; i < action.files.length; i++)
        await this.vault.setBytes(
          fileId(s, key, i),
          action.files[i].bytes,
          action.expires,
        );
      await this.vault.set(
        pendingId(s, key),
        {
          ...action,
          files: action.files.map(({ bytes, ...file }) => file),
        },
        action.expires,
      );
      s.cloudSavedPending.add(key);
    }
    for (const key of [...s.cloudSavedPending])
      if (!s.pending.has(key)) await this.consumeConfirmation(s, key);
    const record = this.record(s);
    // Keep resource handles for all retained views; bound only the optional
    // persisted cache. Evicted cache entries are fetched normally next time.
    let size = Buffer.byteLength(JSON.stringify(record.cache));
    while (size > 4_000_000 && record.cache.length) {
      size -= Buffer.byteLength(JSON.stringify(record.cache.shift()));
    }
    const form = s.client.authForm;
    if (form)
      record.cloudAuthForm = {
        expires: Date.now() + HOUR / 2,
        posts: [...s.client.authPosts],
        form: {
          ...form,
          fields: form.fields.map((f) => ({
            ...f,
            value:
              !/password/i.test(f.name) &&
              (f.type === "hidden" || f.type === "checkbox")
                ? f.value
                : "",
          })),
          visible: form.visible.map((f) => ({ ...f, value: "" })),
        },
      };
    record.cloudPending = [...s.pending.keys()];
    await this.vault.set("session:" + s.id, record, s.expires);
  }
  async consumeConfirmation(s, key) {
    const action = await this.vault.get(pendingId(s, key));
    // Delete the durable capability first. On failure the write stays blocked.
    await this.vault.delete(pendingId(s, key));
    s.cloudSavedPending?.delete(key);
    if (action)
      for (let i = 0; i < action.files.length; i++)
        await this.vault.delete(fileId(s, key, i));
  }
  async logout(s) {
    for (const key of s.pending.keys()) await this.consumeConfirmation(s, key);
    await super.logout(s);
  }
  async flush() {
    for (const s of this.sessions.values()) await this.persist(s);
    // The actor serves requests sequentially. Drop in-memory copies after a
    // commit so several devices and uploads cannot accumulate in 128 MB RAM.
    for (const s of this.sessions.values()) this.clearPending(s);
    this.sessions.clear();
  }
}
