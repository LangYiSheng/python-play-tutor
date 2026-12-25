import { fileURLToPath, URL } from "node:url";
import vue from "@vitejs/plugin-vue";
import { defineConfig, type Connect } from "vite";

// Match the student app's history routes without changing the address bar.
const studentEntry: Connect.NextHandleFunction = (req, _res, next) => {
  req.url = req.url?.replace(/^\/(login|world|credits|change-password)\/?(?=\?|$)/, "/student.html");
  next();
};

export default defineConfig({
  plugins: [
    vue(),
    {
      name: "student-entry",
      configureServer(server) { server.middlewares.use(studentEntry); },
      configurePreviewServer(server) { server.middlewares.use(studentEntry); },
    },
  ],
  server: {
    port: 5178,
    strictPort: true,
    fs: { allow: [fileURLToPath(new URL('./', import.meta.url)), fileURLToPath(new URL('../shared/', import.meta.url))] },
    // Trace snapshots are generated HTML, not application pages or HMR inputs.
    watch: {
      ignored: ["**/.tmp*/**", "**/test-results/**", "**/playwright-report/**"],
    },
    proxy: {
      "/api": process.env.API_PROXY ?? "http://127.0.0.1:18081",
      "^/teacher(?:/|$)": { target: process.env.ADMIN_PROXY ?? "http://127.0.0.1:5179", ws: true },
    },
  },
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  build: {
    rollupOptions: {
      input: {
        home: fileURLToPath(new URL("./index.html", import.meta.url)),
        student: fileURLToPath(new URL("./student.html", import.meta.url)),
      },
      output: {
        manualChunks: {
          phaser: ["phaser"],
          "vendor-vue": ["vue", "pinia", "vue-router"],
        },
      },
    },
  },
});
