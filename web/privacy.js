import { inputMode } from "./input-mode.js";

inputMode(document);

window.addEventListener("pagehide", () => {
  try {
    sessionStorage.setItem("vtoday-privacy-return", "1");
  } catch {}
});
const contact = document.getElementById("privacy-contact");
try {
  const response = await fetch("/api/privacy", {
    cache: "no-store",
    credentials: "omit",
  });
  if (!response.ok) throw new Error();
  const info = await response.json();
  if (
    typeof info.contact !== "string" ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(info.contact)
  )
    throw new Error();
  const link = document.createElement("a");
  link.textContent = info.contact;
  link.href = "mailto:" + encodeURIComponent(info.contact);
  contact.replaceChildren(link);
} catch {
  contact.textContent =
    "Контакт зараз недоступний. Спробуй оновити сторінку пізніше.";
}
