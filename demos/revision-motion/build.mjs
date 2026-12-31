// Usage: node demos/revision-motion/build.mjs [directory with lesson-04.png and lesson-05.png]
// Reuse the local teacher UI. The standalone file and any course media stay out of Git.
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { build } from "../../admin/node_modules/vite/dist/node/index.js";
import react from "../../admin/node_modules/@vitejs/plugin-react/dist/index.js";
import tailwind from "../../admin/node_modules/@tailwindcss/vite/dist/index.mjs";

const folder = dirname(fileURLToPath(import.meta.url));
const output = resolve(folder, "../../.local/dev-notes/revision-motion");
const src = name => resolve(folder, "../../admin", name).replaceAll("\\", "/");
const slides = process.argv[2] && resolve(process.argv[2]);
const embedded = slides ? [4, 5].map(n =>
  "data:image/png;base64," + readFileSync(join(slides, "lesson-0" + n + ".png")).toString("base64")
) : [];
process.chdir(folder);
const bundle = await build({
  root: folder,
  configFile: false,
  publicDir: false,
  logLevel: "warn",
  plugins: [react(), tailwind()],
  resolve: { alias: [
    { find: "@", replacement: src("src") },
    ...["react", "react-dom", "lucide-react"].map(name => ({ find: name, replacement: src("node_modules/" + name) })),
  ] },
  define: { "process.env.NODE_ENV": '"production"', __PREVIEW_SLIDES__: JSON.stringify(embedded) },
  build: {
    write: false,
    target: "es2022",
    cssCodeSplit: false,
    lib: { entry: join(folder, "preview.jsx"), formats: ["iife"], name: "RevisionMotion",
      fileName: "preview", cssFileName: "preview" },
  },
});
const assets = (Array.isArray(bundle) ? bundle[0] : bundle).output;
const js = assets.find(it => it.type === "chunk").code.replace(/<\/script/gi, "<\\/script");
const css = assets.find(it => it.fileName.endsWith(".css")).source;
const html = `<!doctype html><html lang="zh-CN">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:; connect-src 'none'; base-uri 'none'; form-action 'none'">
<title>AI 改题 · 动效预览</title><link rel="icon" href="data:,"><style>${css}</style></head>
<body><div id="root"></div><script>${js}</script></body></html>`;
mkdirSync(output, { recursive: true });
writeFileSync(join(output, "index.html"), html);
// Each entry can be opened directly or copied as a standalone file.
for (const [file, entry, title] of [
  ["ad", "sweep", "A+D · 浮字与掠光"],
  ["flow", "flow", "AI 出题 · 从生成到修改"],
  ["generate", "generate", "AI 出题 · 生成动效"],
  ["review", "review", "AI 改题 · 对照与改后"],
]) {
  writeFileSync(join(output, file + ".html"), html.replace('<html lang="zh-CN">', '<html lang="zh-CN" data-entry="' + entry + '">')
    .replace("<title>AI 改题 · 动效预览", "<title>" + title));
}
console.log("Wrote", join(output, "index.html"), Buffer.byteLength(html), "bytes with", embedded.length, "embedded slides");
