import { model, Schema, Types, type InferSchemaType } from "mongoose";

const chatMessageSchema = new Schema(
  {
    hospitalId: { type: Types.ObjectId, ref: "Hospital", required: true, index: true },
    caseId: { type: Types.ObjectId, ref: "ClaimCase", required: true, index: true },
    senderId: { type: Types.ObjectId, ref: "User", required: true },
    body: { type: String, required: true, trim: true, maxlength: 5000 },
    readReceipts: [{ type: Types.ObjectId, ref: "User" }],
  },
  { timestamps: true },
);

export type ChatMessageDocument = InferSchemaType<typeof chatMessageSchema>;
export const ChatMessage = model("ChatMessage", chatMessageSchema);
