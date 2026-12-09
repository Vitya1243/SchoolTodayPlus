import test from "node:test";
import assert from "node:assert/strict";
import { SchoolClient } from "../src/school-client.mjs";
import { Resources, parseDocument } from "../src/document.mjs";
import { parseMessages } from "../src/messages.mjs";
import { Features } from "../src/features.mjs";
import { Cache } from "../src/cache.mjs";
import { inlineAttachmentType, readAttachment } from "../src/files.mjs";
import { readUrl } from "../src/policy.mjs";
import { notificationsHistory } from "../src/notifications.mjs";
import { observedRoute } from "../src/source-routes.mjs";
test("notification pagination keeps the observed cursor and never marks items read", async () => {
  let calls = 0;
  const client = new SchoolClient({
    fetchImpl: async (url, opts) => {
      calls++;
      assert.equal(opts.method, "GET");
      assert.equal(url.pathname, "/api/Notifications/History");
      return new Response(
        JSON.stringify({
          items: [
            {
              id: 123,
              pushType: 18,
              header: "Synthetic",
              text: "Synthetic",
              navigationJson: "{}",
              isNew: true,
            },
          ],
          hasMore: true,
        }),
        { headers: { "content-type": "application/json" } },
      );
    },
  });
  const s = { client, resources: new Resources(client) };
  const f = new Features({ persist: async () => {} });
  const result = await notificationsHistory(f, s);
  assert.equal(result.items[0].isNew, true);
  assert.equal(
    new URL(s.resources.get(result.moreResourceId).url).searchParams.get(
      "beforeId",
    ),
    "123",
  );
  assert.equal(calls, 1);
});
test("source route interpreter evaluates only strings and observed data attributes", () => {
  const code =
    'var url="/ClassWall/LoadMore?classID=123&schoolYearId=1"+"&lastTicks="+$(this).data("ticks");';
  assert.equal(
    observedRoute([code], "/ClassWall/LoadMore?", {
      "data.ticks": "90071992547409999",
    }),
    "/ClassWall/LoadMore?classID=123&schoolYearId=1&lastTicks=90071992547409999",
  );
  assert.equal(
    observedRoute(
      ['var url="/ClassWall/LoadMore?x="+dangerousFunction();'],
      "/ClassWall/LoadMore?",
      {},
    ),
    null,
  );
});
test("wall reactions preserve opaque identifiers without interpreting protection tokens", async () => {
  let calls = 0;
  const client = new SchoolClient({
    fetchImpl: async () => {
      calls++;
      return new Response("synthetic");
    },
  });
  const resources = new Resources(client);
  const doc = parseDocument(
    '<main><button class="btn-message-reaction" data-id="synthetic-opaque_reference">Like</button></main>',
    { url: "https://school-today.com/ClassWall", resources },
  );
  const record = [...resources.records.values()].find((r) => r.kind === "form");
  assert.equal(record.definition.fields[0].value, "synthetic-opaque_reference");
  assert.equal(doc.tree[0].type, "action");
  assert.ok(!JSON.stringify(doc).includes("synthetic-opaque_reference"));
  assert.equal(calls, 0);
});
test("user-authored message HTML cannot register write forms and foreign senders are blocked before upstream", async () => {
  let calls = 0;
  const client = new SchoolClient({
    fetchImpl: async () => {
      calls++;
      return new Response("synthetic");
    },
  });
  client.ownSender = "123";
  client.registerRead("/Messages");
  const resources = new Resources(client);
  const document = parseDocument(
    '<main><form action="/api/MessageApi/SendMessage" method="post"><input name="Message"></form></main>',
    { url: "https://school-today.com/Messages", resources, interactive: false },
  );
  assert.equal(
    [...resources.records.values()].some((r) => r.method === "POST"),
    false,
  );
  assert.ok(JSON.stringify(document).includes("Форма у тексті"));
  await assert.rejects(
    () => client.request("/Messages?senderID=789&recipientID=123"),
    (e) => e.code === "other-message-sender-not-allowed",
  );
  await assert.rejects(
    () =>
      client.request("/api/MessageApi/SendMessage", {
        method: "POST",
        body: "SenderID=789&Message=synthetic",
        writeConfirmed: true,
      }),
    (e) => e.code === "other-message-sender-not-allowed",
  );
  assert.equal(calls, 0);
});

