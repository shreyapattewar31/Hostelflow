import { createServer } from "http";
import { createRequire } from "module";
import path from "path";
import { parse } from "url";
import { connectDB, disconnectDB } from "./backend/src/config/db";
import { connectRedis, disconnectRedis } from "./backend/src/config/redis";
import { createApp } from "./backend/src/app";
import { startBillingScheduler } from "./backend/src/services/billingScheduler";

const frontendDir = path.join(process.cwd(), "frontend");
const requireFromFrontend = createRequire(path.join(frontendDir, "package.json"));
const nextFactory = requireFromFrontend("next") as typeof import("next").default;

const dev = process.env.NODE_ENV !== "production";
const port = Number(process.env.PORT || 3000);
const hostname = "0.0.0.0";

async function start(): Promise<void> {
  const nextApp = nextFactory({
    dev,
    dir: frontendDir,
    hostname,
    port,
  });
  const handle = nextApp.getRequestHandler();

  await connectDB();
  await connectRedis();
  await nextApp.prepare();

  const apiApp = createApp();

  const server = createServer((req, res) => {
    const rawUrl = req.url || "/";
    if (rawUrl === "/api" || rawUrl.startsWith("/api/") || rawUrl.startsWith("/api?")) {
      apiApp(req, res);
      return;
    }
    const parsedUrl = parse(rawUrl, true);
    void handle(req, res, parsedUrl);
  });

  server.listen(port, hostname, () => {
    console.log(`[hostelflow] Unified server listening on http://${hostname}:${port} (${dev ? "dev" : "prod"})`);
  });

  startBillingScheduler();

  const shutdown = async (signal: string) => {
    console.log(`[hostelflow] Received ${signal}; shutting down`);
    server.close();
    await disconnectRedis().catch(() => undefined);
    await disconnectDB().catch(() => undefined);
    process.exit(0);
  };

  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

start().catch((err) => {
  console.error("[hostelflow] Failed to start:", err instanceof Error ? err.message : err);
  process.exit(1);
});
