// Twilio helpers without the Twilio SDK: webhook signature check, TwiML, and
// sending a text through the REST API (used when a reply is too slow for the webhook).
import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Twilio signs each webhook: base64(HMAC-SHA1(authToken, fullUrl + sorted POST params as key+value)).
 * https://www.twilio.com/docs/usage/webhooks/webhooks-security
 */
export function twilioSignature(authToken: string, url: string, params: Record<string, string>): string {
  const data = url + Object.keys(params).sort().map((k) => k + params[k]).join("");
  return createHmac("sha1", authToken).update(Buffer.from(data, "utf8")).digest("base64");
}

export function validTwilioSignature(authToken: string, url: string, params: Record<string, string>, header: string | undefined): boolean {
  if (!header) return false;
  const expected = Buffer.from(twilioSignature(authToken, url, params));
  const got = Buffer.from(header);
  return expected.length === got.length && timingSafeEqual(expected, got);
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function twiml(message: string | null): string {
  return `<?xml version="1.0" encoding="UTF-8"?><Response>${message ? `<Message>${esc(message)}</Message>` : ""}</Response>`;
}

/** Long replies cost more segments; keep texts under about 10 segments. */
export function clipForSms(text: string, max = 1500): string {
  return text.length <= max ? text : text.slice(0, max - 40).replace(/\n[^\n]*$/, "") + "\n(more in the app)";
}

export async function sendSms(
  creds: { accountSid: string; authToken: string; from: string },
  to: string,
  body: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const res = await fetchImpl(`https://api.twilio.com/2010-04-01/Accounts/${creds.accountSid}/Messages.json`, {
    method: "POST",
    headers: {
      authorization: "Basic " + Buffer.from(`${creds.accountSid}:${creds.authToken}`).toString("base64"),
      "content-type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ To: to, From: creds.from, Body: body }).toString(),
  });
  if (!res.ok) throw new Error(`Twilio send failed: ${res.status} ${(await res.text()).slice(0, 200)}`);
}
