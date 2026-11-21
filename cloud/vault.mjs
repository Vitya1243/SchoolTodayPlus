import {
  createHash,
  randomBytes,
  createCipheriv,
  createDecipheriv,
  createHmac,
} from "node:crypto";
import { AppError } from "../src/errors.mjs";

const CHUNK = 512 * 1024;
const MAX_RECORD = 32_000_000;

// Only ciphertext and opaque, hashed record identifiers enter SQLite storage.
// Each atomic replacement uses a fresh generation, IV and authenticated context.
export class CloudVault {
  constructor(storage, secret) {
    this.storage = storage;
    this.key = Buffer.from(secret || "", "base64");
    if (this.key.length !== 32)
      throw new AppError("cloud-key-not-configured", 503);
  }
  async init() {}
  name(id) {
    return "m:" + createHash("sha256").update(id).digest("hex");
  }
  chunk(name, generation, i) {
    return `c:${name.slice(2)}:${generation}:${i}`;
  }
  encrypt(bytes, aad) {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, iv);
    cipher.setAAD(Buffer.from(aad));
    return new Uint8Array(
      Buffer.concat([
        iv,
        cipher.update(bytes),
        cipher.final(),
        cipher.getAuthTag(),
      ]),
    );
  }
  decrypt(value, aad) {
    const bytes = Buffer.from(value);
    const cipher = createDecipheriv(
      "aes-256-gcm",
      this.key,
      bytes.subarray(0, 12),
    );
    cipher.setAAD(Buffer.from(aad));
    cipher.setAuthTag(bytes.subarray(-16));
    try {
      return Buffer.concat([
        cipher.update(bytes.subarray(12, -16)),
        cipher.final(),
      ]);
    } catch {
      throw new AppError("cloud-record-invalid", 503);
    }
  }
  async setBytes(id, bytes, expires = null) {
    if (bytes.length > MAX_RECORD)
      throw new AppError("cloud-record-too-large", 413);
    const name = this.name(id),
      generation = randomBytes(12).toString("hex"),
      fingerprint = createHmac("sha256", this.key)
        .update("record-v1\0" + id + "\0")
        .update(bytes)
        .digest("hex");
    await this.storage.transaction(async (tx) => {
      const old = await tx.get(name);
      if (old?.fingerprint === fingerprint && old.expires === expires) return;
      const count = Math.max(1, Math.ceil(bytes.length / CHUNK));
      for (let i = 0; i < count; i++) {
        const key = this.chunk(name, generation, i);
        await tx.put(
          key,
          this.encrypt(
            bytes.subarray(i * CHUNK, (i + 1) * CHUNK),
            id + ":" + generation + ":" + i,
          ),
        );
      }
      await tx.put(name, { generation, count, expires, fingerprint });
      if (old)
        for (let i = 0; i < old.count; i++)
          await tx.delete(this.chunk(name, old.generation, i));
    });
  }
  async getBytes(id) {
    const name = this.name(id),
      record = await this.storage.get(name);
    if (!record) return null;
    if (record.expires && record.expires <= Date.now()) {
      await this.delete(id);
      return null;
    }
    const chunks = [];
    try {
      for (let i = 0; i < record.count; i++) {
        const bytes = await this.storage.get(
          this.chunk(name, record.generation, i),
        );
        if (!bytes) throw new AppError("cloud-record-incomplete", 503);
        chunks.push(
          this.decrypt(bytes, id + ":" + record.generation + ":" + i),
        );
      }
      return Buffer.concat(chunks);
    } finally {
      for (const c of chunks) c.fill(0);
    }
  }
  async set(id, value, expires = null) {
    const bytes = Buffer.from(JSON.stringify(value));
    try {
      await this.setBytes(id, bytes, expires);
    } finally {
      bytes.fill(0);
    }
  }
  async get(id) {
    const bytes = await this.getBytes(id);
    if (!bytes) return null;
    try {
      return JSON.parse(bytes.toString());
    } finally {
      bytes.fill(0);
    }
  }
  async delete(id) {
    const name = this.name(id);
    await this.storage.transaction(async (tx) => {
      const record = await tx.get(name);
      if (record)
        for (let i = 0; i < record.count; i++)
          await tx.delete(this.chunk(name, record.generation, i));
      await tx.delete(name);
    });
  }
  async sweep() {
    const records = await this.storage.list({ prefix: "m:" });
    await this.storage.transaction(async (tx) => {
      for (const [key, record] of records) {
        if (
          key.split(":").length !== 2 ||
          !record.expires ||
          record.expires > Date.now()
        )
          continue;
        for (let i = 0; i < record.count; i++)
          await tx.delete(this.chunk(key, record.generation, i));
        await tx.delete(key);
      }
    });
  }
  async metadata() {
    return {
      backend: "Cloudflare-SQLite-Durable-Object",
      keyProtection: "Worker-secret-AES-256-GCM",
    };
  }
}
