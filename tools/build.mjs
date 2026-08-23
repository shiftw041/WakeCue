import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const output = join(root, "dist");

rmSync(output, { recursive: true, force: true });
mkdirSync(output, { recursive: true });
cpSync(join(root, "src"), output, { recursive: true });
const indexPath = join(output, "index.html");
const index = readFileSync(indexPath, "utf8").replaceAll('/src/', '/');
writeFileSync(indexPath, index, "utf8");

process.stdout.write("Built dist/ with the dependency-free WakeCue Alpha.\n");
