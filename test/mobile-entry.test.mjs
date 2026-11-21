import test from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { installEnvironment, offerInstall } from "../web/install.js";
import { bindWeekPager } from "../web/week-pager.js";
import { renderMobile, updateDaybook } from "../web/mobile.js";
import { mergePersonal } from "../web/personal-model.js";

const iphone = {
  userAgent:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1",
  platform: "iPhone",
  maxTouchPoints: 5,
};
const desktop = {
  userAgent:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15",
  platform: "MacIntel",
  maxTouchPoints: 0,
};
test("installation guidance targets Safari on iPhone and desktop-mode iPad, never installed apps or other browsers", () => {
  assert.deepEqual(
    installEnvironment(iphone, () => ({ matches: false })),
    { standalone: false, safariMobile: true },
  );
  assert.equal(
    installEnvironment({ ...desktop, maxTouchPoints: 5 }).safariMobile,
    true,
  );
  assert.equal(installEnvironment(desktop).safariMobile, false);
  assert.equal(
    installEnvironment({ ...iphone, standalone: true }).standalone,
    true,
  );
  assert.equal(
    installEnvironment(iphone, (query) => ({
      matches: query.includes("standalone"),
    })).standalone,
    true,
  );
  for (const token of [
    "CriOS/130",
    "FxiOS/130",
    "EdgiOS/130",
    "Instagram",
    "GSA/300",
  ])
    assert.equal(
      installEnvironment({
        ...iphone,
        userAgent: iphone.userAgent + " " + token,
      }).safariMobile,
      false,
    );
  assert.equal(
    installEnvironment({ userAgent: "Android Chrome/130 Safari/537.36" })
      .safariMobile,
    false,
  );
});

async function withBrowser(run) {
  const window = new Window();
  const replacements = {
    window,
    document: window.document,
    navigator: iphone,
    innerWidth: 390,
    matchMedia: () => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
    }),
    sessionStorage: window.sessionStorage,
  };
  const previous = new Map(
    Object.keys(replacements).map((k) => [
      k,
      Object.getOwnPropertyDescriptor(globalThis, k),
    ]),
  );
  for (const [k, value] of Object.entries(replacements))
    Object.defineProperty(globalThis, k, {
      configurable: true,
      writable: true,
      value,
    });
  try {
    await run(window);
  } finally {
    for (const [k, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, k, descriptor);
      else delete globalThis[k];
    }
    await window.happyDOM.abort();
  }
}

test("a source day without recognized week dates remains readable without inventing calendar dates", () =>
  withBrowser(async (window) => {
    const view = renderMobile(
      {
        kind: "daybook",
        weeks: [],
        filters: [],
        days: [{ key: "monday", label: "Понеділок", lessons: [] }],
      },
      { day() {}, addPersonal() {} },
    );
    window.document.body.append(view);
    assert.equal(view.querySelectorAll(".week-page").length, 1);
    assert.equal(view.querySelector(".date-button").dataset.day, "monday");
    assert.equal(view.querySelector(".date-button").textContent, "Понеділок");
  }));

