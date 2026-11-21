import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { readFile, writeFile, readdir, unlink } from "node:fs/promises";

const web = new URL("../web/", import.meta.url);
await build({
  entryPoints: [fileURLToPath(new URL("start.js", web))],
  outfile: fileURLToPath(new URL("start.bundle.js", web)),
  bundle: true,
  minify: true,
  format: "esm",
  target: ["safari16.4", "chrome109", "firefox115"],
  legalComments: "none",
  charset: "utf8",
  logLevel: "info",
});
const styles = [];
const styleDigest = createHash("sha256");
for (const name of ["themes", "style", "glass", "admin"]) {
  const data = await readFile(new URL(name + ".css", web));
  const digest = createHash("sha256").update(data).digest("hex").slice(0, 16);
  const path = `/${name}.${digest}.css`;
  styles.push(path);
  styleDigest.update(data);
  await writeFile(new URL(path.slice(1), web), data);
}
styleDigest.update(await readFile(new URL("lesson-frame.html", web)));
const bytes = Buffer.concat([
  await readFile(new URL("start.bundle.js", web)),
  Buffer.from("\n//# shell-styles=" + styleDigest.digest("hex") + "\n"),
]);
await writeFile(new URL("start.bundle.js", web), bytes);
const hash = createHash("sha256").update(bytes).digest("hex").slice(0, 16);
const entry = `/start.${hash}.js`;
await writeFile(new URL(entry.slice(1), web), bytes);
for (const name of await readdir(web))
  if (
    (/^start\.[a-f0-9]{16}\.js$/.test(name) && "/" + name !== entry) ||
    (/^(themes|style|glass|admin)\.[a-f0-9]{16}\.css$/.test(name) &&
      !styles.includes("/" + name))
  )
    await unlink(new URL(name, web));
for (const name of ["index.html", "offline.html"]) {
  const url = new URL(name, web);
  const html = await readFile(url, "utf8");
  let rewritten = html;
  for (const style of styles) {
    const name = style.split(".")[0].slice(1);
    rewritten = rewritten.replace(
      new RegExp(`href="/${name}(?:\\.[a-f0-9]{16})?\\.css"`),
      `href="${style}"`,
    );
  }
  await writeFile(
    url,
    rewritten.replace(
      /src="\/start\.(?:bundle|[a-f0-9]{16})\.js"/,
      `src="${entry}"`,
    ),
  );
}
const worker = new URL("sw.js", web);
const workerSource = (await readFile(worker, "utf8"))
  .replace(/^const ENTRY = .*;$/m, `const ENTRY = "${entry}";`)
  .replace(
    /^const STYLES = \[[\s\S]*?\];/m,
    "const STYLES = [\n" +
      styles.map((path) => "  " + JSON.stringify(path) + ",").join("\n") +
      "\n];",
  );
await writeFile(worker, workerSource);
await writeFile(
  new URL("shell-version.json", web),
  JSON.stringify({ entry, hash, styles }, null, 2) + "\n",
);
