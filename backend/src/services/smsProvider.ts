import { env } from "../config/env";

export interface SmsProvider {
  readonly name: string;
  sendOtp(phone: string, otp: string, purpose: string): Promise<{ messageId?: string }>;
}

export interface OtpDeliveryResult {
  delivered: boolean;
  provider: string;
  messageId?: string;
  error?: string;
}

/* ------------------------------------------------------------------ */
/* Mock SMS Provider — development / test only                        */
/* ------------------------------------------------------------------ */

let mockDeliveryListener: ((phone: string, otp: string, purpose: string) => void) | null = null;
let mockMessages: Array<{ phone: string; otp: string; purpose: string; at: Date }> = [];

export function setMockSmsDeliveryListener(
  listener: ((phone: string, otp: string, purpose: string) => void) | null
): void {
  if (env.isTest || !env.isProduction) {
    mockDeliveryListener = listener;
  }
}

export function getMockSmsMessages(): Array<{ phone: string; otp: string; purpose: string; at: Date }> {
  if (env.isProduction) {
    throw new Error("Mock SMS inspection is disabled in production");
  }
  return [...mockMessages];
}

export function resetMockSmsMessages(): void {
  if (env.isProduction) {
    throw new Error("Mock SMS reset is disabled in production");
  }
  mockMessages = [];
}

export class MockSmsProvider implements SmsProvider {
  readonly name = "mock";

  async sendOtp(phone: string, otp: string, purpose: string): Promise<{ messageId?: string }> {
    const messageId = `mock_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    const record = { phone, otp, purpose, at: new Date() };

    mockMessages.push(record);
    if (mockDeliveryListener && env.isTest) {
      mockDeliveryListener(phone, otp, purpose);
    }

    // Log OTP for local development (not test mode)
    if (env.nodeEnv === "development" && env.smsProvider === "mock" && env.mockOtpCode) {
      console.log(`[sms:mock] Development mode: OTP is ${otp} for ${phone} (purpose=${purpose}) messageId=${messageId}`);
    } else {
      console.log(`[sms:mock] simulated delivery to ${phone} purpose=${purpose} messageId=${messageId}`);
    }
    return { messageId };
  }
}

/* ------------------------------------------------------------------ */
/* MSG91 SMS Provider — production adapter                            */
/* ------------------------------------------------------------------ */

export class Msg91SmsProvider implements SmsProvider {
  readonly name = "msg91";

  private readonly baseUrl = "https://api.msg91.com/api/v2/sendsms";

  async sendOtp(phone: string, otp: string, purpose: string): Promise<{ messageId?: string }> {
    const normalizedPhone = phone.startsWith("+91") ? phone.slice(1) : phone;
    const toNumber = normalizedPhone.startsWith("91") ? normalizedPhone : `91${normalizedPhone}`;

    const message =
      purpose === "signup"
        ? `Your HostelFlow owner registration OTP is ${otp}. Valid for ${env.otpExpirySeconds / 60} minutes. Do not share this code.`
        : purpose === "invitation"
        ? `You have been invited to join HostelFlow. Use your invitation link/token to activate your account.`
        : `Your HostelFlow login OTP is ${otp}. Valid for ${env.otpExpirySeconds / 60} minutes. Do not share this code.`;

    const body = {
      sender: env.msg91SenderId,
      route: "4",
      country: "91",
      sms: [
        {
          message,
          to: [toNumber],
        },
      ],
    };

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 10000);

    try {
      const response = await fetch(this.baseUrl, {
        method: "POST",
        headers: {
          authkey: env.msg91AuthKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      const responseText = await response.text();
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(responseText);
      } catch {
        // not JSON
      }

      if (!response.ok) {
        const type = (parsed.type as string) || "error";
        const message = (parsed.message as string) || responseText;
        console.error(
          `[sms:msg91] delivery failed status=${response.status} type=${type} message=${message.slice(0, 200)}`
        );
        throw new Error(`MSG91 delivery failed: ${type} ${message}`);
      }

      const type = (parsed.type as string) || "success";
      const message = (parsed.message as string) || "";
      console.log(
        `[sms:msg91] delivery accepted status=${response.status} type=${type} message=${message.slice(0, 200)}`
      );

      return { messageId: (parsed.messageId as string) || undefined };
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        console.error("[sms:msg91] delivery timed out");
        throw new Error("MSG91 delivery timed out");
      }
      throw error;
    } finally {
      clearTimeout(timeoutId);
    }
  }
}

/* ------------------------------------------------------------------ */
/* Provider factory                                                   */
/* ------------------------------------------------------------------ */

export function createSmsProvider(): SmsProvider {
  if (env.smsProvider === "msg91") {
    return new Msg91SmsProvider();
  }
  return new MockSmsProvider();
}

/* ------------------------------------------------------------------ */
/* Test-only SMS delivery capture                                     */
/* ------------------------------------------------------------------ */

export function captureSmsDeliveryForTests(
  listener: ((phone: string, otp: string, purpose: string) => void) | null
): void {
  if (!env.isTest) {
    throw new Error("SMS delivery capture is only allowed when NODE_ENV=test");
  }
  setMockSmsDeliveryListener(listener);
}