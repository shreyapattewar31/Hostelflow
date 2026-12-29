import { Types } from "mongoose";
import { AuditLog } from "../models";

export async function logAudit(input: {
  orgId?: Types.ObjectId | string;
  userId?: Types.ObjectId | string;
  userName?: string;
  action: string;
  entity: string;
  entityId?: string;
  before?: Record<string, unknown>;
  after?: Record<string, unknown>;
}): Promise<void> {
  try {
    await AuditLog.create({
      orgId: input.orgId ? new Types.ObjectId(String(input.orgId)) : undefined,
      userId: input.userId ? new Types.ObjectId(String(input.userId)) : undefined,
      userName: input.userName || "System",
      action: input.action,
      entity: input.entity,
      entityId: input.entityId,
      before: input.before,
      after: input.after,
      at: new Date(),
    });
  } catch (err) {
    console.error("[audit] Failed to write audit log:", err);
  }
}
