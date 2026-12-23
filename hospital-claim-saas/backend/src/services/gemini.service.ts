/**
 * Sorts received emails by what they are about, with Gemini. A hint only: the rules decide first and an operator
 * confirms anything that matters. Any failure, slow answer or missing key simply gives no hint.
 */
import { z } from "zod";
import { env } from "../config/env";
import type { AiCategory, AiClassification, SenderType } from "../repositories/email.repository";
import type { InsurerDecision } from "../modules/journeys/journey.types";

const defaultModel = "gemini-3.5-flash-lite";
// Gemini's response time varies a lot, so each call has a limit and all calls in one sync share a budget.
const timeoutMs = 12_000;
const budgetMs = 20_000;
/** After a rate limit, an outage or a timeout, no calls are made for this long. */
const pauseMs = 60_000;
const textLimit = 4_000;
const parallelCalls = 4;

let pausedUntil = 0;

export const isGeminiConfigured = (): boolean => env.GEMINI_API_KEY !== "";
export const geminiModel = (): string => env.GEMINI_MODEL || defaultModel;

export interface MailToClassify {
  subject: string;
  /** The newest part of the body, without quoted replies. */
  body: string;
  senderType: SenderType;
  attachmentNames: string[];
}

const categories = ["approval", "query", "denial", "settlement", "claim_request", "unrelated"] as const satisfies readonly AiCategory[];
const confidences = ["high", "medium", "low"] as const;

const answerSchema = z.object({
  category: z.enum(categories),
  confidence: z.enum(confidences),
  extracted: z.object({
    claimNumber: z.string().nullish(),
    approvedAmount: z.number().nullish(),
    referenceNumber: z.string().nullish(),
    utrNumber: z.string().nullish(),
  }).nullish(),
});

// The shape Gemini is asked to answer in.
const nullableText = { type: "STRING", nullable: true };
const responseSchema = {
  type: "OBJECT",
  properties: {
    category: { type: "STRING", enum: categories },
    confidence: { type: "STRING", enum: confidences },
    extracted: {
      type: "OBJECT",
      nullable: true,
      properties: { claimNumber: nullableText, approvedAmount: { type: "NUMBER", nullable: true }, referenceNumber: nullableText, utrNumber: nullableText },
    },
  },
  required: ["category", "confidence"],
};

const instructions = `You sort emails received by an Indian hospital's cashless insurance desk. Choose one category:
- approval: an insurer or TPA approves or authorises a claim or pre-authorisation, fully or partly.
- query: an insurer or TPA asks for more documents or information.
- denial: an insurer or TPA rejects, denies or repudiates a claim.
- settlement: a payment, settlement or UTR / transaction advice for a claim.
- claim_request: a patient or hospital department sends documents or asks to start or update a claim.
- unrelated: anything else, including newsletters and marketing.
Use confidence "high" only when the email states it plainly. Extract claimNumber, approvedAmount (a number in rupees,
without commas), referenceNumber and utrNumber only when they are written in the email; otherwise null. Never guess.`;

/** 12-digit ID numbers are not sent. */
const masked = (text: string): string => text.replace(/(?<!\d)\d{4}[ -]?\d{4}[ -]?\d{4}(?!\d)/g, "[ID]");

const cleanText = (value: string | null | undefined): string | undefined => {
  const text = value?.trim().slice(0, 60);
  return text ? text : undefined;
};

function promptFor(mail: MailToClassify): string {
  return masked([
    `Sender type: ${mail.senderType.toLowerCase()}`,
    `Subject: ${mail.subject.slice(0, 300)}`,
    `Attachments: ${mail.attachmentNames.slice(0, 10).join(", ") || "none"}`,
    "Body:",
    mail.body.slice(0, textLimit),
  ].join("\n"));
}

class Unavailable extends Error {}

/** One email's category, or null when Gemini is off, paused, slow or gives no usable answer. */
export async function classifyEmail(mail: MailToClassify, limitMs = timeoutMs): Promise<AiClassification | null> {
  if (!isGeminiConfigured() || Date.now() < pausedUntil || limitMs <= 0) return null;
  const model = geminiModel();
  try {
    const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: instructions }] },
        contents: [{ role: "user", parts: [{ text: promptFor(mail) }] }],
        generationConfig: { temperature: 0, maxOutputTokens: 256, responseMimeType: "application/json", responseSchema },
      }),
      signal: AbortSignal.timeout(Math.min(limitMs, timeoutMs)),
    });
    if (response.status === 429 || response.status >= 500) throw new Unavailable(`status ${response.status}`);
    if (!response.ok) {
      console.warn(`Gemini classification failed: status ${response.status}`);
      return null;
    }
    const payload = await response.json() as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
    const text = payload.candidates?.[0]?.content?.parts?.map((part) => part.text ?? "").join("") ?? "";
    const parsed = answerSchema.safeParse(JSON.parse(text));
    if (!parsed.success) {
      console.warn("Gemini classification failed: unexpected answer");
      return null;
    }
    const { category, confidence, extracted } = parsed.data;
    const amount = extracted?.approvedAmount;
    const found = {
      claimNumber: cleanText(extracted?.claimNumber),
      approvedAmount: typeof amount === "number" && Number.isFinite(amount) && amount > 0 ? amount : undefined,
      referenceNumber: cleanText(extracted?.referenceNumber),
      utrNumber: cleanText(extracted?.utrNumber),
    };
    const kept = Object.fromEntries(Object.entries(found).filter(([, value]) => value !== undefined));
    return { category, confidence, ...(Object.keys(kept).length > 0 ? { extracted: kept } : {}), model, at: new Date().toISOString() };
  } catch (error) {
    const slow = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    if (error instanceof Unavailable || slow) pausedUntil = Date.now() + pauseMs;
    // Only the kind of failure is logged, never the request.
    const reason = error instanceof Unavailable ? error.message : slow ? "timed out" : error instanceof SyntaxError ? "unreadable answer" : "request failed";
    console.warn(`Gemini classification skipped: ${reason}`);
    return null;
  }
}

/** Classifies several emails, a few at a time, within one budget. Emails without an answer are left out. */
export async function classifyEmails<Key>(items: Array<{ key: Key; mail: MailToClassify }>): Promise<Map<Key, AiClassification>> {
  const results = new Map<Key, AiClassification>();
  if (!isGeminiConfigured() || items.length === 0) return results;
  let next = 0;
  const deadline = Date.now() + budgetMs;
  const worker = async (): Promise<void> => {
    while (next < items.length && Date.now() < deadline) {
      const item = items[next++];
      const result = await classifyEmail(item.mail, deadline - Date.now());
      if (result) results.set(item.key, result);
    }
  };
  await Promise.all(Array.from({ length: Math.min(parallelCalls, items.length) }, worker));
  return results;
}

/** The insurer decision Gemini is sure of, for when the rules found none. */
export function decisionFrom(classification: AiClassification | undefined): InsurerDecision | undefined {
  if (classification?.confidence !== "high") return undefined;
  return ({ approval: "APPROVED", query: "QUERY", denial: "REJECTED" } as const satisfies Partial<Record<AiCategory, InsurerDecision>>)[
    classification.category as "approval" | "query" | "denial"
  ];
}

/** The approved amount Gemini read, when it is sure the email is an approval. */
export function approvedAmountFromAi(classification: AiClassification | undefined): number | undefined {
  return classification?.category === "approval" && classification.confidence === "high" ? classification.extracted?.approvedAmount : undefined;
}

/** For tests: allow calls again straight away. */
export function resetGeminiPause(): void {
  pausedUntil = 0;
}
