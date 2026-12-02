import { model, Schema, type InferSchemaType } from "mongoose";

const hospitalSchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    code: { type: String, required: true, trim: true, uppercase: true },
    email: { type: String, required: true, lowercase: true, trim: true },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true },
);

hospitalSchema.index({ code: 1 }, { unique: true });

export type HospitalDocument = InferSchemaType<typeof hospitalSchema>;
export const Hospital = model("Hospital", hospitalSchema);
