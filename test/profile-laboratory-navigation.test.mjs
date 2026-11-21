import test from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { renderMobile } from "../web/mobile.js";
import { bottomNav, primaryFor } from "../web/ui.js";

for (const [authenticated, role] of [
  [true, "owner"],
  [true, "admin"],
  [true, "user"],
  [true, undefined],
  [false, undefined],
])
  test(`profile access for ${authenticated ? role || "authenticated without role" : "guest"}`, () => {
    const window = new Window(),
      previous = globalThis.document;
    globalThis.document = window.document;
    try {
      const calls = [];
      const root = renderMobile(
        { kind: "profile", name: "Synthetic pupil" },
        { laboratory: () => calls.push("laboratory") },
        { session: { authenticated, admin: { role } } },
      );
      const buttons = [...root.querySelectorAll("button")];
      const lab = buttons.find((b) => b.textContent === "Лабораторія");
      const admin = buttons.find((b) => b.textContent === "Адмінпанель");
      assert.equal(!!admin, ["owner", "admin"].includes(role));
      assert.equal(!!lab, authenticated);
      if (admin) assert.equal(admin.nextElementSibling, lab);
      if (lab) {
        assert.equal(
          lab.querySelector("svg path").getAttribute("d"),
          "M9 3h6M10 3v6L4 20h16L14 9V3M7 15h10",
        );
        lab.click();
        assert.deepEqual(calls, ["laboratory"]);
      }
      const sections = [
        "daybook",
        "diary",
        "other",
        "profile",
        "laboratory",
      ].map((id) => ({ id, available: true }));
      const nav = bottomNav(
        sections,
        {},
        primaryFor({ id: "laboratory", primary: "laboratory" }),
      );
      assert.deepEqual(
        [...nav.querySelectorAll("button")].map((b) => b.dataset.primary),
        ["daybook", "diary", "other", "profile"],
      );
      assert.equal(
        nav.querySelector('[aria-current="page"]').dataset.primary,
        "profile",
      );
      assert.equal(nav.style.getPropertyValue("--tab-count"), "4");
    } finally {
      globalThis.document = previous;
      window.happyDOM.abort();
    }
  });
