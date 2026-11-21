import test from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { mountLaboratory, renderLaboratory } from "../web/laboratory.js";
import { richEditor } from "../web/laboratory-editor.js";
const lesson = {
  resourceId: "opaque-lesson",
  title: "Synthetic lesson",
  revision: "v1",
  values: { Name: "Synthetic lesson", DescriptionString: "", Homework: "" },
  files: [],
};
const settle = () => new Promise((r) => setImmediate(r));
async function fixture(work, options = {}) {
  const w = new Window(),
    previous = { document: globalThis.document, window: globalThis.window };
  Object.assign(globalThis, { document: w.document, window: w });
  const root = renderLaboratory();
  document.body.append(root);
  try {
    await work({
      root,
      window: w,
      mount: (api) =>
        mountLaboratory(
          root,
          api,
          { authenticated: true, admin: { role: "user" } },
          () => true,
          {
            target: { type: "edit", id: "opaque-lesson" },
            ...options,
          },
        ),
      status: () => root.querySelector("[role=status]"),
      click: (label) =>
        [
          ...(document.querySelector("dialog[open]") || root).querySelectorAll(
            "button",
          ),
        ]
          .find((b) => b.textContent === label)
          ?.click(),
      settle,
    });
  } finally {
    for (const d of document.querySelectorAll("dialog")) d.close();
    root.remove();
    await settle();
    Object.assign(globalThis, previous);
    await w.happyDOM.abort();
  }
}
test("laboratory immediately announces a pending read, shows a spinner and clears busy state on success", () =>
  fixture(
    async (f) => {
      let release;
      const mounted = f.mount(() => new Promise((r) => (release = r)));
      assert.equal(f.status().dataset.state, "loading");
      assert.ok(f.status().querySelector(".laboratory-spinner"));
      assert.equal(
        f.root.querySelector(".lab-pane").getAttribute("aria-busy"),
        "true",
      );
      release({ courses: [] });
      await mounted;
      assert.equal(f.status().dataset.state, "success");
      assert.equal(f.status().querySelector(".laboratory-spinner"), null);
      assert.match(f.status().textContent, /Список завантажено/);
    },
    { target: { type: "courses" } },
  ));
for (const [name, error, state, phrase] of [
  ["403", { code: "access-denied", status: 403 }, "forbidden", /Немає доступу/],
  [
    "unknown403",
    { code: "request-failed", status: 403 },
    "forbidden",
    /Немає доступу/,
  ],
  [
    "404",
    { code: "source-not-found", status: 404 },
    "not-found",
    /Об’єкт не знайдено/,
  ],
  [
    "network",
    { code: "offline", network: true },
    "network",
    /Мережева помилка/,
  ],
  [
    "upstream network",
    { code: "upstream-network-unavailable" },
    "network",
    /Мережева помилка/,
  ],
  [
    "server",
    { code: "upstream-request-failed", status: 502 },
    "error",
    /Не вдалося виконати дію/,
  ],
])
  test(
    "fullscreen " + name + " has a readable reason and only explicit GET retry",
    () =>
      fixture(async (f) => {
        let attempts = 0;
        const calls = [];
        await f.mount(async (path, o) => {
          calls.push(o.method || "GET");
          if (++attempts === 1) throw error;
          return lesson;
        });
        assert.equal(f.status().dataset.state, state);
        const modal = document.querySelector("dialog[open]");
        assert.ok(modal.classList.contains("lab-overlay"));
        assert.match(modal.textContent, phrase);
        assert.equal(attempts, 1);
        f.click("Повторити читання");
        await settle();
        assert.equal(attempts, 2);
        assert.ok(f.root.querySelector("form"));
        assert.ok(calls.every((m) => m === "GET"));
      }),
  );
test("read timeout aborts, ignores late completion and allows manual GET retry", () =>
  fixture(
    async (f) => {
      let release,
        signal,
        attempts = 0;
      await f.mount(async (_, o) => {
        if (++attempts === 1) {
          signal = o.signal;
          return new Promise((r) => (release = r));
        }
        return lesson;
      });
      assert.equal(f.status().dataset.state, "timeout");
      assert.equal(signal.aborted, true);
      release(lesson);
      await settle();
      assert.equal(f.status().dataset.state, "timeout");
      f.click("Повторити читання");
      await settle();
      assert.equal(attempts, 2);
      assert.equal(f.status().dataset.state, "success");
    },
    { readTimeoutMs: 15 },
  ));
