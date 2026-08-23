import { readFileSync, readdirSync, statSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { extname, join } from "node:path";

const root = join(import.meta.dirname, "..");
const sourceRoot = join(root, "src");
const errors = [];
const forbiddenUiPhrases = ["我将", "我们可以", "本页面用于展示", "这里会", "用于说明", "实现了"];

function walk(directory) {
  return readdirSync(directory).flatMap((entry) => {
    const path = join(directory, entry);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

for (const path of walk(sourceRoot)) {
  const extension = extname(path);
  if (![".html", ".css", ".js", ".svg"].includes(extension)) continue;
  const content = readFileSync(path, "utf8");
  if (content.includes("\uFFFD")) errors.push(`${path}: contains replacement characters`);
  if (extension === ".js") {
    const syntax = spawnSync(process.execPath, ["--check", path], { encoding: "utf8" });
    if (syntax.status !== 0) errors.push(`${path}: ${syntax.stderr.trim()}`);
  }
  if (extension === ".html" || extension === ".js") {
    for (const phrase of forbiddenUiPhrases) {
      if (content.includes(phrase)) errors.push(`${path}: forbidden product copy: ${phrase}`);
    }
  }
}

if (errors.length) {
  process.stderr.write(`${errors.join("\n")}\n`);
  process.exitCode = 1;
} else {
  process.stdout.write("Source checks passed.\n");
}