test("confirmed no-lessons UI stays distinct from loading, errors, unknown days and personal-only weeks", () =>
  withBrowser(async (window) => {
    const model = {
      kind: "daybook",
      filters: [],
      weeks: [{ value: "10.26.2026", date: "2026-10-26" }],
      selectedWeek: "10.26.2026",
      days: [
        {
          key: "wed",
          date: "2026-10-28",
          lessons: [],
          noLessonsConfirmed: true,
        },
      ],
    };
    const actions = { day() {}, addPersonal() {} };
    const view = renderMobile(model, actions, { day: "2026-10-28" });
    window.document.body.append(view);
    assert.equal(
      view.querySelector(".diary-empty h2").textContent,
      "На цей день уроків немає",
    );
    for (const flags of [{ weekLoading: true }, { weekError: true }]) {
      updateDaybook(view, { ...model, ...flags }, actions, "2026-10-28");
      assert.equal(view.querySelector(".diary-empty"), null);
      assert.ok(view.querySelector(".week-load-status"));
    }
    const unknown = {
      ...model,
      days: [{ ...model.days[0], noLessonsConfirmed: false }],
    };
    updateDaybook(view, unknown, actions, "2026-10-28");
    assert.equal(view.querySelector(".diary-empty"), null);
    assert.match(
      view.querySelector(".empty-state").textContent,
      /не надав підтверджених даних/,
    );
    assert.doesNotMatch(
      view.querySelector(".day-heading").textContent,
      /0 уроків/,
    );
    updateDaybook(
      view,
      { ...unknown, sourceUnavailable: true },
      actions,
      "2026-10-28",
    );
    assert.match(
      view.querySelector(".empty-state").textContent,
      /Власних уроків/,
    );
    const withOwnLesson = mergePersonal(model, {
      available: true,
      revision: 1,
      homework: {},
      series: [
        {
          id: "11111111-1111-4111-8111-111111111111",
          versions: [
            {
              from: "2026-10-28",
              until: null,
              title: "Власний урок",
              start: "15:00",
              end: "16:00",
              weekly: true,
              notes: "",
            },
          ],
        },
      ],
    });
    updateDaybook(view, withOwnLesson, actions, "2026-10-28");
    assert.equal(view.querySelector(".diary-empty"), null);
    assert.equal(view.querySelectorAll(".lesson-card").length, 1);
    assert.match(
      view.querySelector(".lesson-card").textContent,
      /Власний урок/,
    );
  }));

test("installation gate preserves the URL, accepts explicit browser continuation, remembers it only for this tab and fails open for storage denial", () =>
  withBrowser(async (window) => {
    window.history.replaceState({}, "", "/?push=synthetic#daybook");
    const before = window.location.href;
    const waiting = offerInstall();
    assert.ok(window.document.getElementById("install-welcome"));
    assert.equal(
      window.document.querySelectorAll(".install-guide li").length,
      3,
    );
    window.document.querySelector(".install-continue").click();
    await waiting;
    assert.equal(window.location.href, before);
    assert.equal(window.document.querySelector(".install-welcome"), null);
    assert.equal(
      window.sessionStorage.getItem("vtoday-browser-continue"),
      "yes",
    );
    await offerInstall();
    assert.equal(window.document.querySelector(".install-welcome"), null);
    globalThis.sessionStorage = {
      getItem() {
        throw Error("denied");
      },
      setItem() {
        throw Error("denied");
      },
    };
    const denied = offerInstall();
    window.document.querySelector(".install-continue").click();
    await denied;
    assert.equal(
      window.document.documentElement.classList.contains("install-screen"),
      false,
    );
  }));

test("native calendar waits for finger release, keeps its viewport and respects outside navigation", () =>
  withBrowser(async (window) => {
    const doc = window.document,
      viewport = doc.createElement("div"),
      track = doc.createElement("div"),
      outside = doc.createElement("button");
    viewport.append(track);
    doc.body.append(viewport, outside);
    viewport.getBoundingClientRect = () => ({ width: 350 });
    const pages = Array.from({ length: 7 }, (_, i) => ({ date: "week-" + i }));
    const calls = [];
    const pager = bindWeekPager(viewport, track, {
      render: (w, active) => {
        const p = doc.createElement("div");
        p.textContent = w.date;
        p.dataset.active = String(active);
        return p;
      },
      commit: (w) => {
        calls.push(w.date);
        pager.update({ pages, current: w.date });
      },
    });
    pager.update({ pages, current: "week-3" });
    assert.equal(viewport.scrollLeft, 1050);
    const touch = (type) => {
      const e = new window.Event(type);
      Object.defineProperty(e, "touches", {
        value: type === "touchstart" ? [{}] : [],
      });
      viewport.dispatchEvent(e);
    };
    touch("touchstart");
    viewport.scrollLeft = 1400;
    viewport.dispatchEvent(new window.Event("scroll"));
    pager.update({ pages, current: "week-3" });
    viewport.dispatchEvent(new window.Event("scrollend"));
    await new Promise((r) => setTimeout(r, 200));
    assert.deepEqual(calls, []);
    touch("touchend");
    viewport.dispatchEvent(new window.Event("scrollend"));
    assert.deepEqual(calls, ["week-4"]);
    assert.equal(viewport.scrollLeft, 1400);
    assert.equal(doc.querySelector("div"), viewport);
    assert.equal(track.querySelectorAll("[aria-hidden=true]").length, 6);
    viewport.scrollLeft = 1550;
    viewport.dispatchEvent(new window.Event("scroll"));
    outside.dispatchEvent(
      new window.PointerEvent("pointerdown", { bubbles: true }),
    );
    viewport.dispatchEvent(new window.Event("scrollend"));
    assert.deepEqual(calls, ["week-4"]);
    pager.layout();
    assert.equal(viewport.scrollLeft, 1400);
    viewport.remove();
    viewport.scrollLeft = 1750;
    viewport.dispatchEvent(new window.Event("scroll"));
    viewport.dispatchEvent(new window.Event("scrollend"));
    await new Promise((r) => setTimeout(r, 200));
    assert.deepEqual(calls, ["week-4"]);
  }));

