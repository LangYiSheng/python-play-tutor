import { createReadStream, existsSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const pythonRuntimeRoot = path.resolve(
  fileURLToPath(new URL("../frontend/public/python-runtime", import.meta.url)),
);
const frontendAssetsRoot = path.resolve(
  fileURLToPath(new URL("../frontend/public/assets", import.meta.url)),
);
const pythonRuntimeMime: Record<string, string> = {
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".wasm": "application/wasm",
  ".json": "application/json; charset=utf-8",
  ".zip": "application/zip",
  ".txt": "text/plain; charset=utf-8",
  ".png": "image/png",
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
};

export default defineConfig(({ mode }) => {
  const preview = mode === "question-demo";
  return {
    base: "/teacher/",
    publicDir: fileURLToPath(new URL("../frontend/public", import.meta.url)),
    build: { copyPublicDir: false },
    plugins: [
      ...(preview ? [{
        name: "teacher-question-demo",
        transformIndexHtml: {
          order: "pre" as const,
          handler: (html: string) => html.replace("/src/main.tsx", "/question-demo/main.jsx"),
        },
      }] : []),
      react(),
      tailwindcss(),
      {
        name: "python-runtime-dev",
        configureServer(server) {
          server.middlewares.use((req, res, next) => {
            const rawUrl = req.url?.split("?")[0] ?? "";
            let baseRoot: string | null = null;
            let prefix = "";
            if (rawUrl.startsWith("/python-runtime/")) {
              baseRoot = pythonRuntimeRoot;
              prefix = "/python-runtime/";
            } else if (rawUrl.startsWith("/assets/pixel/") || rawUrl.startsWith("/assets/maps/")) {
              baseRoot = frontendAssetsRoot;
              prefix = "/assets/";
            }
            if (!baseRoot) {
              next();
              return;
            }
            res.setHeader("Access-Control-Allow-Origin", "*");
            res.setHeader("X-Content-Type-Options", "nosniff");
            let rel: string;
            try {
              rel = decodeURIComponent(rawUrl.slice(prefix.length));
            } catch {
              res.statusCode = 400;
              res.end("Bad Request");
              return;
            }
            const filePath = path.resolve(baseRoot, rel);
            if (!filePath.startsWith(baseRoot + path.sep) || !existsSync(filePath)) {
              res.statusCode = 404;
              res.end("Not Found");
              return;
            }
            const stat = statSync(filePath);
            if (!stat.isFile()) {
              res.statusCode = 404;
              res.end("Not Found");
              return;
            }
            const ext = path.extname(filePath).toLowerCase();
            if (pythonRuntimeMime[ext]) res.setHeader("Content-Type", pythonRuntimeMime[ext]);
            res.setHeader("Content-Length", String(stat.size));
            if (req.method === "HEAD") {
              res.end();
              return;
            }
            createReadStream(filePath).pipe(res);
          });
        },
      },
    ],
    resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
    server: {
      host: "127.0.0.1",
      strictPort: true,
      fs: {
        allow: [
          fileURLToPath(new URL(".", import.meta.url)),
          fileURLToPath(new URL("../shared", import.meta.url)),
          ...(preview ? [fileURLToPath(new URL("../demos/question-studio", import.meta.url))] : []),
        ],
      },
      proxy: preview ? undefined : { "/api": { target: process.env.API_PROXY ?? "http://127.0.0.1:18081", ws: true } },
    },
    test: {
      include: ["tests/**/*.test.{ts,tsx}", "question-demo/*.test.jsx"],
      environment: "jsdom",
      pool: "vmThreads",
      setupFiles: ["./tests/setup.ts"],
      clearMocks: true,
      restoreMocks: true,
      unstubGlobals: true,
      testTimeout: 15000,
    },
  };
});
