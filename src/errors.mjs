export class AppError extends Error {
  constructor(code, status = 400) {
    super(code);
    this.code = code;
    this.status = status;
  }
}
export const publicError = (e) => ({
  code:
    e instanceof AppError
      ? e.code
      : /^[a-z-]+$/.test(e?.code || "")
        ? e.code
        : "internal-error",
});
