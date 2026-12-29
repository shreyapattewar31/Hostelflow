import { EventEmitter } from "events";
import Redis, { RedisOptions } from "ioredis";
import { env } from "./env";

interface RedisConnectionOptions {
  maxRetriesPerRequest?: number | null;
  enableOfflineQueue?: boolean;
  lazyConnect?: boolean;
  enableReadyCheck?: boolean;
}

interface StoredValue {
  value: string;
  expiresAt?: number;
}

interface StoredZSet {
  members: Map<string, number>;
  expiresAt?: number;
}

/**
 * In-memory Redis mock for environments without a running Redis server.
 * Data is ephemeral and lost on container restart.
 */
class InMemoryRedis extends EventEmitter {
  status: string = "ready";
  private readonly strings = new Map<string, StoredValue>();
  private readonly zsets = new Map<string, StoredZSet>();

  private pruneString(key: string): StoredValue | null {
    const entry = this.strings.get(key);
    if (!entry) return null;
    if (entry.expiresAt !== undefined && Date.now() > entry.expiresAt) {
      this.strings.delete(key);
      return null;
    }
    return entry;
  }

  private pruneZSet(key: string): StoredZSet | null {
    const entry = this.zsets.get(key);
    if (!entry) return null;
    if (entry.expiresAt !== undefined && Date.now() > entry.expiresAt) {
      this.zsets.delete(key);
      return null;
    }
    return entry;
  }

  async connect(): Promise<void> {
    this.status = "ready";
    this.emit("ready");
  }

  async quit(): Promise<string> {
    this.status = "end";
    this.emit("end");
    return "OK";
  }

  disconnect(): void {
    this.status = "end";
    this.emit("end");
  }

  async get(key: string): Promise<string | null> {
    return this.pruneString(key)?.value ?? null;
  }

  async set(key: string, value: string, ...args: (string | number)[]): Promise<"OK" | null> {
    let ttlSeconds: number | undefined;
    let onlyIfAbsent = false;

    for (let i = 0; i < args.length; i++) {
      const token = String(args[i]).toUpperCase();
      if (token === "EX" && i + 1 < args.length) {
        ttlSeconds = Number(args[i + 1]);
        i++;
      } else if (token === "PX" && i + 1 < args.length) {
        ttlSeconds = Number(args[i + 1]) / 1000;
        i++;
      } else if (token === "NX") {
        onlyIfAbsent = true;
      }
    }

    if (onlyIfAbsent && this.pruneString(key) !== null) {
      return null;
    }

    const expiresAt = ttlSeconds !== undefined ? Date.now() + ttlSeconds * 1000 : undefined;
    this.strings.set(key, { value: String(value), expiresAt });
    return "OK";
  }

  async del(...keys: string[]): Promise<number> {
    let removed = 0;
    for (const key of keys) {
      if (this.strings.delete(key)) removed++;
      if (this.zsets.delete(key)) removed++;
    }
    return removed;
  }

  async incr(key: string): Promise<number> {
    const existing = this.pruneString(key);
    const next = (existing ? Number(existing.value) || 0 : 0) + 1;
    this.strings.set(key, { value: String(next), expiresAt: existing?.expiresAt });
    return next;
  }

  async zadd(key: string, score: string | number, member: string): Promise<number> {
    let set = this.pruneZSet(key);
    if (!set) {
      set = { members: new Map<string, number>() };
      this.zsets.set(key, set);
    }
    const isNew = !set.members.has(member);
    set.members.set(member, Number(score));
    return isNew ? 1 : 0;
  }

  async zremrangebyscore(key: string, min: string | number, max: string | number): Promise<number> {
    const set = this.pruneZSet(key);
    if (!set) return 0;
    const minScore = min === "-inf" ? -Infinity : Number(min);
    const maxScore = max === "+inf" ? Infinity : Number(max);
    let removed = 0;
    for (const [member, score] of set.members.entries()) {
      if (score >= minScore && score <= maxScore) {
        set.members.delete(member);
        removed++;
      }
    }
    return removed;
  }

  async zcard(key: string): Promise<number> {
    return this.pruneZSet(key)?.members.size ?? 0;
  }

  async expire(key: string, seconds: number): Promise<number> {
    const expiresAt = Date.now() + Number(seconds) * 1000;
    const strEntry = this.pruneString(key);
    if (strEntry) {
      strEntry.expiresAt = expiresAt;
      return 1;
    }
    const zEntry = this.pruneZSet(key);
    if (zEntry) {
      zEntry.expiresAt = expiresAt;
      return 1;
    }
    return 0;
  }

  async keys(pattern: string): Promise<string[]> {
    const regex = new RegExp(
      "^" + pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*") + "$"
    );
    const allKeys = new Set<string>();
    for (const k of this.strings.keys()) {
      if (this.pruneString(k) && regex.test(k)) allKeys.add(k);
    }
    for (const k of this.zsets.keys()) {
      if (this.pruneZSet(k) && regex.test(k)) allKeys.add(k);
    }
    return Array.from(allKeys);
  }

