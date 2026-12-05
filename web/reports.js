import { el, button, icon, defaultValues } from "./ui.js";
import { motion } from "./experience.js";
import { downloadTable } from "./export.js";
export function renderReports(model, actions, options, { docText, empty }) {
  const root = el("div", undefined, "other-ui report-browser");
  let phase = "years";
  let periodKey;
  let yearIndex;
  let indexTask;
  let mounted = false,
    paused = false;
  root.mountOther = () => {
    mounted = true;
    if (paused && phase === "years") years();
  };
  const form = model.filters?.find((f) =>
      f.fields.some((x) => x.name === "SchoolYearID"),
    ),
    field = form?.fields.find((f) => f.name === "SchoolYearID");
  const selected =
      field?.options?.find((o) => o.selected) || field?.options?.[0],
    yearLabel = selected?.label || "Табель";
  const animate = () => {
    if (root.isConnected) motion(root, { direction: 1 });
  };
  root.localBack = () => {
    if (phase === "report") {
      periods();
      animate();
      return true;
    }
    if (phase === "periods") {
      if (options.type === "resource")
        (actions.backSection || actions.section)("timesheet");
      else {
        years();
        animate();
      }
      return true;
    }
    (actions.backSection || actions.section)("other");
    return true;
  };
  root.restoreLocalView = (view, animateView = false) => {
    if (typeof view === "string" && view.startsWith("report:")) {
      const [, group, column] = view
        .split(":")
        .map((part, i) => (i ? Number(part) : part));
      if (periodKey === view || !model.groups?.[group]?.headers[column]) return;
      report(group, column);
    } else if (view === "periods" || options.type === "resource") {
      if (phase === "periods") return;
      periods();
    } else {
      if (phase === "years") return;
      years();
    }
    if (animateView) animate();
  };
  function years() {
    periodKey = undefined;
    if (paused) {
      indexTask = null;
      paused = false;
    }
    phase = "years";
    root.replaceChildren(el("p", "Обери навчальний рік", "muted"));
    const list = el("div", undefined, "menu-list"),
      status = el("p", "Перевіряємо наявність оцінок…", "muted report-status");
    status.setAttribute("role", "status");
    const offered = [...(field?.options || [])]
      .filter((o) => !o.disabled)
      .sort((a, b) => b.label.localeCompare(a.label));
    const draw = () => {
      if (phase !== "years") return;
      list.replaceChildren();
      for (const year of offered.filter(
        (y) => yearIndex?.get(y.value)?.hasGrades,
      )) {
        const b = button(
          "",
          () => {
            if (year.value === selected?.value) {
              if (actions.localView) actions.localView(root, "periods");
              else {
                periods();
                animate();
              }
            } else if (actions.openReport)
              actions.openReport(yearIndex.get(year.value).result);
            else
              actions.filter(form.id, {
                ...defaultValues(form),
                SchoolYearID: year.value,
              });
          },
          "menu-row",
        );
        b.append(icon("file"), el("span", year.label), icon("next"));
        list.append(b);
      }
    };
    root.append(list, status);
    draw();
    if (!indexTask) {
      yearIndex ||= new Map();
      const hasGrades = (value) =>
        (value.groups || []).some((g) =>
          g.rows.some((r) =>
            r.cells.slice(1).some((c) => {
              const t = docText(c);
              return t && !/^(?:[—–_\-]|0|не вказано)$/i.test(t);
            }),
          ),
        );
      yearIndex.set(selected?.value, { hasGrades: hasGrades(model) });
      indexTask = (async () => {
        draw();
        for (const year of offered) {
          if (year.value === selected?.value) continue;
          if (mounted && (!root.isConnected || phase !== "years")) {
            paused = true;
            break;
          }
          if (yearIndex.get(year.value) && !yearIndex.get(year.value).error)
            continue;
          try {
            if (!actions.readReportYear) continue;
            const result = await actions.readReportYear(form.id, {
              ...defaultValues(form),
              SchoolYearID: year.value,
            });
            if (result.stale) throw Error("Застарілий кеш");
            yearIndex.set(year.value, {
              hasGrades: hasGrades(result.value),
              result,
            });
          } catch {
            yearIndex.set(year.value, { error: true });
          }
          draw();
        }
      })();
    }
    indexTask.then(() => {
      if (phase !== "years") return;
      const failed = [...yearIndex.values()].some((v) => v.error);
      status.textContent = failed
        ? "Частину табелів не вдалося перевірити. Це не означає, що вони порожні."
        : "";
      if (!list.children.length && !failed)
        list.append(empty("Табелів з оцінками поки немає"));
      if (failed)
        status.append(
          button(
            "Спробувати ще",
            () => {
              indexTask = null;
              years();
            },
            "other-link",
          ),
        );
    });
  }
  function periods() {
    phase = "periods";
    periodKey = undefined;
    root.replaceChildren(el("h2", yearLabel, "other-thread-title"));
    const list = el("div", undefined, "menu-list");
    for (const [g, group] of (model.groups || []).entries())
      for (let i = 1; i < group.headers.length; i++) {
        const label = group.headers[i];
        if (!label) continue;
        const hasGrades = group.rows.some((r) => {
          const value = docText(r.cells[i]);
          return value && value !== "—" && value !== "_";
        });
        if (!hasGrades && !/семестр|річн/i.test(label)) continue;
        const b = button(
          "",
          () => {
            if (actions.localView) actions.localView(root, `report:${g}:${i}`);
            else {
              report(g, i);
              animate();
            }
          },
          "menu-row",
        );
        const copy = el("span");
        copy.append(el("strong", label));
        if (!hasGrades)
          copy.append(el("small", "Оцінки ще не виставлено", "muted"));
        b.append(icon("file"), copy, icon("next"));
        list.append(b);
      }
    if (!list.children.length)
      list.append(empty("Табель за цей рік ще не надано"));
    root.append(list);
    for (const report of model.reports || [])
      root.append(
        button(
          report.label || "Офіційний звіт",
          () => actions.resource(report.id),
          "other-quiet",
        ),
      );
  }
  function report(g, index) {
    phase = "report";
    periodKey = `report:${g}:${index}`;
    const group = model.groups[g];
    root.replaceChildren(
      button(
        "До переліку табелів",
        () => {
          if (actions.goBack) actions.goBack();
          else {
            periods();
            animate();
          }
        },
        "other-link",
      ),
      el("h2", group.headers[index], "other-thread-title"),
      el("p", yearLabel, "muted"),
    );
    const list = el("div", undefined, "report-list"),
      head = el("div", undefined, "report-row report-head");
    head.append(el("span", "Предмет"), el("span", "Оцінка"));
    list.append(head);
    for (const row of group.rows) {
      const value = docText(row.cells[index]);
      const item = el("div", undefined, "report-row");
      item.append(
        el("span", docText(row.cells[0])),
        el(
          "strong",
          value && value !== "_" ? value : "—",
          value && value !== "—" && value !== "_" ? "report-mark" : "",
        ),
      );
      list.append(item);
    }
    if (!group.rows.length)
      list.append(empty("School Today не повернув предметів для цього року"));
    root.append(list);
    root.append(
      button(
        "Експорт CSV",
        () => {
          const table = el("table"),
            header = el("tr");
          header.append(el("th", "Предмет"), el("th", "Оцінка"));
          table.append(header);
          for (const row of group.rows) {
            const tr = el("tr");
            tr.append(
              el("td", docText(row.cells[0])),
              el("td", docText(row.cells[index])),
            );
            table.append(tr);
          }
          downloadTable(table, yearLabel + " · " + group.headers[index]);
        },
        "other-quiet",
      ),
    );
  }
  if (options.type === "resource") periods();
  else years();
  return root;
}
