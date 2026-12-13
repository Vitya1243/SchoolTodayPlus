import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { rm } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { tmpdir } from "node:os";
import {
  config,
  origin,
  directory,
  stats,
} from "../test/admin-cloud-fixture.mjs";
const mf = new Miniflare(convertV4MiniflareOptions(config));
await mf.ready;
let checks = 0,
  stage = "bootstrap";
const check = (v, s) => {
  assert.ok(v, s);
  checks++;
};
async function agent() {
  const cookies = new Map();
  const a = {
    token: "",
    csrf: "",
    async call(
      path,
      { method = "GET", data, headers = {}, originHeader = origin } = {},
    ) {
      const r = await mf.dispatchFetch(origin + path, {
        method,
        headers: {
          Cookie: [...cookies].map(([k, v]) => k + "=" + v).join("; "),
          "X-vToday-Session": a.token,
          "X-CSRF-Token": a.csrf,
          ...(method === "POST"
            ? { Origin: originHeader, "Content-Type": "application/json" }
            : {}),
          ...headers,
        },
        body: data === undefined ? undefined : JSON.stringify(data),
      });
      for (const c of r.headers.getSetCookie()) {
        const [k, v] = c.split(";")[0].split("=");
        if (v) cookies.set(k, v);
        else cookies.delete(k);
      }
      let text = await r.text(),
        value;
      try {
        value = JSON.parse(text);
      } catch {}
      if (value?.clientToken) {
        a.token = value.clientToken;
        a.csrf = value.csrf;
      }
      return { status: r.status, value, text, headers: r.headers };
    },
  };
  const r = await a.call("/");
  const boot = JSON.parse(
    r.text.match(/<script id="bootstrap"[^>]*>([\s\S]*?)<\/script>/)[1],
  );
  a.token = boot.clientToken;
  a.csrf = boot.csrf;
  return a;
}
const login = (a, email, password = "synthetic-password") =>
  a.call("/api/auth/login", {
    method: "POST",
    data: { Email: email, Password: password, RememberMe: true },
  });
const write = (a, action, data) =>
  a.call("/api/admin/" + action, {
    method: "POST",
    data: { ...data, confirm: true },
  });
