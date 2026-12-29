export interface WhatsAppDeliveryResult {
  success: boolean;
  provider: string;
  messageId?: string;
  error?: string;
}

class WhatsAppService {
  private mockMode: boolean;
  private name: string;

  constructor() {
    this.mockMode = process.env.NODE_ENV !== "production" && process.env.MOCK_WHATSAPP === "true";
    this.name = this.mockMode ? "Mock WhatsApp" : "Meta WhatsApp Cloud API";
  }

  async sendStaffInvitation(params: {
    phone: string; // E.164 format: +919100000001
    name: string;
    organisationName: string;
    role: string;
    invitationLink: string;
  }): Promise<WhatsAppDeliveryResult> {
    if (this.mockMode) {
      console.log("[whatsapp:mock] Staff invitation queued", {
        to: params.phone,
        name: params.name,
        organisation: params.organisationName,
        role: params.role,
      });
      return {
        success: true,
        provider: "Mock WhatsApp",
        messageId: `mock-wa-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
      };
    }

    const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
    const apiToken = process.env.WHATSAPP_API_TOKEN;
    const templateName = process.env.WHATSAPP_TEMPLATE_NAME || "staff_invitation";

    if (!phoneNumberId || !apiToken) {
      return {
        success: false,
        provider: "Meta WhatsApp Cloud API",
        error: "WhatsApp credentials not configured. Configure WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_API_TOKEN.",
      };
    }

    try {
      // Format phone number to E.164 if not already
      const normalizedPhone = this.normalizePhone(params.phone);

      const payload = {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: normalizedPhone,
        type: "template",
        template: {
          name: templateName,
          language: {
            code: "en",
          },
          components: [
            {
              type: "body",
              parameters: [
                { type: "text", text: params.name },
                { type: "text", text: params.organisationName },
                { type: "text", text: params.role },
                { type: "text", text: params.invitationLink },
              ],
            },
          ],
        },
      };

      const response = await fetch(
        `https://graph.facebook.com/v18.0/${phoneNumberId}/messages`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${apiToken}`,
          },
          body: JSON.stringify(payload),
        }
      );

      if (!response.ok) {
        const errorData = await response.json();
        return {
          success: false,
          provider: "Meta WhatsApp Cloud API",
          error: `WhatsApp API error: ${errorData.error?.message || response.statusText}`,
        };
      }

      const data = (await response.json()) as { messages?: Array<{ id: string }> };
      const messageId = data.messages?.[0]?.id;

      return {
        success: true,
        provider: "Meta WhatsApp Cloud API",
        messageId,
      };
    } catch (err) {
      return {
        success: false,
        provider: "Meta WhatsApp Cloud API",
        error: err instanceof Error ? err.message : "WhatsApp delivery failed",
      };
    }
  }

  async sendTextMessage(params: {
    phone: string;
    text: string;
  }): Promise<WhatsAppDeliveryResult> {
    if (this.mockMode) {
      console.log("[whatsapp:mock] Reminder queued", {
        to: params.phone,
        text: params.text,
      });
      return {
        success: true,
        provider: "Mock WhatsApp",
        messageId: `mock-wa-reminder-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
      };
    }

    const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
    const apiToken = process.env.WHATSAPP_API_TOKEN;
    if (!phoneNumberId || !apiToken) {
      return {
        success: false,
        provider: "Meta WhatsApp Cloud API",
        error: "WhatsApp credentials not configured. Configure WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_API_TOKEN.",
      };
    }

    try {
      const normalizedPhone = this.normalizePhone(params.phone);
      const response = await fetch(
        `https://graph.facebook.com/v18.0/${phoneNumberId}/messages`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${apiToken}`,
          },
          body: JSON.stringify({
            messaging_product: "whatsapp",
            recipient_type: "individual",
            to: normalizedPhone,
            type: "text",
            text: { body: params.text },
          }),
        }
      );

      if (!response.ok) {
        const errorData = (await response.json().catch(() => ({}))) as { error?: { message?: string } };
        return {
          success: false,
          provider: "Meta WhatsApp Cloud API",
          error: `WhatsApp API error: ${errorData.error?.message || response.statusText}`,
        };
      }

      const data = (await response.json()) as { messages?: Array<{ id: string }> };
      return {
        success: true,
        provider: "Meta WhatsApp Cloud API",
        messageId: data.messages?.[0]?.id,
      };
    } catch (err) {
      return {
        success: false,
        provider: "Meta WhatsApp Cloud API",
        error: err instanceof Error ? err.message : "WhatsApp delivery failed",
      };
    }
  }

  private normalizePhone(phone: string): string {
    // Remove all non-digit characters except leading +
    let normalized = phone.replace(/\D/g, "");

    // If not starting with +, add +91 (India)
    if (!phone.startsWith("+")) {
      if (!normalized.startsWith("91")) {
        normalized = "91" + normalized;
      }
    }

    // Ensure E.164 format
    if (!normalized.startsWith("+")) {
      normalized = "+" + normalized;
    }

    return normalized;
  }

  isMockMode(): boolean {
    return this.mockMode;
  }
}

export function createWhatsAppService(): WhatsAppService {
  return new WhatsAppService();
}
