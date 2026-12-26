import test from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { readFile } from "node:fs/promises";
import { defaultValues as defaultFilterValues, todayISO } from "../web/ui.js";
import {
  DiaryWeeks,
  weekContext,
  weekPreview,
  modelWeek,
  launchDay,
  diaryWeekTarget,
} from "../web/diary-weeks.js";
import { parseDaybook } from "../src/student-view.mjs";
import { daybookFixture, emptyDaybookFixture } from "./student-fixtures.mjs";
import { SchoolClient } from "../src/school-client.mjs";
import { Resources } from "../src/document.mjs";
import { Cache } from "../src/cache.mjs";
import { Features } from "../src/features.mjs";
import {
  loadPersonal,
  rememberPersonal,
  peekPersonal,
} from "../web/personal.js";

const source = () => {
  const client = new SchoolClient();
  client.ownPupil = "123";
  return parseDaybook(daybookFixture(), {
    url: "https://school-today.com/PupilDaybook",
    resources: new Resources(client),
    ownPupil: "123",
  });
};
test("new launches use Kyiv's calendar date across midnight, DST and year boundaries", () => {
  for (const [instant, date] of [
    ["2026-10-18T20:59:59Z", "2026-10-18"],
    ["2026-10-18T21:00:00Z", "2026-10-19"],
    ["2026-10-25T21:59:59Z", "2026-10-25"],
    ["2026-10-25T22:00:00Z", "2026-10-26"],
    ["2026-12-31T22:00:00Z", "2027-01-01"],
  ])
    assert.equal(todayISO(new Date(instant)), date);
  assert.equal(launchDay("2026-10-23"), "2026-10-23");
  assert.equal(launchDay("2026-10-24"), "2026-10-23");
  assert.equal(launchDay("2026-10-25"), "2026-10-26");
  assert.equal(launchDay("2026-10-24", true), "2026-10-24");
  assert.equal(launchDay("2026-10-25", true), "2026-10-25");
});
test("launch week targets use the requested date and source selectors, never the template's selected week", () => {
  const model = source(),
    before = JSON.stringify(model);
  const target = diaryWeekTarget(model, "2026-10-23");
  assert.equal(target.week, "2026-10-19");
  assert.equal(target.day, "2026-10-23");
  assert.equal(target.sourceWeek, "10.19.2026");
  assert.equal(target.context, weekContext(model));
  assert.equal(target.filterId, model.weekFilter.id);
  const missing = diaryWeekTarget(model, "2026-11-02");
  assert.equal(missing.week, "2026-11-02");
  assert.equal(missing.sourceWeek, undefined);
  assert.equal(missing.personalOnly, false);
  const preview = weekPreview(
    model,
    { date: missing.week, value: missing.week },
    null,
  );
  assert.equal(modelWeek(preview.value), missing.week);
  assert.equal(preview.value.days.flatMap((d) => d.lessons).length, 0);
  assert.equal(preview.value.weekLoading, true);
  assert.equal(JSON.stringify(model), before);
});
test("empty School Today weeks pass the same week/context checks and cache without extra source reads", async () => {
  let reads = 0;
  const client = new SchoolClient({
    fetchImpl: async () => {
      reads++;
      return new Response(emptyDaybookFixture(), {
        headers: { "Content-Type": "text/html" },
      });
    },
  });
  client.ownPupil = "123";
  const s = { client, resources: new Resources(client), cache: new Cache() };
  const model = parseDaybook(emptyDaybookFixture(), {
    url: "https://school-today.com/PupilDaybook",
    resources: s.resources,
    ownPupil: "123",
  });
  const features = new Features({ persist: async () => {} });
  const context = model.filters.find((f) => f !== model.weekFilter);
  const filter = () =>
    features.filter(
      s,
      model.weekFilter.id,
      defaultFilterValues(model.weekFilter),
      {
        contextFilter: {
          resourceId: context.id,
          values: defaultFilterValues(context),
        },
      },
    );
  const result = await filter();
  assert.equal(modelWeek(result.value), "2026-10-26");
  assert.equal(weekContext(result.value), weekContext(source()));
  assert.equal(result.value.days[2].noLessonsConfirmed, true);
  const cache = new DiaryWeeks();
  cache.remember(weekContext(model), modelWeek(model), result);
  assert.equal(cache.get(weekContext(model), "2026-10-26"), result);
  assert.equal((await filter()).cached, true);
  assert.equal(reads, 1);
});
test("week preview updates all dates, never re-labels last week's School lessons, and separates class/period caches", () => {
  const model = source(),
    before = JSON.stringify(model),
    week = model.weeks[1];
  const preview = weekPreview(model, week, null);
  assert.equal(modelWeek(preview.value), "2026-10-19");
  assert.equal(preview.value.days[0].date, "2026-10-19");
  assert.equal(preview.value.days.at(-1).date, "2026-10-25");
  assert.equal(preview.value.days.flatMap((d) => d.lessons).length, 0);
  assert.equal(preview.value.weekLoading, true);
  assert.equal(JSON.stringify(model), before);
  const changed = structuredClone(model);
  changed.filters[0].fields
    .find((f) => f.name === "SchoolPeriodID")
    .options.forEach((o) => (o.selected = o.value === "2"));
  assert.notEqual(weekContext(model), weekContext(changed));
  assert.equal(weekContext(model), weekContext(preview.value));
});
test("week request coalescing runs one in-flight read and only the latest queued target, and cannot reuse another account's in-flight work", async () => {
  const cache = new DiaryWeeks();
  let release;
  const calls = [];
  const first = cache.load("a", () => {
    calls.push("a");
    return new Promise((r) => (release = r));
  });
  await Promise.resolve();
  const skipped = cache.load("b", () => {
    calls.push("b");
    return "b";
  });
  const final = cache.load("c", () => {
    calls.push("c");
    return "c";
  });
  assert.equal(await skipped, null);
  release("a");
  assert.equal(await first, "a");
  assert.equal(await final, "c");
  assert.deepEqual(calls, ["a", "c"]);
  await new Promise((r) => setImmediate(r));
  const result = {
    value: { kind: "daybook" },
    updatedAt: new Date().toISOString(),
  };
  cache.remember("term1", "2026-10-19", result);
  assert.equal(cache.get("term1", "2026-10-19"), result);
  assert.equal(cache.get("term2", "2026-10-19"), undefined);
  assert.equal(cache.fresh({ ...result, stale: true }), false);
  cache.clear();
  assert.equal(cache.get("term1", "2026-10-19"), undefined);
  let finish;
  const old = cache.load("same-key", () => new Promise((r) => (finish = r)));
  await Promise.resolve();
  const discarded = cache.load("discard", () => "never");
  cache.clear();
  const otherAccount = cache.load("same-key", () => "new-account");
  assert.notEqual(otherAccount, old);
  assert.equal(await discarded, null);
  finish("old-account");
  assert.equal(await old, "old-account");
  assert.equal(await otherAccount, "new-account");
});
test("simultaneous personal refreshes are deduplicated and an older response cannot undo a newly saved lesson revision", async () => {
  const scope = "synthetic-week-own-scope";
  let release,
    calls = 0;
  const api = async () => {
    calls++;
    return new Promise((r) => (release = r));
  };
  const first = loadPersonal(api, scope),
    second = loadPersonal(api, scope, { force: true });
  assert.equal(calls, 1);
  await rememberPersonal(scope, {
    available: true,
    revision: 2,
    series: [],
    homework: {},
  });
  release({ available: true, revision: 1, series: [], homework: {} });
  assert.equal((await first).revision, 2);
  assert.equal((await second).revision, 2);
  assert.equal(peekPersonal(scope).revision, 2);
});
test("week filter uses a complete verified term/class URL cache, revisits use TTL, refresh really fetches, and forged context is blocked", async () => {
  const seen = [],
    client = new SchoolClient({
      fetchImpl: async (url) => {
        seen.push(new URL(url));
        return new Response(daybookFixture("10.19.2026"), {
          headers: { "Content-Type": "text/html" },
        });
      },
    });
  client.ownPupil = "123";
  const s = { client, resources: new Resources(client), cache: new Cache() };
  const model = parseDaybook(daybookFixture(), {
    url: "https://school-today.com/PupilDaybook",
    resources: s.resources,
    ownPupil: "123",
  });
  const features = new Features({ persist: async () => {} }),
    context = model.filters.find((f) => f.id !== model.weekFilter.id);
  const options = {
    contextFilter: {
      resourceId: context.id,
      values: { ClassID: "1", SchoolPeriodID: "1" },
    },
  };
  await features.filter(
    s,
    model.weekFilter.id,
    { WeekDay: "10.19.2026" },
    options,
  );
  await features.filter(
    s,
    model.weekFilter.id,
    { WeekDay: "10.19.2026" },
    options,
  );
  assert.equal(seen.length, 1);
  assert.equal(seen[0].searchParams.get("SchoolPeriodID"), "1");
  assert.equal(seen[0].searchParams.get("ClassID"), "1");
  await features.filter(
    s,
    model.weekFilter.id,
    { WeekDay: "10.19.2026" },
    { ...options, force: true },
  );
  assert.equal(seen.length, 2);
  await features.filter(
    s,
    model.weekFilter.id,
    { WeekDay: "10.19.2026" },
    {
      contextFilter: {
        resourceId: context.id,
        values: { ClassID: "1", SchoolPeriodID: "2" },
      },
    },
  );
  assert.equal(seen.length, 3);
  assert.equal(seen[2].searchParams.get("SchoolPeriodID"), "2");
  await assert.rejects(
    features.filter(
      s,
      model.weekFilter.id,
      { WeekDay: "10.19.2026" },
      {
        contextFilter: {
          resourceId: context.id,
          values: { ClassID: "999", SchoolPeriodID: "1" },
        },
      },
    ),
  );
  assert.equal(seen.length, 3);
});
test("PWA icons are opaque correctly-sized PNGs with no black outer margin, stable application identity and separate maskable purpose", async () => {
  for (const [file, size] of [
    ["icon-192.png", 192],
    ["icon-512.png", 512],
    ["apple-touch-icon.png", 180],
    ["apple-touch-icon-167.png", 167],
    ["apple-touch-icon-152.png", 152],
    ["favicon-32.png", 32],
    ["icon-maskable-512.png", 512],
  ]) {
    const path = new URL("../web/" + file, import.meta.url),
      meta = await sharp(await readFile(path)).metadata();
    assert.equal(meta.width, size);
    assert.equal(meta.height, size);
    assert.equal(meta.hasAlpha, false);
    const { data, info } = await sharp(await readFile(path))
      .raw()
      .toBuffer({ resolveWithObject: true });
    for (const [x, y] of [
      [0, 0],
      [size - 1, 0],
      [0, size - 1],
      [size - 1, size - 1],
      [Math.floor(size / 2), 0],
    ]) {
      const p = data.subarray(
        (y * size + x) * info.channels,
        (y * size + x) * info.channels + 3,
      );
      assert.ok(Math.max(...p) > 35, file + " has a filled blue edge");
    }
  }
  const manifest = JSON.parse(
    await readFile(new URL("../web/manifest.webmanifest", import.meta.url)),
  );
  assert.equal(manifest.id, "/");
  assert.equal(manifest.start_url, "/");
  assert.equal(manifest.scope, "/");
  assert.ok(manifest.icons.some((i) => i.purpose === "maskable"));
  assert.ok(!manifest.icons.some((i) => i.src.includes("icon.svg")));
});

