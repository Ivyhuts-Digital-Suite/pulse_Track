import type { Response } from "express";

export const escapeHtml = (value: string): string =>
  value.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);

/** The small page Google's consent screen returns to. It is never cached or framed. */
export function consentPage(res: Response, status: number, title: string, body: string): void {
  res.status(status)
    .set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'" })
    .type("html")
    .send(`<!doctype html><meta charset="utf-8"><title>${title}</title><body style="font-family:sans-serif;max-width:42rem;margin:3rem auto;padding:0 1rem"><h1>${title}</h1>${body}</body>`);
}