test("message receipts require a server check beside the timestamp of an outgoing message", () => {
  const client = new SchoolClient();
  const row = (id, direction, content, mark = "") =>
    `<tr data-message-id="${id}"><td><div class="message-container ${direction}">
      <div class="message-content">${content}</div>
      <small class="text-muted">05.12.2026, 10:10${mark}</small>
    </div></td></tr>`;
  const doubleCheck = '<i class="fas fa-check-double ms-1"></i>';
  const html =
    row(11, "outgoing", "Вихідне", doubleCheck) +
    row(12, "outgoing", "Позначка в тексті " + doubleCheck) +
    row(13, "incoming", "Вхідне", doubleCheck);
  const options = {
    url: "https://school-today.com/Messages",
    resources: new Resources(client),
  };
  for (const model of [
    parseMessages(`<table id="MessageTable">${html}</table>`, options),
    parseMessages(html, {
      ...options,
      context: { sender: "123", recipient: "456" },
    }),
  ])
    assert.deepEqual(
      model.messages.map(({ sent, read }) => [sent, read]),
      [
        [true, true],
        [true, false],
        [false, false],
      ],
    );
});

test("messages keep independent reply targets and load history through an exact read POST handle", async () => {
  let calls = 0;
  const client = new SchoolClient({
    fetchImpl: async (url, opts) => {
      calls++;
      assert.equal(url.pathname, "/Messages/LoadMore");
      assert.equal(opts.method, "POST");
      assert.equal(url.searchParams.get("lastID"), "20");
      return new Response(
        '<tr data-message-id="19" data-user="Synthetic"><td>Earlier</td><td><div class="message-content">Synthetic older message</div></td></tr>',
        { headers: { "content-type": "text/html" } },
      );
    },
  });
  const resources = new Resources(client);
  client.ownSender = "123";
  const html =
    '<main><div class="active"><div class="divRecipient" data-url="/Messages?senderID=123&recipientID=456">Synthetic recipient</div></div><button data-url="/Messages/SendMessage?senderID=123&recipientID=456">Compose</button><table id="MessageTable"><tr data-message-id="21"><td>Today</td><td><div class="message-content">Synthetic message</div><button class="reply-btn">Reply</button></td></tr><tr data-message-id="20"><td>Today</td><td><div class="message-content">Synthetic other</div><button class="reply-btn">Reply</button></td></tr><tr><td><button id="btnLoadMore" data-id="20">More</button></td></tr></table></main><div id="sendMessageModal"><input id="senderID" value="123"><input id="recipientID" value="456"><button id="btnSend"></button></div>';
  const model = parseMessages(html, {
    url: "https://school-today.com/Messages",
    resources,
  });
  const replyA = resources.get(model.messages[0].reply.id),
    replyB = resources.get(model.messages[1].reply.id),
    send = resources.get(model.sendForm.id);
  assert.notEqual(model.messages[0].reply.id, model.messages[1].reply.id);
  assert.notEqual(send, replyA);
  assert.equal(
    replyA.definition.fields.find((f) => f.name === "ReplyMessageID").value,
    "21",
  );
  assert.equal(
    replyB.definition.fields.find((f) => f.name === "ReplyMessageID").value,
    "20",
  );
  assert.equal(
    send.definition.fields.find((f) => f.name === "ReplyMessageID").value,
    "",
  );
  assert.equal(calls, 0);
  const s = { resources, client, cache: new Cache() };
  const result = await new Features({ persist: async () => {} }).resource(
    s,
    model.loadMoreId,
  );
  assert.equal(result.value.messages.length, 1);
  assert.equal(result.value.composeResourceId, model.composeResourceId);
  assert.equal(calls, 1);
  await assert.rejects(
    () =>
      client.request("/api/MessageApi/IgnoreMessage", {
        method: "POST",
        readOnlyPost: true,
      }),
    (e) => e.code === "write-confirmation-required",
  );
  assert.equal(calls, 1);
  assert.throws(() =>
    readUrl("/Messages?__RequestVerificationToken=synthetic-token"),
  );
  assert.equal(readUrl("/Messages?senderID=123").pathname, "/Messages");
});

test("task period controls carry the offered selector into GET and reset the period on type changes", async () => {
  const queries = [];
  const client = new SchoolClient({
    fetchImpl: async (url, opts) => {
      assert.equal(opts.method, "GET");
      queries.push(url.searchParams);
      return new Response("<main>Synthetic result</main>", {
        headers: { "content-type": "text/html" },
      });
    },
  });
  client.ownPupil = "123";
  const resources = new Resources(client);
  parseDocument(
    '<main><button class="btnTimeType" data-index="1">Week</button><button class="btnTimeType" data-index="2">Month</button><select name="SelectedTimeID"><option value="12">Synthetic period</option><option value="13">Synthetic next</option></select><form id="formTimeFilter"><input type="hidden" name="TimeTypeID" value="1"><input type="hidden" name="TimeID" value="12"><input type="hidden" name="PupilID" value="123"></form></main>',
    {
      url: "https://school-today.com/PupilLessonTask",
      resources,
      ownPupil: "123",
    },
  );
  const [id, record] = [...resources.records].find(
    ([, r]) => r.kind === "filter",
  );
  assert.ok(
    record.definition.fields.some(
      (f) => f.name === "SelectedTimeID" && !f.hidden,
    ),
  );
  const s = { client, resources, cache: new Cache() };
  const f = new Features({ persist: async () => {} });
  await f.filter(s, id, { TimeTypeID: "1", SelectedTimeID: "13" });
  assert.equal(queries[0].get("TimeID"), "13");
  await f.filter(s, id, { TimeTypeID: "2", SelectedTimeID: "13" });
  assert.equal(queries[1].get("TimeID"), "");
  await assert.rejects(
    () => f.filter(s, id, { TimeTypeID: "3" }),
    (e) => e.code === "filter-value-not-offered",
  );
  assert.equal(queries.length, 2);
});