test("a shared offline diary read cannot authorize personal changes from cache", async () => {
  const scope = "offline-editor";
  await rememberPersonal(scope, {
    revision: 3,
    available: true,
    series: [],
    homework: {},
  });
  let calls = 0;
  const api = async () => {
    calls++;
    throw { network: true };
  };
  const reader = loadPersonal(api, scope, { force: true });
  const writer = loadPersonal(api, scope, { requireFresh: true });
  await assert.rejects(writer, (error) => error.network === true);
  assert.equal((await reader).revision, 3);
  assert.equal(calls, 1);
});

test("period discovery keeps week handles local to the verified class, period and account", async () => {
  const dates = new DiaryWeeks(),
    first = source(),
    second = source();
  const field = second.filters[0].fields.find(
    (f) => f.name === "SchoolPeriodID",
  );
  field.options.forEach((o) => (o.selected = o.value === "2"));
  second.weeks = [{ value: "01.11.2027", date: "2027-01-11" }];
  second.selectedWeek = "01.11.2027";
  dates.indexPeriod(second);
  const target = await dates.resolvePeriod(
    second,
    "2026-10-14",
    async (data) => {
      assert.equal(data.values.SchoolPeriodID, "1");
      return { value: first };
    },
  );
  assert.equal(target.context, weekContext(first));
  assert.equal(target.contextFilter.values.SchoolPeriodID, "1");
  assert.equal(target.sourceWeek, "10.12.2026");
  const combined = dates.calendar(first);
  assert.equal(combined.weeks.length, 3);
  assert.equal(combined.weeks.at(-1).otherPeriod, true);
  assert.equal(
    dates.knownPeriod(combined, "2027-01-12").sourceWeek,
    "01.11.2027",
  );
  assert.equal(diaryWeekTarget(combined, "2027-01-11").sourceWeek, undefined);
  assert.equal(
    (await dates.resolvePeriod(combined, "2027-01-11", assert.fail)).context,
    weekContext(second),
  );
  assert.equal(
    await dates.resolvePeriod(first, "2026-12-28", assert.fail),
    undefined,
  );
  dates.clear();
  const boundary = dates.calendar(second);
  assert.equal(boundary.weeks.filter((w) => !w.personalOnly).length, 1);
  assert.equal(boundary.weeks[0].date, "2027-01-04");
  assert.equal(dates.knownPeriod(second, "2026-10-14"), undefined);
  const wrong = structuredClone(first);
  wrong.filters[0].fields.find((f) => f.name === "ClassID").options[0].value =
    "3";
  await assert.rejects(
    () =>
      dates.resolvePeriod(second, "2026-10-14", async () => ({ value: wrong })),
    { code: "source-week-unexpected" },
  );
  assert.equal(
    await dates.resolvePeriod(second, "2026-10-14", async () => {
      dates.clear();
      return { value: first };
    }),
    undefined,
  );
  assert.equal(dates.periods.size, 0);
});
