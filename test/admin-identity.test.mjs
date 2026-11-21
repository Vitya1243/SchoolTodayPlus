import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { SchoolClient } from "../src/school-client.mjs";
import { PublicSessions } from "../cloud/public-sessions.mjs";
import { clearPushDevice } from "../web/push.js";

test("only a successful exact source login sets the server identity; failure and serialization do not expose it", async () => {
  let accepted = true;
  const form =
    '<form action="/Account/Login" method="post"><input name="Email" type="email"><input name="Password" type="password"></form>';
  const client = new SchoolClient({
    fetchImpl: async (url, options) => {
      if (options.method === "POST") {
        assert.equal(
          new URLSearchParams(options.body).get("Email"),
          "student@example.invalid",
        );
        return accepted
          ? new Response(null, {
              status: 302,
              headers: { Location: "/Diary/PupilDiary" },
            })
          : new Response(form);
      }
      return new Response(
        new URL(url).pathname === "/Account/Login" ? form : "synthetic diary",
      );
    },
  });
  await client.prepareLogin();
  const values = {
    Email: "student@example.invalid",
    Password: "synthetic-password",
  };
  assert.equal((await client.login(values)).authenticated, true);
  assert.equal(client.loginEmail, "student@example.invalid");
  assert.equal(values.Password, "");
  assert.equal(
    JSON.stringify(client.serialize()).includes("student@example.invalid"),
    false,
  );
  accepted = false;
  await client.prepareLogin();
  assert.equal(
    (
      await client.login({
        Email: "student@example.invalid",
        Password: "incorrect",
      })
    ).authenticated,
    false,
  );
  assert.equal(client.loginEmail, null);
});

test("a fresh admin-capable login cannot use a stale upstream cookie to prove a different submitted email", async () => {
  const sessions = new PublicSessions(
    {},
    {
      secret: randomBytes(32).toString("base64"),
      loginGuard: {
        getByName: () => ({ reserve: async () => ({ allowed: true }) }),
      },
      admin: {},
    },
  );
  const client = new SchoolClient();
  await client.jar.setCookie(
    "identity=stale; Secure; Path=/",
    "https://school-today.com",
  );
  client.authForm = { cached: true };
  client.loginEmail = "prior@example.invalid";
  await sessions.beforeLogin(
    { client },
    { Email: "student@example.invalid", Password: "synthetic-password" },
  );
  assert.equal(
    await client.jar.getCookieString("https://school-today.com"),
    "",
  );
  assert.equal(client.authForm, null);
  assert.equal(client.loginEmail, null);
});

test("logout never waits for a nonexistent service worker and still clears an existing Push registration", async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  try {
    const absent = { getRegistration: async () => undefined };
    Object.defineProperty(absent, "ready", {
      get: () => {
        throw Error("must not await installation on logout");
      },
    });
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: { serviceWorker: absent },
    });
    await clearPushDevice();
    let unsubscribed = false,
      cleared = false;
    const registration = {
      active: {
        postMessage: (message, ports) => {
          cleared = message.binding === null;
          ports[0].postMessage({ ok: true });
          ports[0].close();
        },
      },
      pushManager: {
        getSubscription: async () => ({
          unsubscribe: async () => {
            unsubscribed = true;
          },
        }),
      },
    };
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: { serviceWorker: { getRegistration: async () => registration } },
    });
    await clearPushDevice();
    assert.equal(cleared, true);
    assert.equal(unsubscribed, true);
  } finally {
    if (original) Object.defineProperty(globalThis, "navigator", original);
    else delete globalThis.navigator;
  }
});