test("remount restores the selected week after scroll reset and discards only detached gesture state", () =>
  withBrowser(async (window) => {
    const doc = window.document;
    for (const phase of ["rest", "coasting", "held"]) {
      const viewport = doc.createElement("div"),
        track = doc.createElement("div"),
        pages = Array.from({ length: 17 }, (_, i) => ({ date: "week-" + i })),
        calls = [];
      let width = 350,
        current = "week-8";
      viewport.append(track);
      doc.body.append(viewport);
      viewport.getBoundingClientRect = () => ({ width });
      const pager = bindWeekPager(viewport, track, {
        render: (w) => {
          const node = doc.createElement("div");
          node.textContent = w.date;
          return node;
        },
        commit: (w) => {
          calls.push(w.date);
          current = w.date;
          pager.update({ pages, current });
        },
      });
      pager.update({ pages, current });
      if (phase === "coasting") {
        viewport.scrollLeft = 8.8 * width;
        viewport.dispatchEvent(new window.Event("scroll"));
        assert.equal(current, "week-9");
      } else if (phase === "held") {
        const e = new window.Event("touchstart");
        Object.defineProperty(e, "touches", { value: [{}] });
        viewport.dispatchEvent(e);
        viewport.dispatchEvent(
          new window.PointerEvent("pointerdown", {
            isPrimary: true,
            pointerType: "touch",
          }),
        );
      }
      const expectedCalls = [...calls];
      viewport.remove();
      // Browsers reset detached scrollers; the cached model survives.
      viewport.scrollLeft = 0;
      pager.update({ pages, current });
      width = 390; // It can also remount at a different device width.
      doc.body.append(viewport);
      pager.layout({ remounted: true });
      const index = pages.findIndex((w) => w.date === current);
      assert.equal(viewport.scrollLeft, index * width, phase);
      viewport.dispatchEvent(new window.Event("scroll"));
      viewport.dispatchEvent(new window.Event("scrollend"));
      assert.deepEqual(
        calls,
        expectedCalls,
        "restoration must not select an old week",
      );
      // Stale touching/pointer/coasting flags must not block the next gesture.
      viewport.scrollLeft = (index + 0.8) * width;
      viewport.dispatchEvent(new window.Event("scroll"));
      assert.equal(current, pages[index + 1].date);
      viewport.scrollLeft = (index + 1) * width;
      viewport.dispatchEvent(new window.Event("scrollend"));
      viewport.remove();
    }
  }));

