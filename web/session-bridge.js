// Upgrade legacy SameSite=Strict cookies without creating a new account actor.
// A same-origin fetch can present Strict cookies and renew them to Lax first.
fetch(location.href, { credentials: "same-origin", cache: "no-store" })
  .then((response) => {
    if (!response.ok) throw new Error("session-bridge-unavailable");
    response.body?.cancel().catch(() => {});
    // replace(href) can be a same-document navigation when a hash is present.
    location.reload();
  })
  .catch(() => {
    document.body.textContent = "Не вдалося відновити з’єднання. ";
    const retry = document.createElement("button");
    retry.type = "button";
    retry.textContent = "Спробувати ще раз";
    retry.addEventListener("click", () => location.reload());
    document.body.append(retry);
  });
