import { readdir } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
for (const dir of ["src", "web", "tools", "test", "cloud"]) {
  let files = [];
  try {
    files = await readdir(new URL("../" + dir + "/", import.meta.url));
  } catch {
    continue;
  }
  for (const name of files.filter((x) => /\.(mjs|js)$/.test(x))) {
    const result = spawnSync(
      process.execPath,
      [
        "--check",
        fileURLToPath(new URL("../" + dir + "/" + name, import.meta.url)),
      ],
      { encoding: "utf8", windowsHide: true },
    );
    if (result.status !== 0) {
      console.error("Syntax check failed: " + dir + "/" + name);
      process.exitCode = 1;
    }
  }
}
if (!process.exitCode) console.info("Source syntax checks passed");