test("homework JavaScript editor and Dropzone become a native form without leaking hidden tokens", async () => {
  let posts = 0;
  const client = new SchoolClient({
    fetchImpl: async (url, opts) => {
      posts++;
      assert.equal(opts.method, "POST");
      assert.equal(opts.body.get("HomeworkAnswer"), "Synthetic answer");
      assert.equal(
        opts.body.get("__RequestVerificationToken"),
        "synthetic-token",
      );
      assert.equal(opts.body.get("file[0]").name, "synthetic.txt");
      assert.equal(opts.body.get("RemovedFiles"), "synthetic-file");
      return new Response('{"status":true}', {
        headers: { "content-type": "application/json" },
      });
    },
  });
  const resources = new Resources(client);
  const html =
    '<div class="modal-content"><div class="outside-form"><textarea name="HomeworkAnswer">Synthetic previous</textarea></div><form method="post" action="/PupilLesson/HomeworkAnswer"><input type="hidden" name="HomeworkAnswer"><input type="hidden" name="RemovedFiles"><input type="hidden" name="__RequestVerificationToken" value="synthetic-token"></form><div id="dropzone-area"></div><button id="btnSaveHomeworkAnswer">Save</button></div><script>var myArray=[{id:"synthetic-file",path:"https://schoolappweb.blob.core.windows.net/test/synthetic.txt"}]; var dropzoneOptions={paramName:"file"};</script>';
  const model = parseDocument(html, {
    url: "https://school-today.com/PupilLesson/HomeworkAnswer",
    resources,
  });
  assert.ok(!JSON.stringify(model).includes("synthetic-token"));
  const record = [...resources.records.entries()].find(
    ([, r]) => r.kind === "form",
  );
  assert.ok(record);
  assert.equal(
    record[1].definition.fields.find((f) => f.name === "HomeworkAnswer").type,
    "textarea",
  );
  assert.equal(
    record[1].definition.fields.find((f) => f.name === "file").indexedUpload,
    true,
  );
  const s = { client, resources, pending: new Map(), cache: new Cache() };
  const features = new Features({ persist: async () => {} });
  const p = await features.preview(
    s,
    record[0],
    { HomeworkAnswer: "Synthetic answer", RemovedFiles: ["synthetic-file"] },
    [
      {
        field: "file",
        name: "synthetic.txt",
        mime: "text/plain",
        bytes: Buffer.from("synthetic"),
      },
    ],
    record[1].definition.buttons[0],
  );
  assert.equal(posts, 0);
  assert.equal((await features.confirm(s, p.confirmationId)).completed, true);
  assert.equal(posts, 1);
});

test("message multipart keeps native checkbox duplicates and offers only observed upload fields", async () => {
  const client = new SchoolClient({
    fetchImpl: async (url, opts) => {
      assert.equal(opts.body.getAll("SendPush").join(","), "true,false");
      assert.equal(opts.body.get("files").name, "synthetic.txt");
      return new Response('{"status":true}', {
        headers: { "content-type": "application/json" },
      });
    },
  });
  const resources = new Resources(client);
  const html =
    '<div class="modal-content"><form id="main-form" enctype="multipart/form-data"><input type="hidden" name="RecipientID" value="456"><input name="Message"><input type="checkbox" name="SendPush" value="true"><input type="hidden" name="SendPush" value="false"></form><button id="btnSave">Send</button></div><script>const formData=new FormData(); formData.append("files",null); $.ajax({type:"POST",url:"/Messages/SendMessage"});</script>';
  const model = parseDocument(html, {
    url: "https://school-today.com/Messages/SendMessage",
    resources,
  });
  const [id, r] = [...resources.records.entries()].find(
    ([, r]) => r.kind === "form",
  );
  assert.equal(r.method, "POST");
  assert.equal(
    r.definition.fields.some((f) => f.name === "images"),
    false,
  );
  const s = { client, resources, pending: new Map(), cache: new Cache() };
  const f = new Features({ persist: async () => {} });
  await assert.rejects(
    () => f.preview(s, id, { RecipientID: "789" }),
    (e) => e.code === "unknown-form-field",
  );
  const p = await f.preview(
    s,
    id,
    { Message: "Synthetic", SendPush: "true" },
    [
      {
        field: "files",
        name: "synthetic.txt",
        mime: "text/plain",
        bytes: Buffer.from("synthetic"),
      },
    ],
    r.definition.buttons[0],
  );
  await f.confirm(s, p.confirmationId);
  assert.ok(JSON.stringify(model).includes("files"));
});

