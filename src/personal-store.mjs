import { createHash } from "node:crypto";
import { emptyNotebook, applyPersonalMutation } from "../web/personal-model.js";
import { AppError } from "./errors.mjs";
import { homeworkDigest } from "./homework.mjs";

export class PersonalStore {
  constructor(vault, { reserveWrite = async () => {} } = {}) {
    this.vault = vault;
    this.reserveWrite = reserveWrite;
  }
  async read() {
    return (await this.vault.get("notebook")) || emptyNotebook();
  }
  view(state) {
    const { receipts, ...data } = state;
    return {
      available: true,
      ...data,
      homeworkVersions: Object.fromEntries(
        Object.entries(state.homework).map(([key, value]) => [
          key,
          homeworkDigest(value),
        ]),
      ),
    };
  }
  async mutate(request) {
    const state = await this.read();
    const digest = createHash("sha256")
      .update(JSON.stringify(request))
      .digest("hex");
    const previous = state.receipts.find((r) => r.id === request.operationId);
    if (previous) {
      if (previous.digest !== digest)
        throw new AppError("personal-conflict", 409);
      return this.view(state);
    }
    const next = applyPersonalMutation(state, request);
    next.receipts = [
      ...state.receipts,
      { id: request.operationId, digest },
    ].slice(-50);
    if (Buffer.byteLength(JSON.stringify(next)) > 2_000_000)
      throw new AppError("personal-storage-limit", 413);
    await this.reserveWrite();
    await this.vault.set("notebook", next);
    return this.view(next);
  }
}
export class PersonalGateway {
  constructor(binding) {
    this.binding = binding;
  }
  async api(s, request) {
    if (!this.binding) return { available: false };
    if (!/^[a-f0-9]{64}$/.test(s.personalAccount || "")) {
      if (request) throw new AppError("personal-login-required", 409);
      return { available: true, requiresLogin: true };
    }
    const notebook = this.binding.getByName(s.personalAccount);
    if (!request) return notebook.read();
    const result = await notebook.mutate(request);
    if (!result.ok) throw new AppError(result.code, result.status);
    return result.value;
  }
}
