import {
  randomBytes,
  createCipheriv,
  createDecipheriv,
  createHash,
} from "node:crypto";
import {
  mkdir,
  readFile,
  writeFile,
  rename,
  readdir,
  unlink,
} from "node:fs/promises";
import { join, resolve, relative, isAbsolute } from "node:path";
import { homedir } from "node:os";
import { spawn } from "node:child_process";
import { AppError } from "./errors.mjs";

export function defaultDataDir() {
  return (
    process.env.VTODAY_DATA_DIR ||
    (process.platform === "win32"
      ? join(
          process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local"),
          "vToday",
        )
      : join(homedir(), ".local", "state", "vtoday"))
  );
}
async function dpapi(value, decrypt = false) {
  // Static command only. Secret material goes through pipes, never arguments or logs.
  const op = decrypt ? "Unprotect" : "Protect";
  const script = `Add-Type -AssemblyName System.Security; $bytes = [Convert]::FromBase64String([Console]::In.ReadToEnd().Trim()); $result = [System.Security.Cryptography.ProtectedData]::${op}($bytes, [Text.Encoding]::UTF8.GetBytes('vToday:v1'), [System.Security.Cryptography.DataProtectionScope]::CurrentUser); [Console]::Out.Write([Convert]::ToBase64String($result))`;
  return new Promise((resolveResult, reject) => {
    const proc = spawn(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", script],
      { stdio: ["pipe", "pipe", "pipe"], windowsHide: true },
    );
    const chunks = [];
    proc.stdout.on("data", (c) => chunks.push(c));
    proc.stderr.resume();
    proc.on("error", () => reject(new AppError("vault-key-unavailable", 503)));
    proc.on("exit", (code) => {
      if (code !== 0) return reject(new AppError("vault-key-unavailable", 503));
      resolveResult(
        Buffer.from(Buffer.concat(chunks).toString().trim(), "base64"),
      );
    });
    proc.stdin.end(value.toString("base64"));
  });
}
export class Vault {
  constructor(dir = defaultDataDir(), key = null) {
    this.dir = resolve(dir);
    this.key = key;
    this.writes = new Map();
  }
  async init() {
    const rel = relative(resolve(process.cwd()), this.dir);
    if (!rel || (!rel.startsWith("..") && !isAbsolute(rel)))
      throw new AppError(
        "private-data-directory-must-be-outside-repository",
        503,
      );
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    if (this.key) return;
    if (process.env.VTODAY_ENCRYPTION_KEY) {
      this.key = Buffer.from(process.env.VTODAY_ENCRYPTION_KEY, "base64");
      if (this.key.length !== 32) throw new AppError("vault-key-invalid", 503);
      return;
    }
    if (process.platform !== "win32")
      throw new AppError("vault-encryption-key-required", 503);
    const path = join(this.dir, "master.dpapi");
    try {
      this.key = await dpapi(await readFile(path), true);
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
      this.key = randomBytes(32);
      const encrypted = await dpapi(this.key);
      await writeFile(path, encrypted, { flag: "wx", mode: 0o600 });
    }
    if (this.key.length !== 32) throw new AppError("vault-key-invalid", 503);
  }
  name(id) {
    return createHash("sha256").update(String(id)).digest("hex") + ".enc";
  }
  encode(value, id) {
    const iv = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", this.key, iv);
    c.setAAD(Buffer.from(String(id)));
    const ciphertext = Buffer.concat([
      c.update(JSON.stringify(value), "utf8"),
      c.final(),
    ]);
    return Buffer.concat([Buffer.from("VT01"), iv, c.getAuthTag(), ciphertext]);
  }
  decode(buffer, id) {
    if (buffer.subarray(0, 4).toString() !== "VT01")
      throw new AppError("vault-record-invalid", 503);
    const d = createDecipheriv("aes-256-gcm", this.key, buffer.subarray(4, 16));
    d.setAAD(Buffer.from(String(id)));
    d.setAuthTag(buffer.subarray(16, 32));
    try {
      return JSON.parse(
        Buffer.concat([d.update(buffer.subarray(32)), d.final()]).toString(),
      );
    } catch {
      throw new AppError("vault-record-invalid", 503);
    }
  }
  async get(id) {
    try {
      return this.decode(await readFile(join(this.dir, this.name(id))), id);
    } catch (e) {
      if (e.code === "ENOENT") return null;
      throw e;
    }
  }
  async set(id, value) {
    const previous = this.writes.get(id) || Promise.resolve();
    const pending = previous
      .catch(() => {})
      .then(async () => {
        const path = join(this.dir, this.name(id));
        const tmp = path + "." + randomBytes(8).toString("hex") + ".tmp";
        await writeFile(tmp, this.encode(value, id), { mode: 0o600 });
        await rename(tmp, path);
      });
    this.writes.set(id, pending);
    try {
      await pending;
    } finally {
      if (this.writes.get(id) === pending) this.writes.delete(id);
    }
  }
  async delete(id) {
    const previous = this.writes.get(id) || Promise.resolve();
    const pending = previous
      .catch(() => {})
      .then(async () => {
        try {
          await unlink(join(this.dir, this.name(id)));
        } catch (e) {
          if (e.code !== "ENOENT") throw e;
        }
      });
    this.writes.set(id, pending);
    try {
      await pending;
    } finally {
      if (this.writes.get(id) === pending) this.writes.delete(id);
    }
  }
  async metadata() {
    const files = await readdir(this.dir);
    return {
      encryptedRecords: files.filter((f) => f.endsWith(".enc")).length,
      keyProtection:
        process.platform === "win32"
          ? "Windows-DPAPI-CurrentUser"
          : "external-key",
    };
  }
}