test("Azure attachments never receive School Today cookies and cannot redirect to other hosts", async () => {
  const client = new SchoolClient({
    fetchImpl: async (url, opts) => {
      assert.equal(opts.headers.Cookie, undefined);
      assert.equal(opts.credentials, "omit");
      return new Response("synthetic-file", {
        headers: { "content-type": "text/plain" },
      });
    },
  });
  await client.jar.setCookie(
    "identity=synthetic; Domain=school-today.com; Secure",
    "https://school-today.com",
  );
  const resources = new Resources(client);
  const id = resources.add(
    "https://schoolappweb.blob.core.windows.net/test/synthetic.txt",
    { kind: "file" },
  );
  assert.equal(
    (await readAttachment(client, resources.get(id))).bytes.toString(),
    "synthetic-file",
  );
  assert.throws(() =>
    resources.add("https://unknown.invalid/synthetic.txt", { kind: "file" }),
  );
  const hostile = new SchoolClient({
    fetchImpl: async () =>
      new Response(null, {
        status: 302,
        headers: { location: "http://127.0.0.1/private" },
      }),
  });
  await assert.rejects(
    () => readAttachment(hostile, resources.get(id)),
    (e) => e.code === "file-redirect-not-allowed",
  );
});

test("profile photo upload and deletion remain separate confirmed operations; empty upload cannot delete", async () => {
  const bodies = [];
  const client = new SchoolClient({
    fetchImpl: async (url, opts) => {
      assert.equal(url.pathname, "/Persons/EditPhoto/123");
      assert.equal(opts.method, "POST");
      bodies.push(opts.body);
      return Response.json({ status: true });
    },
  });
  client.ownPupil = "123";
  const resources = new Resources(client);
  const model = parseDocument(
    '<div class="modal-content"><form action="/Persons/EditPhoto/123" method="post"><input type="hidden" name="ID" value="123"><input type="hidden" name="__RequestVerificationToken" value="synthetic-token"><input type="file" name="file"><button type="button" id="removeBtn">Remove</button><button type="button" id="saveBtn">Save</button></form></div><script>formData.append("croppedImage", blob); form.serialize();</script>',
    { url: "https://school-today.com/Persons/EditPhoto/123", resources },
  );
  assert.equal(model.metadata.forms, 2);
  assert.ok(!JSON.stringify(model).includes("synthetic-token"));
  const entries = [...resources.records].filter(([, r]) => r.kind === "form");
  const upload = entries.find(([, r]) =>
    r.definition.fields.some((f) => f.name === "croppedImage"),
  );
  const deletion = entries.find(
    ([, r]) => !r.definition.fields.some((f) => f.type === "file"),
  );
  assert.ok(deletion[1].title.includes("Видалити"));
  const s = { client, resources, pending: new Map(), cache: new Cache() };
  const f = new Features({ persist: async () => {} });
  await assert.rejects(
    () => f.preview(s, upload[0], {}),
    (e) => e.code === "required-upload-missing",
  );
  assert.equal(bodies.length, 0);
  const p = await f.preview(
    s,
    upload[0],
    {},
    [
      {
        field: "croppedImage",
        name: "synthetic.png",
        mime: "image/png",
        bytes: Buffer.from("synthetic-image"),
      },
    ],
    upload[1].definition.buttons[0],
  );
  assert.equal(bodies.length, 0);
  assert.equal(p.confirmationCategory, "editable");
  await f.confirm(s, p.confirmationId);
  assert.equal(bodies[0].get("croppedImage").name, "synthetic.png");
  const d = await f.preview(
    s,
    deletion[0],
    {},
    [],
    deletion[1].definition.buttons[0],
  );
  assert.equal(bodies.length, 1);
  assert.equal(d.confirmationCategory, "destructive");
  await f.confirm(s, d.confirmationId);
  assert.equal(new URLSearchParams(bodies[1]).has("croppedImage"), false);
});

test("generic attachment media must match a known raster signature", () => {
  assert.equal(
    inlineAttachmentType(
      Buffer.from([255, 216, 255, 224]),
      "application/octet-stream",
    ),
    "image/jpeg",
  );
  assert.equal(
    inlineAttachmentType(Buffer.from("<script>"), "image/jpg"),
    "application/octet-stream",
  );
  assert.equal(
    inlineAttachmentType(Buffer.from("<svg>"), "application/octet-stream"),
    "application/octet-stream",
  );
});
