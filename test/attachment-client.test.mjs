import test from "node:test";
import assert from "node:assert/strict";
import { AttachmentTasks } from "../web/attachment-tasks.js";
import {
  attachmentLabel,
  inlineAttachments,
  homeworkHasText,
} from "../web/attachment-model.js";
import { attachmentInfo } from "../src/homework-attachments.mjs";
const tick = () => new Promise((resolve) => setImmediate(resolve));
test("attachment queue shares requests, reserves foreground slot and prunes stale queued days", async () => {
  const q = new AttachmentTasks(),
    started = [];
  let release;
  const a = q.run(
    "a",
    () => {
      started.push("a");
      return new Promise((r) => (release = r));
    },
    20,
    "old",
  );
  await tick();
  const dropped = q
    .run(
      "b",
      () => {
        throw Error("must not start");
      },
      10,
      "old",
    )
    .catch((e) => e.code);
  const same = q.run(
    "a",
    () => {
      throw Error("duplicate");
    },
    30,
    "new",
  );
  assert.equal(a, same);
  const chosen = q.run(
    "c",
    () => {
      started.push("c");
      return 3;
    },
    100,
    "gallery",
  );
  assert.equal(await chosen, 3);
  q.prune((j) => j.tag !== "old");
  assert.equal(await dropped, "attachment-job-superseded");
  release(1);
  assert.equal(await a, 1);
  await tick();
  assert.deepEqual(started, ["a", "c"]);
  assert.equal(q.jobs.size, 0);
});
test("highest priority date starts next while a full photo can bypass background decode", async () => {
  const q = new AttachmentTasks();
  let release;
  const order = [];
  const running = q.run(
    "running",
    () => new Promise((r) => (release = r)),
    20,
    "day",
  );
  await tick();
  const low = q.run("low", () => order.push("low"), 10, "day"),
    high = q.run("high", () => order.push("high"), 70, "day");
  await q.run("view", () => order.push("view"), 100, "gallery");
  release();
  await Promise.all([running, low, high]);
  assert.deepEqual(order, ["view", "high", "low"]);
});
test("attachment identities survive rotated Azure credentials but preserve version identity", () => {
  const a = attachmentInfo(
      "https://schoolappweb.blob.core.windows.net/files/photo.jpg?sv=1&sig=private&versionid=2",
      true,
    ),
    b = attachmentInfo(
      "https://schoolappweb.blob.core.windows.net/files/photo.jpg?versionid=2&sig=other&se=later",
      true,
    );
  assert.equal(a.cacheKey, b.cacheKey);
  assert.notEqual(
    a.cacheKey,
    attachmentInfo(
      "https://schoolappweb.blob.core.windows.net/files/photo.jpg?versionid=3",
      true,
    ).cacheKey,
  );
  assert.match(a.cacheKey, /^[a-f0-9]{64}$/);
  assert.equal(a.filename, "photo.jpg");
});
test("lesson attachments keep source order and meaningful text independent of file labels", () => {
  const lesson = {
    homework: {
      tree: [
        { type: "image", id: "1", cacheKey: "a" },
        {
          type: "link",
          kind: "file",
          id: "2",
          filename: "task.pdf",
          mediaType: "pdf",
        },
        { type: "image", id: "3", cacheKey: "a" },
      ],
    },
  };
  assert.deepEqual(
    inlineAttachments(lesson).map((f) => f.id),
    ["1", "2"],
  );
  assert.equal(homeworkHasText(lesson.homework), false);
  lesson.homework.tree.push({ type: "text", value: "Завдання" });
  assert.equal(homeworkHasText(lesson.homework), true);
  assert.equal(
    attachmentLabel(Array(6).fill({ mediaType: "image" })),
    "6 фотографій",
  );
  assert.equal(attachmentLabel([{ mediaType: "pdf" }]), "1 вкладення");
});
