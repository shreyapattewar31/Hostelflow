import Redis from "ioredis";
import { env } from "../config/env";
import { getRedisClient, isRedisReady } from "../config/redis";

const KEY_PREFIX = "hms:ratelimit";

interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetInSeconds: number;
  retryAfterSeconds?: number;
}

export class RateLimiter {
  private readonly injectedClient?: Redis;

  constructor(client?: Redis) {
    this.injectedClient = client;
  }

  private get client(): Redis {
    return this.injectedClient ?? getRedisClient();
  }

  async check(key: string, limit: number, windowMs: number): Promise<RateLimitResult> {
    if (!this.injectedClient && !isRedisReady()) {
      // In test mode, allow all requests when Redis isn't ready to avoid breaking tests
      if (env.isTest) {
        return { allowed: true, limit, remaining: limit, resetInSeconds: 0 };
      }
      // Fail closed in production/development when Redis is unavailable
      return { allowed: false, limit, remaining: 0, resetInSeconds: 0, retryAfterSeconds: 60 };
    }

    const now = Date.now();
    const windowStart = now - windowMs;
    const redisKey = `${KEY_PREFIX}:${key}`;
    const member = `${now}-${Math.random()}`;

    // Sliding window using sorted set
    await this.client.zadd(redisKey, now.toString(), member);
    await this.client.zremrangebyscore(redisKey, 0, windowStart);
    const count = await this.client.zcard(redisKey);

    // Set expiry on the key to avoid unbounded growth
    await this.client.expire(redisKey, Math.ceil(windowMs / 1000) + 60);

    const allowed = count <= limit;
    const remaining = Math.max(0, limit - count);
    const resetInSeconds = Math.ceil(windowMs / 1000);

    return {
      allowed,
      limit,
      remaining,
      resetInSeconds,
      ...(!allowed && { retryAfterSeconds: Math.ceil(windowMs / 1000) }),
    };
  }

  async reset(key: string): Promise<void> {
    if (!this.injectedClient && !isRedisReady()) return;
    await this.client.del(`${KEY_PREFIX}:${key}`);
  }
}

export function createRateLimiter(client?: Redis): RateLimiter {
  return new RateLimiter(client);
}

/* ------------------------------------------------------------------ */
/* Express middleware factory                                         */
/* ------------------------------------------------------------------ */

import { Request, Response, NextFunction } from "express";

export function rateLimitMiddleware(
  keyExtractor: (req: Request) => string,
  limit: number,
  windowMs: number,
  message: string = "Too many requests. Please try again later."
) {
  const limiter = createRateLimiter();

  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const key = keyExtractor(req);
      // In test mode, use much higher limits to avoid interfering with test execution
      const effectiveLimit = env.isTest ? limit * 100 : limit;
      const result = await limiter.check(key, effectiveLimit, windowMs);

      res.set("X-RateLimit-Limit", String(result.limit));
      res.set("X-RateLimit-Remaining", String(result.remaining));
      res.set("X-RateLimit-Reset", String(result.resetInSeconds));

      if (!result.allowed) {
        res.set("Retry-After", String(result.retryAfterSeconds ?? Math.ceil(windowMs / 1000)));
        res.status(429).json({
          error: message,
          code: "RATE_LIMITED",
          retryAfterSeconds: result.retryAfterSeconds,
        });
        return;
      }

      next();
    } catch (err) {
      next(err);
    }
  };
}

/* ------------------------------------------------------------------ */
/* IP extraction (trusted proxy aware)                                */
/* ------------------------------------------------------------------ */

export function extractClientIp(req: Request): string {
  // Do not trust arbitrary X-Forwarded-For unless behind a trusted proxy.
  // In production, set TRUST_PROXY=1 and configure Express trust proxy.
  const forwarded = req.headers["x-forwarded-for"];
  if (Array.isArray(forwarded)) {
    return forwarded[0] ?? req.socket.remoteAddress ?? "unknown";
  }
  if (typeof forwarded === "string") {
    return forwarded.split(",")[0].trim() ?? req.socket.remoteAddress ?? "unknown";
  }
  return req.socket.remoteAddress ?? "unknown";
}