import "dotenv/config";
import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  PORT: z.coerce.number().int().positive().default(5000),
  DATABASE_URL: z.string().regex(/^postgres(ql)?:\/\//, "DATABASE_URL must be a Postgres connection string"),
  JWT_SECRET: z.string().min(16, "JWT_SECRET must be at least 16 characters"),
  JWT_EXPIRES_IN: z.string().default("8h"),
  CLIENT_ORIGIN: z.string().url().default("http://localhost:5173"),
  // Gmail is optional: the app works with manual uploads while these are blank.
  GMAIL_CLIENT_ID: z.string().trim().default(""),
  GMAIL_CLIENT_SECRET: z.string().trim().default(""),
  GMAIL_REDIRECT_URI: z.string().trim().default(""),
  GMAIL_REFRESH_TOKEN: z.string().trim().default(""),
  GMAIL_USER_EMAIL: z.string().trim().toLowerCase().default(""),
  GMAIL_PUBSUB_TOPIC: z.string().trim().default(""),
  GMAIL_WEBHOOK_TOKEN: z.string().trim().default(""),
  // Whether the demo accounts, whose password is public, may use the hospital's Gmail and Drive: "true" or "false".
  // Left blank, they may in local development but not in production or on Vercel.
  ALLOW_DEMO_GOOGLE: z.string().trim().toLowerCase().default(""),
  GMAIL_ALLOWED_USERS: z.string().trim().toLowerCase().default(""),
  // "false" limits reading to saved contacts, patients and existing threads.
  GMAIL_READ_NEW_SENDERS: z.string().trim().toLowerCase().default(""),
  // "false" stops patients being created from the documents a new sender attaches.
  GMAIL_AUTO_REGISTER: z.string().trim().toLowerCase().default(""),
  // How often a running server and open screens check the mailbox. 0 turns automatic checks off.
  GMAIL_AUTO_SYNC_SECONDS: z.preprocess((value) => value === "" ? undefined : value, z.coerce.number().int().min(0).max(3600).default(30)),
  // Google Drive is optional too: documents stay in the database while these are blank.
  GOOGLE_DRIVE_CLIENT_ID: z.string().trim().default(""),
  GOOGLE_DRIVE_CLIENT_SECRET: z.string().trim().default(""),
  GOOGLE_DRIVE_REDIRECT_URI: z.string().trim().default(""),
  GOOGLE_DRIVE_REFRESH_TOKEN: z.string().trim().default(""),
  GOOGLE_DRIVE_FOLDER_NAME: z.string().trim().default(""),
  // Gemini is optional: received emails are sorted by the built-in rules alone while the key is blank.
  GEMINI_API_KEY: z.string().trim().default(""),
  GEMINI_MODEL: z.string().trim().default(""),
}).superRefine((values, context) => {
  if (values.NODE_ENV === "production" && values.JWT_SECRET.length < 32) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["JWT_SECRET"],
      message: "JWT_SECRET must be at least 32 characters in production",
    });
  }
});

const env = envSchema.parse({
  ...process.env,
  CLIENT_ORIGIN: process.env.CLIENT_ORIGIN ?? process.env.CLIENT_URL,
});

/** Demo accounts reach Gmail and Drive only where ALLOW_DEMO_GOOGLE allows it, and by default only locally. */
const demoGoogleAllowed = env.ALLOW_DEMO_GOOGLE === "true"
  || (env.ALLOW_DEMO_GOOGLE !== "false" && env.NODE_ENV !== "production" && !process.env.VERCEL);

export { env, demoGoogleAllowed };