  async eval(script: string, _numKeys: number, ...args: (string | number)[]): Promise<unknown[]> {
    const key = String(args[0]);
    const now = Number(args[1]);

    // OTP verify-and-consume Lua script
    if (script.includes("CHALLENGE_NOT_FOUND")) {
      const candidateHex = String(args[2]);
      const maxAttempts = Number(args[3]);
      const raw = await this.get(key);
      if (!raw) return [0, "CHALLENGE_NOT_FOUND"];

      const challenge = JSON.parse(raw) as {
        hashHex: string;
        expiresAt: number;
        attempts: number;
        used?: boolean;
      };
      if (challenge.used) return [0, "CHALLENGE_USED"];
      if (now > challenge.expiresAt) {
        await this.del(key);
        return [0, "CHALLENGE_EXPIRED"];
      }
      if (challenge.attempts >= maxAttempts) {
        await this.del(key);
        return [0, "MAX_ATTEMPTS_EXCEEDED"];
      }

      challenge.attempts += 1;
      const ttl = Math.max(1, Math.floor((challenge.expiresAt - now) / 1000));
      await this.set(key, JSON.stringify(challenge), "EX", ttl);

      if (candidateHex === challenge.hashHex) {
        await this.del(key);
        return [1, "OK"];
      }
      if (challenge.attempts >= maxAttempts) {
        await this.del(key);
        return [0, "MAX_ATTEMPTS_EXCEEDED"];
      }
      return [0, "INVALID_OTP"];
    }

    // Registration verification proof consume Lua script
    if (script.includes("PROOF_NOT_FOUND")) {
      const raw = await this.get(key);
      if (!raw) return [0, "PROOF_NOT_FOUND"];

      const proof = JSON.parse(raw) as {
        phone: string;
        expiresAt: number;
        used?: boolean;
      };
      if (proof.used) return [0, "PROOF_USED"];
      if (now > proof.expiresAt) {
        await this.del(key);
        return [0, "PROOF_EXPIRED"];
      }

      proof.used = true;
      const ttl = Math.max(1, Math.floor((proof.expiresAt - now) / 1000));
      await this.set(key, JSON.stringify(proof), "EX", ttl);
      return [1, proof.phone];
    }

    return [0, "UNSUPPORTED_SCRIPT"];
  }
}

let sharedClient: Redis | null = null;
let usingMockFallback = false;

function shouldUseExplicitMock(): boolean {
  return !env.isProduction && env.redisProvider === "mock";
}

function buildRedisOptions(options: RedisConnectionOptions = {}): RedisOptions {
  const isTls = env.redisUrl.startsWith("rediss://");
  return {
    maxRetriesPerRequest: options.maxRetriesPerRequest ?? 2,
    enableOfflineQueue: options.enableOfflineQueue ?? false,
    lazyConnect: options.lazyConnect ?? true,
    enableReadyCheck: options.enableReadyCheck ?? true,
    connectTimeout: 4000,
    retryStrategy: env.isProduction ? (times) => Math.min(times * 250, 5000) : () => null,
    ...(isTls ? { tls: {} } : {}),
  };
}

export function isUsingMockRedis(): boolean {
  return usingMockFallback;
}

export function createRedisConnection(options: RedisConnectionOptions = {}): Redis {
  if (shouldUseExplicitMock()) {
    usingMockFallback = true;
    return new InMemoryRedis() as unknown as Redis;
  }
  return new Redis(env.redisUrl, buildRedisOptions(options));
}

export function createWorkerRedisConnection(): Redis {
  return createRedisConnection({
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
  });
}

export function getRedisClient(): Redis {
  if (!sharedClient) {
    if (shouldUseExplicitMock()) {
      usingMockFallback = true;
      sharedClient = new InMemoryRedis() as unknown as Redis;
      console.warn("[redis] REDIS_PROVIDER=mock enabled in non-production environment.");
    } else {
      usingMockFallback = false;
      const client = new Redis(env.redisUrl, buildRedisOptions());
      client.on("error", (err) => {
        if (env.isProduction) {
          console.error("[redis] Connection error:", err.message);
        }
      });
      sharedClient = client;
    }
  }
  return sharedClient;
}

export async function connectRedis(): Promise<void> {
  if (shouldUseExplicitMock()) {
    const client = getRedisClient() as unknown as InMemoryRedis;
    await client.connect();
    return;
  }

  const client = getRedisClient();
  if (client.status === "ready") return;

  try {
    await client.connect();
    usingMockFallback = false;
    console.log("[redis] Connected to Redis Cloud / configured Redis instance");
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (env.isProduction) {
      throw new Error(`Redis connection failed in production: ${message}`);
    }
    // Non-production fallback ONLY — never silently activates in production
    console.warn(
      `[redis] Could not reach REDIS_URL in ${env.nodeEnv} mode (${message}). Falling back to in-memory store for development only.`
    );
    try {
      client.disconnect();
    } catch {
      // ignore disconnect error
    }
    const mock = new InMemoryRedis();
    await mock.connect();
    sharedClient = mock as unknown as Redis;
    usingMockFallback = true;
  }
}

export async function disconnectRedis(): Promise<void> {
  const client = sharedClient;
  sharedClient = null;
  usingMockFallback = false;
  if (!client) return;
  try {
    await client.quit();
  } catch {
    client.disconnect();
  }
}

export function isRedisReady(): boolean {
  return sharedClient?.status === "ready";
}

export function getRedisStatus(): string {
  if (!sharedClient) return "not-initialized";
  if (usingMockFallback) return "ready-dev-mock";
  return sharedClient.status;
}