import type { Server } from "http";
import { assertRazorpayConfigured, env } from "./config/env";
import { connectDB, disconnectDB } from "./config/db";
import { connectRedis, disconnectRedis } from "./config/redis";
import { createApp } from "./app";
import { startBillingScheduler } from "./services/billingScheduler";

const app = createApp();
let httpServer: Server | null = null;
let shuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[api] Received ${signal}; shutting down`);

  const forceExit = setTimeout(() => {
    console.error("[api] Graceful shutdown timed out");
    process.exit(1);
  }, 10000);
  forceExit.unref();

  try {
    if (httpServer) {
      await new Promise<void>((resolve, reject) => {
        httpServer!.close((error) => (error ? reject(error) : resolve()));
        httpServer!.closeIdleConnections();
      });
    }
    await disconnectRedis();
    await disconnectDB();
    clearTimeout(forceExit);
    process.exit(0);
  } catch (error) {
    console.error("[api] Shutdown error:", error instanceof Error ? error.message : error);
    clearTimeout(forceExit);
    process.exit(1);
  }
}

async function start(): Promise<void> {
  try {
    if (env.isProduction && !process.env.JWT_SECRET) {
      console.warn("[api] JWT_SECRET not set — using ephemeral session secret.");
    }
    if (env.isProduction && (!env.razorpayKeyId || !env.razorpayKeySecret || !env.razorpayWebhookSecret)) {
      console.warn("[api] Razorpay credentials not configured — payment endpoints will be unavailable.");
    }
    await connectDB();
    await connectRedis();
    httpServer = app.listen(env.port, "0.0.0.0", () => {
      console.log(`[api] Hostel Management API listening on http://0.0.0.0:${env.port}`);
    });
    startBillingScheduler();
    process.on("SIGTERM", () => void shutdown("SIGTERM"));
    process.on("SIGINT", () => void shutdown("SIGINT"));
  } catch (error) {
    console.error("[api] Failed to start:", error instanceof Error ? error.message : error);
    await disconnectRedis().catch(() => undefined);
    await disconnectDB().catch(() => undefined);
    process.exit(1);
  }
}

void start();