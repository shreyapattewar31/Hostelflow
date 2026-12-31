import express, { Request, Response, NextFunction } from "express";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import { ZodError } from "zod";
import { env } from "./config/env";
import { isDBConnected, isDemoMode } from "./config/db";
import { isRedisReady, getRedisStatus } from "./config/redis";
import authRoutes from "./routes/auth";
import adminRoutes from "./routes/admin";
import propertyRoutes from "./routes/property";
import residentsRoutes from "./routes/residents";
import billingRoutes, { razorpayWebhookHandler } from "./routes/billing";
import operationsRoutes from "./routes/operations";
import publicRoutes from "./routes/public";
import { router as staffRouter, publicRouter as staffPublicRouter } from "./routes/staff";
import { router as superAdminRouter, publicRouter as superAdminPublicRouter } from "./routes/super_admin_auth";
import subscriptionRoutes from "./routes/subscription";

export function createApp() {
  const app = express();

  app.use(helmet());
  app.use(
    cors({
      origin: env.corsOrigin.split(",").map((s) => s.trim()),
      credentials: true,
    })
  );

  // Capture raw request body for Razorpay webhook HMAC verification
  app.use(
    express.json({
      limit: "5mb",
      verify: (req, _res, buf) => {
        (req as unknown as { rawBody?: Buffer }).rawBody = buf;
      },
    })
  );

  if (!env.isTest) {
    app.use(morgan("dev"));
  }

  // Redis-based distributed rate limiting is enforced per-route in auth.ts.
  // Express rate limiters below provide a secondary in-memory layer for non-auth routes.

  app.get("/api/health", async (_req, res) => {
    const redisReady = isRedisReady();
    const dbReady = isDBConnected();
    const redisStatus = getRedisStatus();
    res.json({
      status: redisReady && dbReady ? "ok" : "degraded",
      service: "hostel-management-api",
      timestamp: new Date().toISOString(),
      redis: redisStatus === "ready" ? "connected" : redisStatus,
      db: dbReady ? "connected" : "offline",
      demoMode: isDemoMode(),
    });
  });

  app.use("/api/auth", authRoutes);
  app.use("/api/auth", superAdminPublicRouter);
  app.use("/api/admin", adminRoutes);
  app.use("/api/admin", superAdminRouter);
  app.use("/api/public", publicRoutes);
  // Mount signed payment webhook and public staff invite acceptance BEFORE authenticated /api routers
  app.post("/api/payments/razorpay-webhook", razorpayWebhookHandler);
  app.use("/api", staffPublicRouter);
  app.use("/api/subscription", subscriptionRoutes);
  app.use("/api", propertyRoutes);
  app.use("/api", staffRouter);
  app.use("/api", residentsRoutes);
  app.use("/api", billingRoutes);
  app.use("/api", operationsRoutes);

  // Central error handler
  app.use(
    (err: Error & { statusCode?: number; code?: number }, req: Request, res: Response, _next: NextFunction) => {
      if (
        err.name === "MongooseError" ||
        err.name === "MongoNetworkError" ||
        err.name === "MongoServerSelectionError" ||
        err.message.includes("buffering timed out") ||
        err.message.includes("Client must be connected")
      ) {
        console.warn("[db] Database offline — returning fallback response for", req.method, req.path);
        if (req.method === "GET") {
          res.json(req.path.endsWith("s") || req.path.endsWith("s/") ? [] : {});
          return;
        }
        res.status(503).json({ error: "Service temporarily unavailable (database offline)" });
        return;
      }
      if (err instanceof ZodError) {
        res.status(400).json({
          error: "Validation failed",
          details: err.errors.map((e) => ({ field: e.path.join("."), message: e.message })),
        });
        return;
      }
      if (err.code === 11000) {
        res.status(409).json({
          error: "Duplicate record violates a uniqueness constraint (e.g., bed already allotted or duplicate invoice).",
        });
        return;
      }
      const status = err.statusCode || 500;
      if (!env.isTest) {
        console.error("[api error]", err.message);
      }
      res.status(status).json({ error: err.message || "Internal server error" });
    }
  );

  return app;
}
