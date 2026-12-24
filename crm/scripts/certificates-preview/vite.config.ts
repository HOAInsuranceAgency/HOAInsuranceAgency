import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { loadEnv, type Plugin } from "vite";
import { ACORD25_TEMPLATE_PATH } from "../../src/lib/acordRegistry";
import { createPreviewConfig } from "../preview-support/config";

// Blank form verified against the main and staging CRM objects on Dec 18.
// Keep licensed bytes and the operator's local path out of source and builds.
const fingerprint = "2416af0d85a8a6d39462e21dd9726827e94cf6cc11220cd86de5a65a6fd12a0a";
const template: Plugin = {
  name: "local-acord-25",
  configureServer(server) {
    const directory = fileURLToPath(new URL(".", import.meta.url));
    const { HOA_ACORD25_FILE } = loadEnv("development", directory, "HOA_ACORD25_");
    server.middlewares.use(async (req, res, next) => {
      if (req.url !== "/" + ACORD25_TEMPLATE_PATH) return next();
      if (req.method !== "GET" || req.headers.host !== "127.0.0.1:18539" ||
          req.headers["sec-fetch-site"] !== "same-origin") {
        res.writeHead(403).end();
        return;
      }
      try {
        const bytes = await readFile(HOA_ACORD25_FILE);
        if (createHash("sha256").update(bytes).digest("hex") !== fingerprint) {
          res.writeHead(409).end();
          return;
        }
        res.writeHead(200, { "Content-Type": "application/pdf", "Cache-Control": "no-store" }).end(bytes);
      } catch {
        res.writeHead(404).end();
      }
    });
  },
};
const config = createPreviewConfig(import.meta.url, {
  port: 18539,
  modules: ["client", "storage", "scopedStorage"],
  replacements: {
    "src/components/BusinessDraftButton": new URL("./FrontDraft.tsx", import.meta.url),
  },
});
config.plugins = [template, ...(config.plugins ?? [])];
export default config;
