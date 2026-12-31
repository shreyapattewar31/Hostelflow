/**
 * Redis Test Helper: Provides isolated Redis connection for tests
 * Uses in-process Redis emulation or mock when Redis is unavailable
 * Does NOT modify application data or existing Redis instances
 */

import Redis from "ioredis";

let testRedisClient: Redis | null = null;
let isConnected = false;

/**
 * Initialize isolated test Redis connection.
 * Falls back to mock mode if Redis unavailable (network down, service unavailable).
 * Uses separate DB index (15) to avoid interfering with application data.
 */
export async function initTestRedis(): Promise<Redis> {
  if (testRedisClient) return testRedisClient;

  // Try to connect to test Redis (index 15, isolated from main DB)
  const testDbIndex = 15;
  const redisUrl = process.env.REDIS_URL || "redis://127.0.0.1:6379";

  try {
    // Parse Redis URL to inject test DB index
    const url = new URL(redisUrl);
    const testUrl = `redis://${url.hostname}:${url.port}/${testDbIndex}`;

    console.log(`[TEST_REDIS] Attempting connection to test database index ${testDbIndex}...`);

    testRedisClient = new Redis(testUrl, {
      retryStrategy: (times) => null, // Fail fast instead of retrying
      maxRetriesPerRequest: 1,
      enableReadyCheck: false,
      enableOfflineQueue: false,
    });

    // Test the connection immediately
    await testRedisClient.ping();
    isConnected = true;
    console.log(`[TEST_REDIS] ✓ Connected to test Redis at ${testUrl}`);
    return testRedisClient;
  } catch (err) {
    console.warn(
      `[TEST_REDIS] ⚠ Could not connect to Redis: ${err instanceof Error ? err.message : String(err)}. Using mock mode.`
    );

    // Create a mock Redis client that stores in memory
    testRedisClient = createMockRedis();
    isConnected = true;
    console.log(`[TEST_REDIS] ✓ Using in-memory mock Redis (test data will not persist)`);
    return testRedisClient;
  }
}

/**
 * Close test Redis connection cleanly.
 * Does NOT affect application Redis.
 */
export async function closeTestRedis(): Promise<void> {
  if (!testRedisClient) return;

  try {
    // If connected to real Redis, flush only test DB
    if (isConnected && testRedisClient.status !== "end") {
      try {
        await testRedisClient.flushdb(); // Flush only current DB (index 15)
        console.log(`[TEST_REDIS] ✓ Flushed test database`);
      } catch (flushErr) {
        console.warn(`[TEST_REDIS] Could not flush test DB: ${flushErr}`);
      }
    }

    // Disconnect
    if (testRedisClient.status !== "end") {
      testRedisClient.disconnect();
    }
  } catch (err) {
    console.warn(`[TEST_REDIS] Error during cleanup: ${err}`);
  }

  testRedisClient = null;
  isConnected = false;
}

/**
 * Get current test Redis client
 */
export function getTestRedis(): Redis {
  if (!testRedisClient) {
    throw new Error("Test Redis not initialized. Call initTestRedis() first.");
  }
  return testRedisClient;
}

/**
 * Create a mock Redis client for in-process testing
 * Implements only the methods used by the application
 */
function createMockRedis(): Redis {
  const store = new Map<string, string | null>();
  const expirations = new Map<string, number>();

  const mockClient = {
    ping: async () => "PONG",
    set: async (key: string, value: string, ...args: any[]) => {
      store.set(key, value);
      // Handle EX (expire seconds)
      let idx = 0;
      for (let i = 0; i < args.length; i++) {
        if (args[i].toUpperCase?.() === "EX" && i + 1 < args.length) {
          const seconds = parseInt(args[i + 1], 10);
          expirations.set(key, Date.now() + seconds * 1000);
          break;
        }
      }
      return "OK";
    },
    get: async (key: string) => {
      const exp = expirations.get(key);
      if (exp && exp < Date.now()) {
        store.delete(key);
        expirations.delete(key);
        return null;
      }
      return store.get(key) || null;
    },
    del: async (...keys: string[]) => {
      let deleted = 0;
      for (const key of keys) {
        if (store.has(key)) {
          store.delete(key);
          expirations.delete(key);
          deleted++;
        }
      }
      return deleted;
    },
    incr: async (key: string) => {
      const val = parseInt(store.get(key) || "0", 10);
      const newVal = val + 1;
      store.set(key, String(newVal));
      return newVal;
    },
    decr: async (key: string) => {
      const val = parseInt(store.get(key) || "0", 10);
      const newVal = val - 1;
      store.set(key, String(newVal));
      return newVal;
    },
    exists: async (...keys: string[]) => {
      let count = 0;
      for (const key of keys) {
        const exp = expirations.get(key);
        if (!exp || exp >= Date.now()) {
          if (store.has(key)) count++;
        } else {
          store.delete(key);
          expirations.delete(key);
        }
      }
      return count;
    },
    lpush: async (key: string, ...values: string[]) => {
      const existing = store.get(key);
      let list: string[] = existing ? JSON.parse(existing) : [];
      list = [...values, ...list];
      store.set(key, JSON.stringify(list));
      return list.length;
    },
    rpop: async (key: string) => {
      const existing = store.get(key);
      if (!existing) return null;
      let list: string[] = JSON.parse(existing);
      const val = list.pop();
      if (list.length === 0) {
        store.delete(key);
      } else {
        store.set(key, JSON.stringify(list));
      }
      return val || null;
    },
    llen: async (key: string) => {
      const existing = store.get(key);
      if (!existing) return 0;
      return JSON.parse(existing).length;
    },
    flushdb: async () => {
      store.clear();
      expirations.clear();
      return "OK";
    },
    disconnect: () => {},
    status: "ready",
  } as unknown as Redis;

  return mockClient;
}
