import nodemailer from "nodemailer";
import { Types } from "mongoose";

const testCapturedInvitationLinks: string[] = [];

export function captureEmailInvitationLink(link: string): void {
  if (process.env.NODE_ENV === "test") {
    testCapturedInvitationLinks.push(link);
  }
}

export function getCapturedEmailInvitationLinks(): string[] {
  return [...testCapturedInvitationLinks];
}

export function resetCapturedEmailInvitationLinks(): void {
  testCapturedInvitationLinks.length = 0;
}

export interface EmailDeliveryResult {
  success: boolean;
  provider: string;
  messageId?: string;
  error?: string;
}

class EmailService {
  private transporter: nodemailer.Transporter | null = null;
  private mockMode: boolean;
  private name: string;

  constructor() {
    const provider = (process.env.EMAIL_PROVIDER || "").toLowerCase();
    this.mockMode =
      process.env.NODE_ENV !== "production" &&
      (provider === "mock" || process.env.MOCK_EMAIL === "true");
    this.name = this.mockMode ? "Mock Email" : "Nodemailer";

    if (!this.mockMode) {
      this.initializeTransporter();
    }
  }

  private initializeTransporter() {
    const smtpHost = process.env.SMTP_HOST;
    const smtpPort = parseInt(process.env.SMTP_PORT || "587", 10);
    const smtpUser = process.env.SMTP_USER;
    const smtpPass = process.env.SMTP_PASS;
    const smtpFromEmail = process.env.SMTP_FROM_EMAIL || process.env.SMTP_FROM || smtpUser;

    if (!smtpHost || !smtpUser || !smtpPass) {
      console.warn(
        "[emailService] Missing SMTP credentials. Configure SMTP_HOST, SMTP_USER, SMTP_PASS in .env"
      );
      return;
    }

    this.transporter = nodemailer.createTransport({
      host: smtpHost,
      port: smtpPort,
      secure: smtpPort === 465,
      auth: {
        user: smtpUser,
        pass: smtpPass,
      },
    });

    this.name = `Nodemailer (${smtpHost})`;
  }

