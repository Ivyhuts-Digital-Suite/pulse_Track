import { model, Schema, Types, type InferSchemaType } from "mongoose";

const auditLogSchema = new Schema(
  {
    hospitalId: { type: Types.ObjectId, ref: "Hospital", required: true, index: true },
    caseId: { type: Types.ObjectId, ref: "ClaimCase", required: true, index: true },
    actorId: { type: Types.ObjectId, ref: "User", required: true },
    action: { type: String, required: true, trim: true },
    details: { type: Schema.Types.Mixed },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

auditLogSchema.index({ hospitalId: 1, caseId: 1, createdAt: -1 });

export type AuditLogDocument = InferSchemaType<typeof auditLogSchema>;
export const AuditLog = model("AuditLog", auditLogSchema);
