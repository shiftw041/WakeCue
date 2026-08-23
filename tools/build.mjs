import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const output = join(root, "dist");
const mediaPipeRoot = join(root, "node_modules", "@mediapipe", "tasks-vision");

rmSync(output, { recursive: true, force: true });
mkdirSync(output, { recursive: true });
cpSync(join(root, "src"), output, { recursive: true });
const mediaPipeOutput = join(output, "vendor", "mediapipe");
mkdirSync(mediaPipeOutput, { recursive: true });
cpSync(join(mediaPipeRoot, "vision_bundle.mjs"), join(mediaPipeOutput, "vision_bundle.mjs"));
cpSync(join(mediaPipeRoot, "wasm"), join(mediaPipeOutput, "wasm"), { recursive: true });
const indexPath = join(output, "index.html");
const index = readFileSync(indexPath, "utf8").replaceAll('/src/', '/');
writeFileSync(indexPath, index, "utf8");

process.stdout.write("Built dist/ with WakeCue Alpha and its local vision runtime.\n");
