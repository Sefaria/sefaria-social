import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { defineConfig, type Plugin } from "vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";

/**
 * Development only (spec 061): Claude asset files are served from another host name than the API, by default
 * http://127.0.0.1:<port> (DEFAULT_CONTENT_ORIGIN in services/asset-content.ts). Vite binds "localhost", which on macOS is
 * [::1] alone, so 127.0.0.1 refused every connection and a saved asset's link did not open. When the server is bound to a
 * loopback address other than 127.0.0.1, this also answers on 127.0.0.1 at the same port with the same handler.
 * Never part of the production server (configureServer runs only under `vite dev`).
 */
function contentHostAlias(): Plugin {
  return {
    name: "social:content-host-alias",
    apply: "serve",
    configureServer(server) {
      server.httpServer?.once("listening", () => {
        const bound = server.httpServer?.address() as AddressInfo | null;
        if (!bound || bound.address === "127.0.0.1" || bound.address === "0.0.0.0" || bound.address === "::") return;
        const alias = createServer(server.middlewares);
        alias.on("error", (e) => server.config.logger.warn(`content host 127.0.0.1:${bound.port} not served: ${e.message}`));
        alias.listen(bound.port, "127.0.0.1");
        server.httpServer?.once("close", () => alias.close());
      });
    },
  };
}

// The Start build (plan section 4.1): the Node server for the social API, webhooks, health and the standalone pages.
// The surface bundle that runs inside the reader page is a separate build: vite.surface.config.ts.
export default defineConfig({
  // PORT (set by a preview tool) wins; otherwise 3200 (3100 is the reader, 3000 is taken).
  server: { port: Number(process.env.PORT) || 3200, strictPort: true },
  resolve: { tsconfigPaths: true },
  plugins: [
    tanstackStart(), // must come before react()
    viteReact(),
    contentHostAlias(),
  ],
});
