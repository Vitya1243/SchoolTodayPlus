// Adapt only the JavaScript-backed forms whose contracts were observed on this account.
import { parse } from "acorn";
import { observedRoute } from "./source-routes.mjs";

export function sourceLiteral(code, name) {
  let ast;
  try {
    ast = parse(code, { ecmaVersion: "latest" });
  } catch {
    return undefined;
  }
  function value(n) {
    if (n?.type === "Literal") return n.value;
    if (
      n?.type === "UnaryExpression" &&
      n.operator === "-" &&
      n.argument.type === "Literal"
    )
      return -n.argument.value;
    if (n?.type === "ArrayExpression") return n.elements.map(value);
    if (n?.type === "ObjectExpression")
      return Object.fromEntries(
        n.properties.map((p) => {
          if (p.type !== "Property" || p.computed) throw new Error();
          return [p.key.name ?? p.key.value, value(p.value)];
        }),
      );
    throw new Error();
  }
  let result;
  function walk(n) {
    if (!n || typeof n !== "object") return;
    if (n.type === "VariableDeclarator" && n.id.name === name) {
      try {
        result = value(n.init);
      } catch {}
    }
    for (const v of Object.values(n))
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === "object") walk(v);
  }
  walk(ast);
  return result;
}
export function adaptSourceForms($, url) {
  const path = new URL(url).pathname;
  const scripts = $("script:not([src])")
    .toArray()
    .map((e) => $(e).text())
    .join("\n");
  const scriptList = $("script:not([src])")
    .toArray()
    .map((e) => $(e).text());
  if (
    /^\/Persons\/EditPhoto\/\d+$/.test(path) &&
    scripts.includes("croppedImage") &&
    scripts.includes("form.serialize()")
  ) {
    const form = $('form[method="post" i]').first();
    const file = form.find("input[type=file][name=file]");
    const save = $("#saveBtn");
    const remove = $("#removeBtn");
    const target = new URL(form.attr("action") || url, url);
    if (
      form.length &&
      file.length &&
      save.length &&
      target.origin === new URL(url).origin &&
      target.pathname === path &&
      form.find("input[type=hidden][name=ID]").val() ===
        path.split("/").at(-1) &&
      form.find("input[type=hidden][name=__RequestVerificationToken]").val()
    ) {
      // School Today submits the prepared image as croppedImage. The temporary UI accepts a ready image.
      if (
        remove.length &&
        !remove.is("[hidden],.d-none,[disabled],[aria-disabled=true]")
      ) {
        const deletion = form.clone();
        deletion
          .find("input:not([type=hidden]),textarea,select,button,img,script")
          .remove();
        deletion.attr("data-action-title", "Видалити фото профілю");
        deletion.append(
          $('<button type="submit">').text("Видалити фото профілю"),
        );
        form.after(
          $("<details>").append(
            $("<summary>").text("Видалення фото"),
            deletion,
          ),
        );
      }
      file.attr({
        name: "croppedImage",
        required: "required",
        accept: "image/jpeg,image/png,image/webp",
        "aria-label": "Готове фото профілю (JPEG, PNG або WebP)",
      });
      form.attr({
        enctype: "multipart/form-data",
        "data-action-title": "Завантажити фото профілю",
      });
      form.append(save.clone().attr("type", "submit"));
      save.remove();
      remove.remove();
      form.find("[data-method]").remove();
    }
  }
  if (
    path === "/Messages/SendMessage" &&
    scripts.includes("/Messages/SendMessage") &&
    scripts.includes("new FormData")
  ) {
    const form = $("form#main-form");
    if (form.length) {
      form
        .attr("method", "POST")
        .attr("action", "/Messages/SendMessage")
        .attr("enctype", "multipart/form-data");
      for (const [name, label, accept] of [
        ["files", "Файли", ""],
        ["images", "Зображення", "image/*"],
        ["videos", "Відео", "video/*"],
        ["audios", "Аудіо", "audio/*"],
      ])
        if (
          new RegExp("formData\\.append\\(\\s*[\"\\']" + name + "[\"\\']").test(
            scripts,
          )
        )
          form.append(
            $("<input>").attr({
              type: "file",
              name,
              multiple: "multiple",
              "aria-label": label,
              accept,
            }),
          );
      const save = $("#btnSave");
      if (save.length) {
        form.append(save.clone().attr("type", "submit"));
        save.remove();
      }
    }
  }
  if (
    path === "/PupilLesson/HomeworkAnswer" &&
    $('form[method="post" i]').length
  ) {
    const form = $('form[method="post" i]').first();
    const editor = $("textarea[name=HomeworkAnswer]").first();
    const target = form.find("input[type=hidden][name=HomeworkAnswer]");
    if (editor.length && target.length)
      target.replaceWith(
        editor.clone().attr("aria-label", "Відповідь на завдання"),
      );
    if (
      scripts.includes("paramName") &&
      /paramName\s*:\s*['"]file['"]/.test(scripts) &&
      $("#dropzone-area").length
    ) {
      form.attr("enctype", "multipart/form-data");
      const maxMiB = Number(
        scripts.match(/\bmaxFilesize\s*:\s*(\d+)\s*[,}]/)?.[1],
      );
      const accept = scripts.match(
        /\bacceptedFiles\s*:\s*['"]([\w.*/, +\-]+)['"]/,
      )?.[1];
      form[0].answerRules = {
        meaningfulText: /function\s+isValidAnswerOrFiles\s*\(/.test(scripts),
        maxMiB: maxMiB > 0 && maxMiB < 24 ? maxMiB : undefined,
      };
      form.append(
        $("<input>").attr({
          type: "file",
          name: "file",
          accept: accept || "",
          multiple: "multiple",
          "aria-label": "Файли відповіді",
          "data-indexed-upload": "true",
        }),
      );
    }
    const save = $("#btnSaveHomeworkAnswer");
    if (save.length) {
      form.append(save.clone().attr("type", "submit"));
      save.remove();
    }
    const existing = sourceLiteral(scripts, "myArray");
    if (Array.isArray(existing) && existing.length) {
      const field = form.find("input[name=RemovedFiles]");
      const select = $("<select multiple>").attr({
        name: "RemovedFiles",
        "aria-label": "Видалити з відповіді вибрані вкладення",
        "data-join-values": ",",
      });
      for (const file of existing) {
        if (file?.id && file?.path) {
          select.append(
            $("<option>")
              .attr("value", String(file.id))
              .text(file.name || "Вкладення"),
          );
          const link = $("<a>")
            .attr({ href: file.path, download: "" })
            .text(file.name || "Збережене вкладення");
          link[0].answerFileId = String(file.id);
          form.append(link);
        }
      }
      if (select.find("option").length && field.length)
        field.replaceWith(select);
    }
  }
  if (path === "/SchoolNews") {
    const form = $("form#form-top-filter");
    for (const [name, selector] of [
      ["Type", ".btnType[data-index]"],
      ["FilterType", ".btnFilterType[data-index]"],
    ]) {
      const field = form.find('input[type=hidden][name="' + name + '"]');
      const controls = $(selector);
      if (field.length && controls.length) {
        const select = $("<select>").attr({
          name,
          "aria-label": name === "Type" ? "Тип новин" : "Фільтр новин",
        });
        controls.each((i, e) => {
          const q = $(e);
          const o = $("<option>")
            .attr("value", q.attr("data-index"))
            .text(q.text().trim());
          if (q.attr("data-index") === field.attr("value"))
            o.attr("selected", "selected");
          select.append(o);
        });
        field.replaceWith(select);
        controls.remove();
      }
    }
    if (
      scripts.includes("function OpenNewsModal") &&
      scripts.includes("$.get(newsViewUrl")
    )
      $("[onclick]").each((i, e) => {
        const m = $(e)
          .attr("onclick")
          .match(/^\s*OpenNewsModal\(\s*(\d+)\s*\)\s*;?\s*$/);
        if (m)
          $(e)
            .attr("data-url", "/SchoolNews/View?id=" + m[1])
            .removeAttr("onclick");
      });
  }
  if (path === "/PupilPoints" || path === "/PupilLessonTask") {
    const field = $("form input[name=TimeTypeID]").first();
    const buttons = $(".btnTimeType[data-index]");
    const custom = scripts.match(
      /if\s*\(\s*timeTypeID\s*===\s*(\d+)\s*\)/,
    )?.[1];
    if (field.length && buttons.length) {
      const form = field.closest("form");
      form.attr("data-points-initial-type", field.attr("value") || "");
      if (custom !== undefined) form.attr("data-points-custom-type", custom);
      const select = $("<select>").attr({
        name: "TimeTypeID",
        "aria-label": "Тип періоду",
      });
      buttons.each((i, e) => {
        const q = $(e),
          option = $("<option>")
            .attr("value", q.attr("data-index"))
            .text(q.text().trim());
        if (q.attr("data-index") === field.attr("value"))
          option.attr("selected", "selected");
        select.append(option);
      });
      field.replaceWith(select);
      buttons.remove();
      if (path === "/PupilLessonTask") {
        const period = $("select[name=SelectedTimeID]").first();
        if (period.length && !period.closest("form").is(form)) {
          form.append(period.clone().attr("aria-label", "Період завдань"));
          period.remove();
        }
      }
      for (const name of ["StartDate", "EndDate"])
        form.find('input[type=hidden][name="' + name + '"]').attr({
          type: "text",
          "aria-label":
            name === "StartDate"
              ? "Початок власного періоду (формат School Today)"
              : "Кінець власного періоду (формат School Today)",
        });
    }
  }
  if (path === "/ClassWall" || path === "/ClassWall/LoadMore") {
    $(".btn-show-comments[data-id]").each((i, e) => {
      const id = $(e).attr("data-id");
      if (/^\d+$/.test(id)) {
        const route = observedRoute(scriptList, "/ClassWall/Comments?", {
          messageId: id,
        });
        if (route) $(e).attr("data-url", route);
        else $(e).attr("data-url", "/ClassWall/Comments?messageID=" + id);
      }
    });
    $(".btnLoadMore[data-ticks]").each((i, e) => {
      const ticks = $(e).attr("data-ticks");
      if (/^\d+$/.test(ticks)) {
        let route = observedRoute(scriptList, "/ClassWall/LoadMore?", {
          "data.ticks": ticks,
        });
        if (!route && path === "/ClassWall/LoadMore") {
          const next = new URL(url);
          next.searchParams.set("lastTicks", ticks);
          route = next.href;
        }
        if (route) $(e).attr("data-url", route);
      }
    });
  }
  if (path === "/ClassWall/Comments") {
    const token = $("input[name=__RequestVerificationToken]")
      .first()
      .attr("value");
    const text = $("#new-comment-text");
    const button = $(".btn-add-comment[data-message-id]").first();
    if (text.length && button.length && token) {
      const id = button.attr("data-message-id");
      if (/^\d+$/.test(id)) {
        const form = $("<form>").attr({
          method: "post",
          action: "/ClassWall/AddComment",
        });
        form.append(
          $("<input>").attr({ type: "hidden", name: "messageID", value: id }),
          $("<input>").attr({
            type: "hidden",
            name: "__RequestVerificationToken",
            value: token,
          }),
          $("<textarea>").attr({
            name: "text",
            "aria-label": "Новий коментар",
            required: "required",
          }),
          $('<button type="submit">').text("Додати коментар"),
        );
        button.before(form);
        button.remove();
        text.remove();
      }
    }
    $(".btn-edit-comment[data-id]").each((i, e) => {
      const q = $(e);
      const id = q.attr("data-id");
      if (token && /^\d+$/.test(id)) {
        const form = $("<form>").attr({
          method: "post",
          action: "/ClassWall/EditComment",
        });
        form.append(
          $("<input>").attr({ type: "hidden", name: "id", value: id }),
          $("<input>").attr({
            type: "hidden",
            name: "__RequestVerificationToken",
            value: token,
          }),
          $("<textarea>")
            .attr({
              name: "text",
              "aria-label": "Редагувати власний коментар",
              required: "required",
            })
            .text(q.attr("data-text") || ""),
          $('<button type="submit">').text("Зберегти зміни коментаря"),
        );
        const details = $("<details>").append(
          $("<summary>").text("Редагувати коментар"),
          form,
        );
        q.replaceWith(details);
      }
    });
    $(".btn-delete-comment[data-id]").each((i, e) => {
      const q = $(e);
      const id = q.attr("data-id");
      if (token && /^\d+$/.test(id)) {
        const form = $("<form>").attr({
          method: "post",
          action: "/ClassWall/DeleteComment",
        });
        form.append(
          $("<input>").attr({ type: "hidden", name: "id", value: id }),
          $("<input>").attr({
            type: "hidden",
            name: "__RequestVerificationToken",
            value: token,
          }),
          $('<button type="submit">').text("Видалити власний коментар"),
        );
        q.replaceWith(form);
      }
    });
  }
}
