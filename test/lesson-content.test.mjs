import test from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { createProjection } from "../web/lesson-content.js";
import {
  lessonAssets,
  lessonContent,
  lessonLinks,
} from "../src/lesson-content.mjs";
import { SchoolClient } from "../src/school-client.mjs";
import { Resources } from "../src/document.mjs";
const source =
  '<style>.layout{display:grid;grid-template-columns:1fr 1fr;color:#28452c}</style><div class="layout" data-native="keep" title="a > b"><table style="border:1px solid #aaa"><tbody><tr><td colspan="2"><span style="font-family:Calibri;font-size:18px">Original &amp; text</span></td></tr></tbody></table><img src="https://schoolappweb.blob.core.windows.net/lesson/p.png" onerror="window.attack=1"><script>const preserved = "a > b"; window.attack=1;</script><iframe src="https://www.youtube.com/embed/synthetic"></iframe></div>';
function setup(html = source, options = {}) {
  const window = new Window();
  const p = createProjection(html, window.document, {
    editable: true,
    ...options,
  });
  window.document.body.append(p.container);
  return {
    window,
    p,
    document: window.document,
    change() {
      p.container.dispatchEvent(new window.Event("input", { bubbles: true }));
    },
  };
}
test("visual projection preserves untouched source exactly and edits complex text without dropping source attributes, CSS, scripts or media", () => {
  const { p, document, change } = setup();
  assert.equal(p.value, source);
  assert.equal(document.querySelector("script,[onerror],img[src]"), null);
  assert.match(
    document.head.querySelector("style").textContent,
    /grid-template-columns/,
  );
  document.querySelector("td span").firstChild.data = "Changed <text>";
  change();
  const value = p.value;
  assert.match(value, /Changed &lt;text&gt;/);
  assert.match(value, /data-native="keep"/);
  assert.match(value, /title="a > b"/);
  assert.match(value, /colspan="2"/);
  assert.match(value, /font-family:Calibri;font-size:18px/);
  assert.match(value, /const preserved = "a > b"; window.attack=1;/);
  assert.match(value, /onerror="window.attack=1"/);
  assert.match(
    value,
    /https:\/\/schoolappweb.blob.core.windows.net\/lesson\/p.png/,
  );
  assert.equal(value.includes("data-lab-"), false);
  assert.equal(value.includes("blob:"), false);
});
test("lost opaque blocks fail closed; undoing their removal recovers the draft", () => {
  const { p, document, change } = setup();
  const marker = [...document.querySelectorAll("[data-lab-protected]")].find(
    (n) => n.textContent.includes("Інтерактивний код"),
  );
  const parent = marker.parentNode;
  marker.remove();
  change();
  assert.throws(() => p.value, {
    code: "lesson-content-preservation-required",
  });
  parent.append(marker);
  assert.match(p.value, /window.attack=1/);
});
test("new formatting serializes while protected source survives; runtime image URLs never overwrite native URLs", async () => {
  const { p, document, change } = setup(source, {
    asset: async () => "blob:synthetic",
  });
  await Promise.resolve();
  await Promise.resolve();
  const span = document.querySelector("td span");
  const b = document.createElement("strong");
  b.textContent = "Formatted";
  span.replaceChildren(b);
  change();
  assert.match(p.value, /<strong>Formatted<\/strong>/);
  assert.match(p.value, /src="https:\/\/schoolappweb/);
  assert.equal(p.value.includes("blob:synthetic"), false);
});
test("embedded srcdoc uses a separate projection and re-encodes only its original attribute on edit", () => {
  const html =
    '<p>Before</p><iframe class="st-html-block-frame" srcdoc="&lt;style&gt;p{color:red}&lt;/style&gt;&lt;p&gt;Original&lt;/p&gt;" sandbox="allow-scripts"></iframe>';
  let nestedValue = "<style>p{color:red}</style><p>Changed</p>";
  const { p, document, change } = setup(html, {
    nested: () => ({
      root: new Window().document.createElement("section"),
      get value() {
        return nestedValue;
      },
    }),
  });
  assert.equal(p.value, html);
  change();
  const parsed = document.createElement("template");
  parsed.innerHTML = p.value;
  assert.equal(
    parsed.content.querySelector("iframe").getAttribute("srcdoc"),
    nestedValue,
  );
  assert.match(p.value, /sandbox="allow-scripts"/);
  assert.equal(document.querySelector("iframe"), null);
});
test("local native tabs, collapse and details are adapted without executing handlers or submitting forms", () => {
  const html =
    '<a data-bs-toggle="tab" href="#two" onclick="window.attack=1">Two</a><div id="one" class="tab-pane active">First</div><div id="two" class="tab-pane">Second</div><button data-toggle="collapse" data-target="#extra">More</button><div id="extra" class="collapse">Extra</div><details><summary>Read</summary>Content</details><button onclick="window.attack=1">Unknown</button>';
  const { p, document, window } = setup(html, { editable: false });
  document.querySelector("a").click();
  assert.equal(document.querySelector("#one").hidden, true);
  assert.equal(document.querySelector("#two").hidden, false);
  document.querySelector("button").click();
  assert.equal(document.querySelector("#extra").hidden, false);
  assert.equal(document.querySelectorAll("button")[1].disabled, true);
  assert.equal(window.attack, undefined);
  assert.equal(p.value, html);
});
test("only server offered media from supported origins and classified paths receive handles, including nested HTML", () => {
  const resources = new Resources(new SchoolClient());
  const html =
    '<img src="/images/synthetic.png"><img src="https://untrusted.invalid/track"><img src="/Account/Delete?id=2"><iframe srcdoc="&lt;img src=&quot;https://schoolappweb.blob.core.windows.net/lesson/a.png&quot;&gt;"></iframe>';
  const assets = lessonAssets(
    html,
    resources,
    "https://school-today.com/Course/LessonViewPartial?id=2",
  );
  assert.equal(assets.length, 2);
  assert.ok(assets.every((a) => resources.get(a.id).kind === "file"));
  assert.equal(
    resources.serialize().some(([, r]) => /untrusted|Delete/.test(r.url)),
    false,
  );
});
test("native material extraction excludes official modal controls/scripts and retains authored content and homework", () => {
  const resources = new Resources(new SchoolClient());
  const result = lessonContent(
    '<nav><button>Outer UI</button></nav><div id="descriptionContent"><style>.x{color:red}</style><p>Lesson</p></div><script>officialModal()</script><div id="TabHomework"><div><p>Homework</p></div></div>',
    resources,
    "https://school-today.com/Course/LessonViewPartial?id=2",
  );
  assert.equal(result.description, "<style>.x{color:red}</style><p>Lesson</p>");
  assert.equal(result.homework, "<p>Homework</p>");
  assert.equal(JSON.stringify(result).includes("officialModal"), false);
  assert.equal(lessonContent("<p>Historical fixture</p>", resources), null);
});
test("full HTML documents retain their exact head, doctype, body attributes and footer when body text changes", () => {
  const before =
      '<!DOCTYPE html><html lang="uk"><head><style>body.paper{background:#eee;color:#31452b}</style><script>const sample="<body>fake</body>";</script></head><body class="paper" data-native="unchanged" title="a > b">',
    after = "</body></html>";
  const html = before + "<p>Original</p>" + after;
  const { p, document, change } = setup(html);
  assert.equal(p.value, html);
  assert.equal(document.body.className, "paper");
  assert.equal(document.body.querySelector("script"), null);
  document.querySelector("p").textContent = "Changed";
  change();
  assert.equal(p.value, before + "<p>Changed</p>" + after);
});
test("visual text editing cannot silently remove an original image or exercise control", () => {
  for (const selector of ["img", "button"]) {
    const { p, document, change } = setup(
      '<p>Text</p><img src="/images/original.png"><button onclick="exercise()">Exercise</button>',
    );
    document.querySelector(selector).remove();
    change();
    assert.throws(() => p.value, {
      code: "lesson-content-preservation-required",
    });
  }
});

test("inline files/pages stay opaque and local gallery/link callbacks do not navigate to source URLs", () => {
  const resources = new Resources(new SchoolClient());
  const links = lessonLinks(
    '<a href="/Course/Item?courseID=2">Course</a><a href="https://schoolappweb.blob.core.windows.net/lesson/a.pdf">File</a><a href="/Account/Delete?id=2">Denied</a>',
    resources,
  );
  assert.deepEqual(
    links.map((l) => l.kind),
    ["page", "file"],
  );
  assert.equal(
    links.some((l) => l.source.includes("Delete")),
    false,
  );
  let images = 0,
    opened = 0;
  const { p, document } = setup(
    '<img src="/images/a.png"><a href="/Course/Item?courseID=2">Course</a>',
    {
      editable: false,
      imageAction: () => () => images++,
      linkAction: () => () => opened++,
    },
  );
  document.querySelector("img").click();
  document.querySelector("a").click();
  assert.equal(images, 1);
  assert.equal(opened, 1);
  assert.equal(p.dirty, false);
});
test("saved native blob URLs have an explicit unavailable placeholder and survive other text edits", () => {
  const html =
    '<p>Original</p><img src="blob:https://school-today.com/synthetic-unavailable" alt="Diagram">';
  const { p, document, change } = setup(html);
  assert.match(document.body.textContent, /тимчасове посилання School Today/);
  assert.equal(document.querySelector("img"), null);
  assert.equal(p.value, html);
  document.querySelector("p").textContent = "Changed";
  change();
  assert.match(
    p.value,
    /src="blob:https:\/\/school-today.com\/synthetic-unavailable"/,
  );
  assert.equal(p.value.includes("тимчасове"), false);
});
test("known redirected legacy textbook sources remain inert and keep their original HTML", () => {
  const html =
    '<p>Original</p><img width="180" src="https://subject.com.ua/textbook/synthetic.webp"><a href="https://subject.com.ua/textbook/synthetic.html">Old textbook</a>';
  const { p, document, change } = setup(html);
  assert.equal(document.querySelector("iframe,img,a,button"), null);
  assert.match(document.body.textContent, /Джерело цього зображення змінилося/);
  assert.equal(p.value, html);
  document.querySelector("p").textContent = "Changed";
  change();
  assert.match(
    p.value,
    /src="https:\/\/subject.com.ua\/textbook\/synthetic.webp"/,
  );
  assert.match(
    p.value,
    /href="https:\/\/subject.com.ua\/textbook\/synthetic.html"/,
  );
});
test("simplified visual fallback preserves source styles while keeping them out of the host application", () => {
  const html =
    '<!doctype html><html><head><style>body{display:none}</style><script>attack()</script></head><body id="login" class="attack" style="position:fixed"><p class="original" style="font-size:18px;color:red">Original</p></body></html>';
  const { p, document, change } = setup(html, { applyStyles: false });
  assert.equal(document.head.querySelector("style,script"), null);
  assert.equal(document.body.getAttribute("style"), null);
  assert.equal(document.body.id, "");
  assert.equal(document.querySelector("p").getAttribute("style"), null);
  assert.equal(p.value, html);
  document.querySelector("p").textContent = "Changed";
  change();
  assert.match(p.value, /font-size:18px;color:red/);
  assert.match(p.value, /<script>attack\(\)<\/script>/);
  document.querySelector("p").style.fontWeight = "bold";
  change();
  assert.match(p.value, /font-size: 18px/);
  assert.match(p.value, /color: red/);
  assert.match(p.value, /font-weight: bold/);
});
