export function csvRows(rows) {
  const cell = (value) => {
    let text = String(value ?? "").replace(/\r?\n/g, " ");
    if (/^[\s]*[=+\-@]/.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
  };
  return "\uFEFF" + rows.map((row) => row.map(cell).join(";")).join("\r\n");
}
export function downloadTable(table, name = "SchoolToday+") {
  const rows = [...table.querySelectorAll("tr")]
    .map((row) =>
      [...row.children]
        .filter((cell) => ["TD", "TH"].includes(cell.tagName))
        .map((cell) => {
          const clone = cell.cloneNode(true);
          for (const node of clone.querySelectorAll(
            "details,button,input,select,textarea,img",
          ))
            node.remove();
          return clone.textContent.replace(/\s+/g, " ").trim();
        }),
    )
    .filter((row) => row.length);
  const url = URL.createObjectURL(
    new Blob([csvRows(rows)], { type: "text/csv;charset=utf-8" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = name.replace(/[\\/:*?"<>|]/g, "_") + ".csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
