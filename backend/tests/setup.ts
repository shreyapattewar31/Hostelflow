import dotenv from "dotenv";
dotenv.config();

// Process REDIS_URL from .env: strip "redis-cli -u " prefix, use test DB index 15 (isolated from main data)
let redisUrl = process.env.REDIS_URL || "";
if (redisUrl) {
  redisUrl = redisUrl.replace(/^redis-cli\s+-u\s+/i, "");
}

process.env.NODE_ENV = "test";
process.env.ENABLE_DEMO_AUTH = "false";
process.env.MOCK_EMAIL = "true";
process.env.MOCK_WHATSAPP = "true";
process.env.MONGODB_URI = "mongodb://127.0.0.1:27017/hostel_saas_phase1a_test";
process.env.JWT_SECRET = "isolated-phase1a-test-jwt-secret";
process.env.RAZORPAY_KEY_ID = "test_key_id";
process.env.RAZORPAY_KEY_SECRET = "test_key_secret";
process.env.RAZORPAY_WEBHOOK_SECRET = "isolated-phase1a-webhook-secret";
// Use test DB index 15 for Redis (isolated from main application DB 0-14)
process.env.REDIS_URL = redisUrl.replace(/\/(\d+)(\?|$)/, "/15$2") || "redis://127.0.0.1:6379/15";
process.env.OTP_HMAC_SECRET = "test-only-otp-hmac-secret-32chars-min";
process.env.OTP_EXPIRY_SECONDS = "300";
process.env.OTP_MAX_ATTEMPTS = "5";
process.env.OTP_RESEND_COOLDOWN_SECONDS = "60";
