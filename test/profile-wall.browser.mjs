import { test, expect } from "@playwright/test";
import sharp from "sharp";
import { createApplication } from "../src/server.mjs";
import {
  daybookFixture,
  nativeProfileFixture,
  nativeWallFixture,
} from "./student-fixtures.mjs";

const html = (value, headers = {}) =>
  new Response(value, { headers: { "content-type": "text/html", ...headers } });
const photoForm = `<div class="modal-content"><form action="/Persons/EditPhoto/123" method="post">
<input type="hidden" name="ID" value="123"><input type="hidden" name="__RequestVerificationToken" value="synthetic">
<input type="file" name="file"><button type="button" id="saveBtn">Save</button>
<button type="button" id="removeBtn">Remove</button></form></div>
<script>formData.append("croppedImage", blob); form.serialize();</script>`;
let app, image;
let rejectedWrites = 0;
let reacted = false;
const sourceFiles = new Map();
test.beforeAll(async () => {
  image = await sharp({
    create: { width: 360, height: 250, channels: 3, background: "#36756e" },
  })
    .jpeg()
    .toBuffer();
  const records = new Map();
  app = await createApplication({
    vault: {
      init: async () => {},
      get: async (key) => records.get(key),
      set: async (key, value) => records.set(key, structuredClone(value)),
      delete: async (key) => records.delete(key),
    },
    fetchImpl: async (url, opts) => {
      if (url.pathname === "/Account/Login" && opts.method === "POST") {
        const withPhoto = new URLSearchParams(opts.body)
          .get("Email")
          .startsWith("photo@");
        return new Response(null, {
          status: 302,
          headers: {
            location: "/Diary/PupilDiary",
            "set-cookie":
              "identity=" +
              (withPhoto ? "photo" : "initials") +
              "; Path=/; HttpOnly; Secure",
          },
        });
      }
      if (
        url.pathname === "/api/MessageApi/ChangeWallMessageReaction" &&
        opts.method === "POST"
      ) {
        const data = new URLSearchParams(opts.body);
        if (
          data.get("ID") !== "10_0" ||
          data.get("__RequestVerificationToken") !== "synthetic-token"
        )
          throw new Error("Wrong native reaction contract");
        reacted = true;
        return Response.json([{ name: "10_0", id: 1 }]);
      }
      if (opts.method !== "GET") {
        rejectedWrites++;
        throw new Error("Unexpected synthetic school write");
      }
      if (url.pathname === "/Account/Login")
        return html(`<form action="/Account/Login" method="post"><input type="hidden" name="__RequestVerificationToken" value="synthetic">
          <input type="email" name="Email"><input type="password" name="Password"></form>`);
      if (url.pathname === "/Diary/PupilDiary")
        return html(
          '<select name="PupilID"><option value="123" selected>Олена Приклад</option></select><table id="diaryTable"></table>',
        );
      if (url.pathname === "/PupilDaybook") return html(daybookFixture());
      if (url.pathname === "/Profile")
        return html(
          nativeProfileFixture(
            /identity=photo/.test(
              opts.headers.Cookie || opts.headers.cookie || "",
            ),
          ),
        );
      if (url.pathname === "/ClassWall")
        return html(nativeWallFixture({ reacted }));
      if (url.pathname === "/ProfileModule/PupilTeachersPartial/123")
        return html(
          '<div class="list-group"><div class="list-group-item"><div class="d-flex"><div class="align-self-start"><img class="thumb64 circle" src="https://schoolappweb.blob.core.windows.net/sample/teacher.jpg"></div><div class="flex-fill"><p><strong><span>Марта Приклад</span></strong></p><small>Геометрія</small></div></div></div></div>',
        );
      if (url.pathname === "/ClassWall/LoadMore") {
        if (url.searchParams.get("lastTicks") !== "1000")
          throw new Error("Incorrect synthetic feed cursor");
        return html(nativeWallFixture({ morePage: true }));
      }
      if (url.pathname === "/Persons/EditPhoto/123") return html(photoForm);
      if (
        url.hostname === "schoolappweb.blob.core.windows.net" &&
        url.pathname.startsWith("/sample/")
      ) {
        sourceFiles.set(url.pathname, (sourceFiles.get(url.pathname) || 0) + 1);
        return new Response(image, {
          headers: { "content-type": "application/octet-stream" },
        });
      }
      throw new Error("Unexpected synthetic read: " + url.pathname);
    },
  });
});
test.afterAll(async () => {
  await app.close();
  expect(rejectedWrites).toBe(0);
});

async function login(page, withPhoto) {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("requestfailed", (request) => {
    if (!/abort|cancel/i.test(request.failure()?.errorText || ""))
      errors.push(request.failure()?.errorText);
  });
  page.on("response", (response) => {
    if (
      response.status() >= 400 &&
      new URL(response.url()).pathname.startsWith("/api/")
    )
      errors.push(response.status() + ": " + new URL(response.url()).pathname);
  });
  await page.addInitScript(() =>
    sessionStorage.setItem("vtoday-browser-continue", "yes"),
  );
  await page.goto(app.origin);
  await page
    .locator('[name="Email"]')
    .fill(withPhoto ? "photo@example.invalid" : "initials@example.invalid");
  await page.locator('[name="Password"]').fill("synthetic-password");
  await page.locator("#login-form button[type=submit]").click();
  await expect(
    page.getByRole("navigation", { name: "Основні розділи" }),
  ).toBeVisible();
  return errors;
}

