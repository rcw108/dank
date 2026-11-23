import "server-only";
import { z } from "zod";
import { WORDPRESS_URL, WP_SYNC_SECRET } from "./config";
import { sign } from "./signature";

export type FormKind = "withdraw" | "profile" | "security";

// What the dank-sync plugin answers (see Forms\submit() in the plugin).
const answerSchema = z.object({
  ok: z.boolean(),
  message: z.string().default(""),
  errors: z.record(z.string(), z.string()).default({}),
  entry_id: z.number().nullable().default(null),
});

export type FormResult =
  | { ok: true; message: string }
  | {
      ok: false;
      message: string;
      /** The site's validation messages by app field name. */
      errors: Record<string, string>;
    };

const UNAVAILABLE =
  "We couldn't reach DANK Capital right now. Please try again in a moment.";

/**
 * Submits a request through the site's own Gravity Forms, as the investor
 * (signed with the shared secret). The site applies its own rules and sends
 * its own emails; `requestId` makes a retry safe.
 */
export async function submitSiteForm(
  kind: FormKind,
  wpUserId: number,
  requestId: string,
  fields: Record<string, string>,
): Promise<FormResult> {
  if (!WP_SYNC_SECRET) return { ok: false, message: UNAVAILABLE, errors: {} };

  const body = JSON.stringify({
    wp_user_id: wpUserId,
    request_id: requestId,
    fields,
  });
  const timestamp = String(Math.floor(Date.now() / 1000));

  try {
    const response = await fetch(
      `${WORDPRESS_URL}/wp-json/dank-sync/v1/forms/${kind}`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Dank-Timestamp": timestamp,
          "X-Dank-Signature": sign(WP_SYNC_SECRET, timestamp, body),
        },
        body,
        cache: "no-store",
        // Gravity Forms sends its emails before it answers.
        signal: AbortSignal.timeout(30_000),
      },
    );
    if (!response.ok) {
      return { ok: false, message: UNAVAILABLE, errors: {} };
    }
    const parsed = answerSchema.safeParse(await response.json());
    if (!parsed.success) {
      return { ok: false, message: UNAVAILABLE, errors: {} };
    }
    const { ok, message, errors } = parsed.data;
    return ok ? { ok, message } : { ok, message, errors };
  } catch {
    return { ok: false, message: UNAVAILABLE, errors: {} };
  }
}