test("native calendar activates data during coasting without changing snap targets or position", () =>
  withBrowser(async (window) => {
    const doc = window.document,
      viewport = doc.createElement("div"),
      track = doc.createElement("div");
    viewport.append(track);
    doc.body.append(viewport);
    viewport.getBoundingClientRect = () => ({ width: 350 });
    const pages = Array.from({ length: 9 }, (_, i) => ({ date: "week-" + i }));
    let renders = 0;
    const calls = [];
    const pager = bindWeekPager(viewport, track, {
      render: (w) => {
        renders++;
        const p = doc.createElement("div");
        p.textContent = w.date;
        return p;
      },
      commit: (w) => {
        calls.push(w.date);
        pager.update({ pages, current: w.date });
        pager.layout();
      },
    });
    pager.update({ pages, current: "week-3" });
    const originalPages = [...track.children],
      originalContent = [...track.children].map((n) => n.firstElementChild),
      originalRenders = renders;
    const scroll = (page) => {
      viewport.scrollLeft = page * 350;
      viewport.dispatchEvent(new window.Event("scroll"));
      assert.equal(viewport.scrollLeft, page * 350);
      assert.equal(renders, originalRenders);
      assert.deepEqual([...track.children], originalPages);
      assert.deepEqual(
        [...track.children].map((n) => n.firstElementChild),
        originalContent,
      );
    };
    const touch = (type) => {
      const e = new window.Event(type);
      Object.defineProperty(e, "touches", {
        value: type === "touchstart" ? [{}] : [],
      });
      viewport.dispatchEvent(e);
    };
    touch("touchstart");
    scroll(4.12);
    viewport.dispatchEvent(new window.Event("pointercancel"));
    assert.deepEqual(calls, []); // Native pointer cancellation isn't release.
    touch("touchend");
    assert.deepEqual(calls, ["week-4"]); // No scrollend has happened.
    assert.equal(renders, originalRenders);
    pager.update({ pages, current: "week-4" }); // Source response mid-coast.
    scroll(4.51);
    assert.deepEqual(calls, ["week-4"]);
    scroll(4.6);
    assert.deepEqual(calls, ["week-4", "week-5"]);
    scroll(4.49);
    assert.deepEqual(calls, ["week-4", "week-5"]); // Boundary hysteresis.
    scroll(4.42);
    assert.deepEqual(calls, ["week-4", "week-5", "week-4"]);
    touch("touchstart"); // A second finger gesture catches native momentum.
    scroll(3.2);
    assert.equal(calls.length, 3);
    touch("touchend");
    assert.deepEqual(calls, ["week-4", "week-5", "week-4", "week-3"]);
    scroll(3);
    viewport.dispatchEvent(new window.Event("scrollend"));
    assert.equal(renders, originalRenders + pages.length);
    assert.equal(viewport.scrollLeft, 1050);
    assert.deepEqual([...track.children], originalPages);
    assert.equal(calls.length, 4); // Rest only reconciles, no duplicate load.
  }));

test("final native snap corrects an early selection and defers page-window recentering until rest", () =>
  withBrowser(async (window) => {
    const doc = window.document,
      viewport = doc.createElement("div"),
      track = doc.createElement("div");
    viewport.append(track);
    doc.body.append(viewport);
    viewport.getBoundingClientRect = () => ({ width: 350 });
    const all = Array.from({ length: 12 }, (_, i) => ({ date: "week-" + i })),
      calls = [];
    const pager = bindWeekPager(viewport, track, {
      render: (w) => {
        const p = doc.createElement("div");
        p.textContent = w.date;
        return p;
      },
      commit: (w) => {
        calls.push(w.date);
        const i = all.indexOf(w);
        pager.update({ pages: all.slice(i - 3, i + 4), current: w.date });
      },
    });
    pager.update({ pages: all.slice(0, 7), current: "week-3" });
    const originalPages = [...track.children];
    viewport.scrollLeft = 5.7 * 350;
    viewport.dispatchEvent(new window.Event("scroll"));
    assert.deepEqual(calls, ["week-6"]);
    assert.deepEqual([...track.children], originalPages);
    assert.equal(viewport.scrollLeft, 5.7 * 350);
    // The browser's final snap remains authoritative, including correction
    // within the hysteresis band that didn't cause a separate early update.
    viewport.scrollLeft = 5 * 350;
    viewport.dispatchEvent(new window.Event("scrollend"));
    assert.deepEqual(calls, ["week-6", "week-5"]);
    assert.notEqual(track.firstElementChild, originalPages[0]);
    assert.equal(track.children[3].dataset.week, "week-5");
    assert.equal(viewport.scrollLeft, 1050);
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(calls.length, 2);
  }));