async function capture(page, info, name) {
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    )
    .toBe(true);
  await page.screenshot({
    path: info.outputPath(name + ".png"),
    animations: "disabled",
  });
}

test("native wall identifies its teacher, opens one reaction menu, reuses original photos and paginates", async ({
  page,
}, info) => {
  reacted = false;
  sourceFiles.clear();
  const errors = await login(page, false);
  await page.getByRole("button", { name: "Інше", exact: true }).click();
  await page.getByRole("button", { name: "Стіна класу", exact: true }).click();
  const post = page.locator(".wall-post").first();
  await expect(post.locator(".wall-author strong")).toHaveText("Марта Приклад");
  await expect(post.locator(".wall-meta")).toContainText("Геометрія");
  await expect(post.locator("footer time")).toHaveText("25.11.2026 · 09:55");
  await expect(page.locator('select[name="SchoolYearID"]')).toHaveCount(0);
  await expect(page.locator('select[name="ClassID"]')).toHaveCount(0);
  await expect(
    page.locator(".wall-post").nth(1).locator(".wall-avatar"),
  ).toHaveText("НЗ");
  await expect
    .poll(() =>
      post.locator(".wall-avatar img").evaluate((n) => n.naturalWidth),
    )
    .toBeGreaterThan(0);
  const photo = post.getByRole("button", { name: "Відкрити фото: Фото 1 з 2" });
  await expect
    .poll(() => photo.locator("img").evaluate((n) => n.naturalWidth))
    .toBeGreaterThan(0);
  await capture(page, info, "wall");
  const gallery = page.getByRole("dialog", { name: "Перегляд фотографій" });
  const timings = [];
  for (let turn = 0; turn < 2; turn++) {
    const start = Date.now();
    await photo.click();
    await expect(gallery.locator(".gallery-counter")).toHaveText("1 / 2");
    await expect
      .poll(() =>
        gallery
          .locator(".gallery-page img")
          .first()
          .evaluate((n) => n.naturalWidth),
      )
      .toBe(360);
    timings.push(Date.now() - start);
    if (!turn) {
      await gallery.getByRole("button", { name: "Збільшити фото" }).click();
      await expect(gallery.locator(".gallery-zoomed")).toBeVisible();
    }
    await gallery.getByRole("button", { name: "Закрити фото" }).click();
    await expect(gallery).not.toBeVisible();
  }
  expect(sourceFiles.get("/sample/0-one.jpeg")).toBe(1);
  await info.attach("gallery timings in milliseconds", {
    body: JSON.stringify(timings),
    contentType: "application/json",
  });
  const heart = post.locator(".wall-reaction-trigger");
  await expect(
    post.getByRole("button", { name: "Реакція 🙂, 2" }),
  ).not.toBeVisible();
  await heart.click();
  await capture(page, info, "wall-reactions");
  await post.getByRole("button", { name: "Реакція 🙂, 2" }).click();
  await expect(page.locator("#confirmation")).toBeVisible();
  await page.getByRole("button", { name: "Підтвердити", exact: true }).click();
  await expect(heart).toHaveClass(/selected/);
  await expect(heart).toHaveText("3");
  await page.getByRole("button", { name: "Завантажити ще" }).click();
  await expect(page.locator(".wall-post")).toHaveCount(9);
  expect(errors).toEqual([]);
});

for (const withPhoto of [true, false])
  test(
    "native profile " + (withPhoto ? "with photo" : "without photo"),
    async ({ page }, info) => {
      const errors = await login(page, withPhoto);
      await page.getByRole("button", { name: "Профіль", exact: true }).click();
      await expect(page.getByText("Олена Приклад")).toBeVisible();
      if (withPhoto) {
        const avatar = page.getByRole("button", {
          name: "Переглянути фото профілю",
        });
        await expect(avatar).toBeVisible();
        await avatar.click();
        const viewer = page.getByRole("dialog", { name: "Фото профілю" });
        await expect(
          viewer.getByRole("button", { name: "Видалити", exact: true }),
        ).toBeVisible();
        await expect(
          viewer.getByRole("button", { name: "Змінити", exact: true }),
        ).toBeVisible();
        await viewer.getByRole("button", { name: "Збільшити фото" }).click();
        await expect(viewer.locator(".gallery-zoomed")).toBeVisible();
        await capture(page, info, "profile-viewer");
        await viewer.getByRole("button", { name: "Закрити фото" }).click();
        await expect(viewer).not.toBeVisible();
      } else {
        await expect(page.locator(".avatar-letter")).toHaveText("ОП");
        await expect(
          page.getByRole("button", { name: "Видалити", exact: true }),
        ).toHaveCount(0);
        await capture(page, info, "profile-initials");
      }
      const pendingPicker = page.waitForEvent("filechooser");
      await page
        .getByRole("button", { name: "Змінити фото", exact: true })
        .click();
      const picker = await pendingPicker;
      await expect(page.locator(".profile-photo-sheet")).toHaveCount(0);
      await picker.setFiles({
        name: "synthetic.jpg",
        mimeType: "image/jpeg",
        buffer: image,
      });
      const crop = page.getByRole("dialog", { name: "Обрізати фото профілю" });
      await expect(crop.getByRole("img")).toBeVisible();
      await capture(page, info, "profile-crop");
      await crop.getByRole("button", { name: "Далі" }).click();
      await expect(page.locator("#confirmation")).toBeVisible();
      await page
        .getByRole("button", { name: "Скасувати", exact: true })
        .click();
      expect(errors).toEqual([]);
    },
  );
