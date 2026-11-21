import test from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { render } from "../web/render.js";
import { parseEbooks } from "../src/ebooks.mjs";
import { Resources } from "../src/document.mjs";
import { SchoolClient } from "../src/school-client.mjs";
test("message UI prepares a write only on an explicit button and prevents implicit form navigation", () => {
  const window = new Window({ url: "http://127.0.0.1:4317" });
  const previous = {
    document: globalThis.document,
    File: globalThis.File,
    FormData: globalThis.FormData,
  };
  Object.assign(globalThis, {
    document: window.document,
    File: window.File,
    FormData: window.FormData,
  });
  const calls = [];
  try {
    const model = {
      kind: "messages",
      threadTitle: "Synthetic recipient",
      conversations: [],
      messages: [],
      sendForm: {
        type: "form",
        id: "synthetic-handle",
        method: "POST",
        fields: [
          { name: "Message", type: "textarea", value: "Синтетична відповідь" },
          { name: "SendPush", type: "checkbox", value: "true", checked: true },
        ],
        buttons: [{ name: "", value: "", label: "Send" }],
      },
    };
    const view = render(model, { preview: (...args) => calls.push(args) });
    window.document.body.append(view);
    assert.equal(calls.length, 0);
    const form = view.querySelector("form");
    const event = new window.Event("submit", {
      cancelable: true,
      bubbles: true,
    });
    form.dispatchEvent(event);
    assert.equal(event.defaultPrevented, true);
    assert.equal(calls.length, 0);
    form.querySelector("button").click();
    assert.equal(calls.length, 1);
    assert.equal(calls[0][0], "synthetic-handle");
    assert.equal(calls[0][1].Message, "Синтетична відповідь");
    assert.equal(calls[0][1].SendPush, "true");
    assert.deepEqual(calls[0][2], []);
  } finally {
    Object.assign(globalThis, previous);
    window.happyDOM.abort();
  }
});
test("document UI renders text without executing markup and exposes native select choices", () => {
  const window = new Window();
  const previous = {
    document: globalThis.document,
    File: globalThis.File,
    FormData: globalThis.FormData,
  };
  Object.assign(globalThis, {
    document: window.document,
    File: window.File,
    FormData: window.FormData,
  });
  try {
    const model = {
      kind: "document",
      tree: [
        { type: "text", value: "<script>synthetic()</script>" },
        {
          type: "form",
          id: "synthetic-filter",
          method: "GET",
          fields: [
            {
              type: "select",
              name: "Period",
              options: [
                { value: "one", label: "Synthetic one", selected: true },
                { value: "two", label: "Synthetic two", disabled: true },
              ],
            },
          ],
          buttons: [{ label: "Apply", name: "", value: "" }],
        },
      ],
    };
    const view = render(model, { filter: () => {} });
    assert.equal(view.querySelector("script"), null);
    assert.ok(view.textContent.includes("<script>"));
    assert.equal(view.querySelector("select").value, "one");
    assert.equal(view.querySelectorAll("option")[1].disabled, true);
  } finally {
    Object.assign(globalThis, previous);
    window.happyDOM.abort();
  }
});

test("ebook catalogue searches and combines observed filters entirely locally", () => {
  const window = new Window();
  const previous = globalThis.document;
  globalThis.document = window.document;
  let calls = 0;
  try {
    const resources = new Resources(
      new SchoolClient({
        fetchImpl: async () => {
          calls++;
          throw new Error("no upstream search");
        },
      }),
    );
    const model = parseEbooks(
      '<div id="gradeList"><input id="g1" name="grade" value="1"><label for="g1">Synthetic grade</label></div><div class="card-book grade-1">Алгебра <a href="https://example.invalid/book.pdf">Book</a></div><div class="card-book grade-2">Геометрія</div><script>var filterGroups=[{name:"grade",prefix:"grade-",listId:"#gradeList"}];</script>',
      { url: "https://school-today.com/ElectronicLibrary", resources },
    );
    assert.equal(model.kind, "ebooks");
    assert.equal(model.items.length, 2);
    assert.deepEqual(model.items[0].categories.grade, ["1"]);
    const view = render(model, {});
    window.document.body.append(view);
    const cards = [...view.querySelectorAll("article")];
    view.querySelector("input[type=checkbox]").click();
    assert.equal(cards[0].hidden, false);
    assert.equal(cards[1].hidden, true);
    const search = view.querySelector("input[type=search]");
    search.value = "геометрія";
    search.dispatchEvent(new window.Event("input"));
    assert.ok(cards.every((c) => c.hidden));
    view.querySelector("input[type=checkbox]").click();
    assert.equal(cards[1].hidden, false);
    assert.equal(calls, 0);
    assert.equal(view.querySelector("script"), null);
  } finally {
    globalThis.document = previous;
    window.happyDOM.abort();
  }
});
