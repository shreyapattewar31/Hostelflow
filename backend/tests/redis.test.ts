import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseEnv } from "../src/config/env";
import { disconnectRedis, getRedisClient, getRedisStatus, isRedisReady } from "../src/config/redis";

const baseEnv: NodeJS.ProcessEnv = {
  NODE_ENV: "test",
  MONGODB_URI: "mongodb://127.0.0.1:27017/hostel_saas_test",
  JWT_SECRET: "test-jwt-secret",
  REDIS_URL: "redis://127.0.0.1:6379/15",
  OTP_HMAC_SECRET: "test-only-otp-hmac-secret-32chars-min",
  OTP_EXPIRY_SECONDS: "300",
  OTP_MAX_ATTEMPTS: "5",
  OTP_RESEND_COOLDOWN_SECONDS: "60",
};

describe("Redis configuration and connection module", () => {
  after(async () => {
    await disconnectRedis();
  });

  it("accepts redis and rediss URLs", () => {
    assert.equal(parseEnv({ ...baseEnv, REDIS_URL: "redis://127.0.0.1:6379/15" }).redisUrl, "redis://127.0.0.1:6379/15");
    assert.equal(
      parseEnv({ ...baseEnv, REDIS_URL: "rediss://default:password@redis.example.com:6380/0" }).redisUrl,
      "rediss://default:password@redis.example.com:6380/0"
    );
  });

  it("rejects redis-cli command prefixes and non-Redis URLs", () => {
    assert.throws(
      () => parseEnv({ ...baseEnv, REDIS_URL: "redis-cli -u redis://127.0.0.1:6379/15" }),
      /Invalid environment configuration: REDIS_URL/
    );
    assert.throws(
      () => parseEnv({ ...baseEnv, REDIS_URL: "https://127.0.0.1:6379/15" }),
      /Invalid environment configuration: REDIS_URL/
    );
  });

  it("rejects TLS certificate verification disabled in the URL", () => {
    assert.throws(
      () =>
        parseEnv({
          ...baseEnv,
          REDIS_URL: "rediss://default:password@redis.example.com:6380/0?rejectUnauthorized=false",
        }),
      /Invalid environment configuration: REDIS_URL/
    );
  });

  it("rejects weak OTP secrets and invalid OTP numeric values", () => {
    assert.throws(
      () => parseEnv({ ...baseEnv, OTP_HMAC_SECRET: "short" }),
      /Invalid environment configuration: OTP_HMAC_SECRET/
    );
    assert.throws(
      () => parseEnv({ ...baseEnv, OTP_EXPIRY_SECONDS: "not-a-number" }),
      /Invalid environment configuration: OTP_EXPIRY_SECONDS/
    );
    assert.throws(
      () => parseEnv({ ...baseEnv, OTP_MAX_ATTEMPTS: "0" }),
      /Invalid environment configuration: OTP_MAX_ATTEMPTS/
    );
  });

  it("does not include rejected connection values in errors", () => {
    const secret = "super-secret-password";
    assert.throws(
      () => parseEnv({ ...baseEnv, REDIS_URL: `redis-cli -u redis://default:${secret}@127.0.0.1:6379/15` }),
      (error: unknown) => {
        assert(error instanceof Error);
        assert.ok(!error.message.includes(secret));
        assert.ok(!error.message.includes("redis-cli"));
        return true;
      }
    );
  });

  it("uses one lazy Redis client and disconnects cleanly", async () => {
    const client = getRedisClient();
    assert.equal(getRedisClient(), client);
    assert.equal(isRedisReady(), false);
    assert.equal(getRedisStatus(), "wait");
    await disconnectRedis();
    assert.equal(isRedisReady(), false);
    assert.equal(getRedisStatus(), "not-initialized");
  });
});