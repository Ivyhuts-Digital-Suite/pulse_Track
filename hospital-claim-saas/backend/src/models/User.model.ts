import { model, Schema, Types, type InferSchemaType } from "mongoose";
import { UserRole } from "../types/workflow.types";

const userSchema = new Schema(
  {
    hospitalId: { type: Types.ObjectId, ref: "Hospital", required: true, index: true },
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: Object.values(UserRole), required: true },
    status: {
      type: String,
      enum: ["ACTIVE", "PENDING_APPROVAL", "REJECTED"],
      default: "ACTIVE",
      required: true,
    },
    department: { type: String, trim: true },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true },
);

userSchema.index({ hospitalId:  1, email: 1 }, { unique: true });

export type UserDocument = InferSchemaType<typeof userSchema>;
export const User = model("User", userSchema);