  async sendStaffInvitation(params: {
    email: string;
    name: string;
    organisationName: string;
    role: string;
    hostels: Array<{ _id: string; name: string; code: string }>;
    invitationLink: string;
    expiresInHours: number;
  }): Promise<EmailDeliveryResult> {
    if (this.mockMode) {
      if (process.env.NODE_ENV === "test") {
        captureEmailInvitationLink(params.invitationLink);
      }
      console.log("[email:mock] Staff invitation queued", {
        to: params.email,
        name: params.name,
        organisation: params.organisationName,
        role: params.role,
      });
      return {
        success: true,
        provider: "Mock Email",
        messageId: `mock-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
      };
    }

    if (!this.transporter) {
      return {
        success: false,
        provider: "Nodemailer",
        error: "SMTP not configured. Configure environment variables.",
      };
    }

    try {
      const hostelList = params.hostels.map((h) => `${h.name} (${h.code})`).join(", ");
      const html = this.generateInvitationHtml({
        name: params.name,
        organisationName: params.organisationName,
        role: params.role,
        hostels: hostelList,
        invitationLink: params.invitationLink,
        expiresInHours: params.expiresInHours,
      });

      const info = await this.transporter.sendMail({
        from: process.env.SMTP_FROM_EMAIL || process.env.SMTP_FROM || process.env.SMTP_USER,
        to: params.email,
        subject: `${params.organisationName}: Staff Invitation - ${params.role}`,
        html,
      });

      return {
        success: true,
        provider: "Nodemailer",
        messageId: info.messageId,
      };
    } catch (err) {
      return {
        success: false,
        provider: "Nodemailer",
        error: err instanceof Error ? err.message : "Email delivery failed",
      };
    }
  }

  private generateInvitationHtml(params: {
    name: string;
    organisationName: string;
    role: string;
    hostels: string;
    invitationLink: string;
    expiresInHours: number;
  }): string {
    return `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="UTF-8">
        <style>
          body { font-family: Arial, sans-serif; color: #333; line-height: 1.6; }
          .container { max-width: 600px; margin: 0 auto; padding: 20px; }
          .header { background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); color: white; padding: 20px; border-radius: 8px 8px 0 0; }
          .header h1 { margin: 0; font-size: 24px; }
          .content { background: #f9f9f9; padding: 20px; border: 1px solid #ddd; }
          .details { background: white; padding: 15px; border-radius: 4px; margin: 15px 0; }
          .detail-row { margin: 8px 0; }
          .label { font-weight: bold; color: #667eea; }
          .button { display: inline-block; background: #667eea; color: white; padding: 12px 24px; border-radius: 4px; text-decoration: none; font-weight: bold; margin: 20px 0; }
          .button:hover { background: #764ba2; }
          .footer { background: #f0f0f0; padding: 15px; text-align: center; font-size: 12px; color: #666; border: 1px solid #ddd; border-radius: 0 0 8px 8px; }
          .warning { background: #fff3cd; padding: 10px; border-radius: 4px; color: #856404; font-size: 12px; margin: 15px 0; }
        </style>
      </head>
      <body>
        <div class="container">
          <div class="header">
            <h1>Welcome to ${this.escapeHtml(params.organisationName)}!</h1>
          </div>
          <div class="content">
            <p>Hi ${this.escapeHtml(params.name)},</p>
            <p>You've been invited to join as a <strong>${this.escapeHtml(params.role)}</strong>.</p>

            <div class="details">
              <div class="detail-row"><span class="label">Organisation:</span> ${this.escapeHtml(params.organisationName)}</div>
              <div class="detail-row"><span class="label">Role:</span> ${this.escapeHtml(params.role)}</div>
              <div class="detail-row"><span class="label">Assigned Hostels:</span> ${this.escapeHtml(params.hostels)}</div>
            </div>

            <p><strong>Click the button below to activate your account:</strong></p>
            <a href="${params.invitationLink}" class="button">Activate Your Account</a>

            <p>Or copy and paste this link in your browser:</p>
            <p style="word-break: break-all; font-size: 12px; background: #f0f0f0; padding: 10px; border-radius: 4px;">
              ${params.invitationLink}
            </p>

            <div class="warning">
              <strong>⏰ This invitation expires in ${params.expiresInHours} hours.</strong>
              If you don't activate your account within this timeframe, please request a new invitation.
            </div>

            <p>If you didn't expect this invitation or have questions, please contact your organisation administrator.</p>
          </div>
          <div class="footer">
            <p>HostelFlow © 2026. All rights reserved.</p>
            <p>This is an automated email. Please do not reply directly.</p>
          </div>
        </div>
      </body>
      </html>
    `;
  }

  async sendReminder(params: {
    email: string;
    name: string;
    subject: string;
    text: string;
  }): Promise<EmailDeliveryResult> {
    if (this.mockMode) {
      console.log("[email:mock] Reminder queued", {
        to: params.email,
        name: params.name,
        subject: params.subject,
      });
      return {
        success: true,
        provider: "Mock Email",
        messageId: `mock-reminder-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
      };
    }

    if (!this.transporter) {
      return {
        success: false,
        provider: "Nodemailer",
        error: "SMTP not configured. Configure environment variables.",
      };
    }

    try {
      const info = await this.transporter.sendMail({
        from: process.env.SMTP_FROM_EMAIL || process.env.SMTP_FROM || process.env.SMTP_USER,
        to: params.email,
        subject: params.subject,
        text: params.text,
      });
      return {
        success: true,
        provider: "Nodemailer",
        messageId: info.messageId,
      };
    } catch (err) {
      return {
        success: false,
        provider: "Nodemailer",
        error: err instanceof Error ? err.message : "Email delivery failed",
      };
    }
  }

  private escapeHtml(text: string): string {
    const map: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#039;",
    };
    return text.replace(/[&<>"']/g, (char) => map[char]);
  }
}

export function createEmailService(): EmailService {
  return new EmailService();
}