try {
  const canvas = await mf.dispatchFetch(origin + "/lesson-frame.html");
  check(
    canvas.status === 200 &&
      canvas.headers.get("X-Frame-Options") === "SAMEORIGIN",
    "empty material canvas is same-origin frameable",
  );
  check(
    canvas.headers
      .get("Content-Security-Policy")
      ?.includes("script-src 'none'") &&
      canvas.headers
        .get("Content-Security-Policy")
        ?.includes("connect-src 'none'"),
    "material canvas blocks scripts and network",
  );
  const versionResponse = await mf.dispatchFetch(origin + "/api/shell-version");
  const version = await versionResponse.json();
  check(
    versionResponse.status === 200 &&
      versionResponse.headers.get("Cache-Control") === "no-store" &&
      /^\/start\.[a-f0-9]{16}\.js$/.test(version.entry),
    "public shell metadata is fresh and contains no identity",
  );
  const entry = await mf.dispatchFetch(origin + version.entry);
  check(
    entry.status === 200 && (await entry.text()).length > 1000,
    "content-addressed shell is deployed as a static asset",
  );
  const guest = await agent();
  check(
    (await guest.call("/api/admin/overview")).status === 401,
    "guest denied",
  );
  const publicInfo = await guest.call("/api/privacy");
  check(
    publicInfo.value.contact === "contact@example.invalid",
    "public contact available without authentication",
  );
  check(
    !publicInfo.text.includes("alpha@"),
    "public contact exposes no owner e-mail",
  );
  const owner = await agent(),
    user = await agent(),
    delegate = await agent(),
    second = await agent();
  stage = "verified identities";
  let r = await login(owner, "alpha@example.invalid");
  check(
    r.status === 200 && r.value.authenticated && r.value.admin.role === "owner",
    "source login earns owner role",
  );
  r = await login(user, "beta@example.invalid");
  check(
    r.value.authenticated && r.value.admin.role === "user",
    "ordinary user earns no admin role",
  );
  await login(delegate, "gamma@example.invalid");
  check(
    r.value.firstLogin === true,
    "first successful login offers onboarding",
  );
  check(
    !(await user.call("/api/session")).value.firstLogin,
    "session restore skips onboarding",
  );
  check(
    !(await login(second, "beta@example.invalid")).value.firstLogin,
    "existing account on another device skips onboarding",
  );
  for (const action of [
    "overview",
    "users",
    "system",
    "management",
    "user?id=" + "a".repeat(64),
  ])
    check(
      (await user.call("/api/admin/" + action)).status === 403,
      "ordinary user denied " + action,
    );
  check(
    (await write(user, "contact", { email: "ordinary@example.invalid" }))
      .status === 403,
    "ordinary user cannot change administrative settings",
  );
  for (const path of [
    "/api/laboratory",
    "/api/laboratory/own-record",
    "/api/laboratory/lesson?resourceId=synthetic",
    "/api/laboratory/catalog",
    "/api/laboratory/outline?resourceId=synthetic",
    "/api/laboratory/new?resourceId=synthetic",
    "/api/laboratory/material?resourceId=synthetic",
    "/api/laboratory/agenda",
    "/api/laboratory/recover",
  ]) {
    check(
      (await guest.call(path)).status === 401,
      "guest denied laboratory read",
    );
  }
  for (const action of [
    "course-state",
    "preview",
    "create-preview",
    "delete-preview",
    "confirm",
    "cancel",
  ]) {
    check(
      (
        await guest.call("/api/laboratory/" + action, {
          method: "POST",
          data: {},
        })
      ).status === 401,
      "guest denied laboratory mutation",
    );
  }
  check(
    (
      await user.call("/api/laboratory/cancel", {
        method: "POST",
        data: { confirmationId: "absent-synthetic" },
      })
    ).status === 200,
    "ordinary user can call Laboratory without upstream writes",
  );
  r = await user.call("/api/laboratory/own-record");
  check(
    r.status === 200 &&
      r.value.pupil.startDate === "2020-09-01T00:00:00" &&
      Object.keys(r.value.pupil).length === 3 &&
      Object.keys(r.value.class).length === 2 &&
      !r.text.includes("synthetic-private-address"),
    "ordinary user reads only own allowlisted dates through Worker and native identity checks",
  );
  check(
    (await user.call("/api/laboratory/own-record?classId=202")).status === 400,
    "own record rejects caller-selected objects",
  );
  r = await owner.call("/api/admin/overview");
  check(
    r.status === 200 &&
      r.value.users === 3 &&
      r.value.devices === 4 &&
      r.value.activeSessions === 4,
    "separate accounts, devices and sessions",
  );
  const launch = randomUUID();
  await user.call("/api/activity", { method: "POST", data: { launch } });
  await user.call("/api/activity", { method: "POST", data: { launch } });
  r = await owner.call("/api/admin/overview");
  check(r.value.launches[0].value === 1, "server deduplicates launch reports");
  stage = "CSRF and real revocation";
  check(
    (
      await owner.call("/api/admin/contact", {
        method: "POST",
        data: { email: "new@example.invalid", confirm: true },
        originHeader: "https://evil.example.invalid",
      })
    ).status === 403,
    "cross origin rejected",
  );
  check(
    (
      await owner.call("/api/admin/contact", {
        method: "POST",
        data: { email: "new@example.invalid", confirm: true },
        headers: { "X-CSRF-Token": "wrong" },
      })
    ).status === 403,
    "bad CSRF rejected",
  );
  stage = "grant reader";
  await write(owner, "grant", {
    email: "gamma@example.invalid",
    canBlock: false,
  });
  check(
    (await delegate.call("/api/admin/users")).status === 200,
    "delegation works without restart",
  );
  let list = (await owner.call("/api/admin/users?search=beta")).value;
  const target = list.users[0];
  check(list.total === 1, "search is real");
  check(
    (await write(delegate, "block", { id: target.id, blocked: true }))
      .status === 403,
    "reader cannot block",
  );
  check(
    (
      await write(delegate, "grant", {
        email: "beta@example.invalid",
        canBlock: true,
      })
    ).status === 403,
    "delegate cannot elevate",
  );
  await write(owner, "grant", {
    email: "gamma@example.invalid",
    canBlock: true,
  });
  const blockedBrowser = await agent(),
    blockedLogout = await agent();
  await login(blockedBrowser, "beta@example.invalid");
  await login(blockedLogout, "beta@example.invalid");
  check(
    (await write(delegate, "block", { id: target.id, blocked: true }))
      .status === 200,
    "moderator can block ordinary user",
  );
  check(
    (await user.call("/api/sections/daybook")).status === 403,
    "block revokes existing data access",
  );
  check(
    (await user.call("/api/laboratory/catalog")).status === 403,
    "blocked account cannot use the Laboratory",
  );
  check(
    (await second.call("/api/session")).status === 403,
    "block applies independently to all devices",
  );
  check(
    (
      await user.call("/api/activity", {
        method: "POST",
        data: { launch: randomUUID() },
      })
    ).status === 403,
    "blocked account cannot emit activity",
  );
  check(
    (await blockedLogout.call("/api/auth/logout", { method: "POST", data: {} }))
      .status === 200,
    "a blocked user can still terminate their own session",
  );
  const recovery = await blockedBrowser.call("/");
  check(
    recovery.status === 200 && recovery.text.includes('id="login-form"'),
    "blocked browser can load a fresh login page instead of being trapped behind JSON denial",
  );
  check(
    (
      await write(owner, "block", {
        id: (await owner.call("/api/admin/users?search=alpha")).value.users[0]
          .id,
        blocked: true,
      })
    ).status === 403,
    "owner protected",
  );
  await write(owner, "block", { id: target.id, blocked: false });
  check(
    (await user.call("/api/session")).status === 200,
    "unblocking restores valid session",
  );
  await write(owner, "revoke", { email: "gamma@example.invalid" });
  check(
    (await delegate.call("/api/admin/overview")).status === 403,
    "revoked role denied immediately",
  );
  stage = "source login proof and session registry";
  const attack = await agent();
  r = await login(attack, "alpha@example.invalid", "incorrect-password");
  check(
    r.status === 200 && !r.value.authenticated && !r.value.admin?.role,
    "claiming owner e-mail without source credentials grants nothing",
  );
  const settings = await user.call("/api/settings");
  check(
    settings.value.sessions.length === 2,
    "same-account settings see both sessions",
  );
  await user.call("/api/settings", {
    method: "POST",
    data: { action: "revoke", others: true },
  });
  check(
    (await second.call("/api/session")).status === 401,
    "revoked session really denied",
  );
  check(
    (await second.call("/api/laboratory/catalog")).status === 401,
    "revoked session cannot use the Laboratory",
  );
  r = await owner.call("/api/admin/user?id=" + target.id);
  check(
    r.value.user.activeSessions === 1,
    "admin active count reconciles revoked sessions",
  );
  await write(owner, "contact", { email: "replacement@example.invalid" });
  r = await guest.call("/api/privacy");
  check(
    r.value.contact === "replacement@example.invalid",
    "owner changes live public contact",
  );
  const m = await owner.call("/api/admin/management");
  check(
    m.value.audit.some((e) => e.action === "privacy-contact"),
    "audit durable",
  );
  check(
    m.value.admins.filter((a) => a.role === "owner").length === 1,
    "one protected owner",
  );
  r = await owner.call("/api/admin/system");
  check(
    r.value.officialCloudflareUsage === null && r.value.push.cyclesToday === 0,
    "unavailable official metrics explicit, real push stats available",
  );
  check(
    r.headers.get("Cache-Control") === "no-store",
    "sensitive response uncacheable",
  );
  check(
    (
      await user.call("/api/settings", {
        method: "POST",
        data: {
          action: "laboratory-put",
          record: {
            id: randomUUID(),
            courseId: "2",
            chapterId: "3",
            lessonId: "8",
            status: "verified",
          },
        },
      })
    ).status === 400,
    "ordinary settings cannot forge laboratory provenance through generic account actions",
  );
  await user.call("/api/auth/logout", { method: "POST", data: {} });
  check(
    (await owner.call("/api/admin/user?id=" + target.id)).value.user
      .activeSessions === 0,
    "logout ends admin registry session",
  );
  stage = "laboratory lifecycle and account-scoped provenance";
  check(
    (await delegate.call("/api/session")).value.admin.role === "user",
    "Laboratory lifecycle runs as a non-admin account",
  );
  const catalog = await delegate.call("/api/laboratory/catalog");
  check(
    catalog.status === 200 && catalog.value.courses.length === 1,
    "workspace catalogue through Worker",
  );
  const preferencesCourse = catalog.value.courses[0],
    beforePreferenceSource = stats().sourceCalls;
  const pinned = await delegate.call("/api/laboratory/course-state", {
    method: "POST",
    data: { resourceId: preferencesCourse.id, action: "pin" },
  });
  check(
    pinned.status === 200 &&
      pinned.value.preferences.pinned[0] === preferencesCourse.stableKey,
    "course pins stored by opaque stable key",
  );
  await delegate.call("/api/laboratory/course-state", {
    method: "POST",
    data: { resourceId: preferencesCourse.id, action: "visit" },
  });
  check(
    stats().sourceCalls === beforePreferenceSource,
    "personal course metadata makes no School Today request",
  );
  check(
    (
      await delegate.call("/api/laboratory/course-state", {
        method: "POST",
        data: {
          resourceId: preferencesCourse.id,
          action: "pin",
          key: "a".repeat(64),
        },
      })
    ).status === 400,
    "client cannot inject a raw preference key",
  );
  const outline = await delegate.call(
      "/api/laboratory/outline?resourceId=" + catalog.value.courses[0].id,
    ),
    chapter = outline.value.chapters[0];
  const draft = await delegate.call(
    "/api/laboratory/new?resourceId=" + chapter.id,
  );
  check(draft.value.creating, "native creation form through Worker");
  let preview = await delegate.call("/api/laboratory/create-preview", {
    method: "POST",
    data: {
      resourceId: chapter.id,
      revision: draft.value.revision,
      permissionConfirmed: true,
      values: {
        Name: "Own synthetic new lesson",
        DescriptionString: "<p>Created via Worker</p>",
        Homework: "<p>Practice</p>",
      },
    },
  });
  check(
    stats().syntheticLaboratoryWrites === 0,
    "preview does not mutate upstream",
  );
  let written = await delegate.call("/api/laboratory/confirm", {
    method: "POST",
    data: { confirmationId: preview.value.confirmationId, confirm: true },
  });
  check(
    written.status === 200 &&
      written.value.completed &&
      written.value.lesson.owned,
    "creation independently verified and provenance saved in real Notebook actor",
  );
  check(
    (
      await delegate.call("/api/laboratory/confirm", {
        method: "POST",
        data: { confirmationId: preview.value.confirmationId, confirm: true },
      })
    ).status === 409,
    "durable create capability consumed",
  );
  const otherCatalog = await owner.call("/api/laboratory/catalog");
  const otherOutline = await owner.call(
    "/api/laboratory/outline?resourceId=" + otherCatalog.value.courses[0].id,
  );
  const otherLesson = otherOutline.value.chapters[0].lessons.find(
    (lesson) => lesson.label === "Own synthetic new lesson",
  );
  check(
    otherLesson && !otherLesson.owned,
    "ownership is scoped to the creator's account",
  );
  check(
    (
      await owner.call("/api/laboratory/delete-preview", {
        method: "POST",
        data: { resourceId: otherLesson.id, permissionConfirmed: true },
      })
    ).status === 403,
    "an administrator cannot delete another account's created lesson",
  );
  const nextUser = await agent();
  await login(nextUser, "gamma@example.invalid");
  await delegate.call("/api/auth/logout", { method: "POST", data: {} });
  const nextCatalog = await nextUser.call("/api/laboratory/catalog"),
    nextOutline = await nextUser.call(
      "/api/laboratory/outline?resourceId=" + nextCatalog.value.courses[0].id,
    ),
    created = nextOutline.value.chapters[0].lessons.find((l) => l.owned);
  check(
    !!created,
    "same account on another actor retains ownership after source session logout",
  );
  check(
    nextCatalog.value.preferences.pinned[0] === preferencesCourse.stableKey &&
      nextCatalog.value.preferences.recent[0] === preferencesCourse.stableKey,
    "pins and recency survive another actor and logout",
  );
  const existing = nextOutline.value.chapters[0].lessons.find((l) => !l.owned);
  check(
    (
      await nextUser.call("/api/laboratory/delete-preview", {
        method: "POST",
        data: { resourceId: existing.id, permissionConfirmed: true },
      })
    ).status === 403,
    "existing material cannot gain delete rights",
  );
  const currentLesson = await nextUser.call(
    "/api/laboratory/lesson?resourceId=" + created.id,
  );
  preview = await nextUser.call("/api/laboratory/delete-preview", {
    method: "POST",
    data: {
      resourceId: created.id,
      revision: currentLesson.value.revision,
      permissionConfirmed: true,
    },
  });
  written = await nextUser.call("/api/laboratory/confirm", {
    method: "POST",
    data: { confirmationId: preview.value.confirmationId, confirm: true },
  });
  check(
    written.value.completed && written.value.deleted,
    "own deletion verifies outline absence and editor 404 through Worker",
  );
  check(
    stats().syntheticLaboratoryWrites === 2 && stats().laboratoryLessons === 1,
    "exactly create+delete synthetic POSTs; original material preserved",
  );
  check(stats().sourceWrites === 0, "no source writes");
  console.info(
    JSON.stringify({
      checks,
      sourceWrites: stats().sourceWrites,
      realSQLiteDurableObjects: true,
      independentAccounts: 3,
      serverRevocation: true,
      syntheticLaboratoryWrites: stats().syntheticLaboratoryWrites,
      realSchoolTodayWrites: 0,
    }),
  );
} catch (e) {
  console.info(
    JSON.stringify({
      failed: true,
      stage,
      error: e.message,
      checks,
      cause: e.cause?.message,
      stack: e.stack?.split("\n").slice(0, 5),
    }),
  );
  process.exitCode = 1;
} finally {
  await mf.dispose();
  if (
    dirname(resolve(directory)) === resolve(tmpdir()) &&
    basename(directory).startsWith("vtoday-public-test-")
  )
    await rm(directory, { recursive: true, force: true });
}
