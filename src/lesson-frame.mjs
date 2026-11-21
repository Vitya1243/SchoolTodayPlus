// Only the empty, constant material canvas gets inline CSS. App pages retain
// their existing strict CSP. User content is inserted inertly by the parent.
export const LESSON_FRAME_HEADERS = {
  "Content-Security-Policy":
    "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src blob: data:; media-src blob:; frame-src 'self'; connect-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none'; frame-ancestors 'self'",
  "X-Frame-Options": "SAMEORIGIN",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
};