for (const hung of [false, true])
  test(
    "uncertain " +
      (hung ? "hung " : "") +
      "write is never replayed and can retry reading only",
    () =>
      fixture(
        async (f) => {
          const calls = [];
          let signal;
          await f.mount(async (path, o) => {
            calls.push({ path, method: o.method || "GET" });
            if (path.includes("/lesson?")) return lesson;
            if (path.endsWith("/preview"))
              return {
                ...lesson,
                confirmationId: "one-use",
                removed: [],
                files: [],
              };
            if (path.endsWith("/confirm")) {
              signal = o.signal;
              if (hung) return new Promise(() => {});
              throw { code: "offline", network: true };
            }
            return {};
          });
          f.root.querySelector("input[type=checkbox]").checked = true;
          f.root
            .querySelector("form")
            .dispatchEvent(new f.window.Event("submit", { cancelable: true }));
          await settle();
          f.click("Підтвердити запис");
          if (hung) await new Promise((r) => setTimeout(r, 30));
          else await settle();
          assert.equal(f.status().dataset.state, hung ? "timeout" : "network");
          assert.match(
            document.querySelector("dialog[open]").textContent,
            /Результат запису може бути невідомим/,
          );
          assert.equal(
            calls.filter((c) => c.path.endsWith("/confirm")).length,
            1,
          );
          assert.equal(
            f.root.querySelector("button[type=submit]").disabled,
            true,
          );
          if (hung) assert.equal(signal.aborted, true);
          f.click("Повторити читання");
          await settle();
          assert.equal(
            calls.filter((c) => c.path.endsWith("/confirm")).length,
            1,
          );
          assert.equal(calls.at(-1).method, "GET");
          assert.equal(f.status().dataset.state, "success");
        },
        { readTimeoutMs: hung ? 15 : 90000 },
      ),
  );
test("source timeout differs from connection failure and mutations have one network attempt", async () => {
  const { SchoolClient } = await import("../src/school-client.mjs");
  for (const [failure, code] of [
    [new DOMException("synthetic", "TimeoutError"), "upstream-request-timeout"],
    [new TypeError("synthetic"), "upstream-network-unavailable"],
  ]) {
    let calls = 0;
    const client = new SchoolClient({
      readAttempts: 1,
      fetchImpl: async () => {
        calls++;
        throw failure;
      },
    });
    client.authPosts.add("/Account/Login");
    await assert.rejects(
      () =>
        client.request("/Account/Login", {
          auth: true,
          method: "POST",
          body: "",
        }),
      { code },
    );
    assert.equal(calls, 1);
  }
});
test("rich editor keeps untouched source losslessly and refuses to execute unsupported media/scripts", () =>
  fixture(async () => {
    const html =
        '<section class="native"><p>Keep <strong>formatting</strong></p><img src="https://evil.test/image" onerror="window.bad=true"><script>window.bad=true</script></section>',
      editor = richEditor(html, { label: "Content" });
    document.body.append(editor.root);
    assert.equal(editor.value, html);
    assert.equal(editor.root.querySelector("img,script"), null);
    assert.equal(editor.root.querySelector("textarea").hidden, true);
    const frame = editor.root.querySelector("iframe");
    if (frame) assert.equal(frame.getAttribute("sandbox"), "allow-same-origin");
    assert.equal(editor.root.dataset.mode, "rich");
    assert.equal(window.bad, undefined);
  }));
test("rich text tracks draft edits and navigation asks before discarding them", () =>
  fixture(async (f) => {
    await f.mount(async () => lesson);
    const input = f.root.querySelector("[name=Name]");
    input.value = "Changed";
    input.dispatchEvent(new f.window.Event("input"));
    const leaving = f.root.beforeLeave();
    await settle();
    assert.match(
      document.querySelector("dialog[open]").textContent,
      /незбережені зміни/,
    );
    f.click("Продовжити редагування");
    assert.equal(await leaving, false);
    assert.equal(input.value, "Changed");
  }));
