import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";

async function configureWorkspace(server) {
  const [{ createApiHandler }, { createWorkspaceStore }, { getDatabasePath }] = await Promise.all([
    import("./server/http.mjs"),
    import("./server/store.mjs"),
    import("./server/local-config.mjs"),
  ]);
  const store = createWorkspaceStore({ databasePath: getDatabasePath() });
  const api = createApiHandler(store);
  server.httpServer?.once("close", () => store.close());
  server.middlewares.use((request, response, next) => {
    api(request, response, next).catch(next);
  });
}

export default defineConfig({
  build: {
    outDir: "dist/client",
  },
  optimizeDeps: {
    include: ["react", "react-dom/client"],
  },
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  server: {
    host: "127.0.0.1",
    allowedHosts: ["terminal.local"],
    warmup: {
      clientFiles: ["./src/main.jsx"],
    },
  },
  plugins: [
    react(),
    tailwindcss(),
    { name: "dispatcher-api", configureServer: configureWorkspace, configurePreviewServer: configureWorkspace },
  ],
});
