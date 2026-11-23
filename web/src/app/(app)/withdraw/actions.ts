"use server";

import { requireUser } from "@/lib/auth/user";
import { getAccount } from "@/lib/data/account";
import { features } from "@/lib/features";
import { createClient } from "@/lib/supabase/server";
import { submitSiteForm } from "@/lib/wordpress/forms";
import { withdrawalSchema } from "@/lib/withdrawal";

export type WithdrawalResult =
  | { ok: true; message: string }
  | { ok: false; error: string; fieldErrors?: Record<string, string> };

const UNAVAILABLE =
  "Withdrawal requests from the app are coming soon. Please use dank.capital for now.";

/** Emails a one-time code to confirm the request (the site asks for the password). */
export async function sendWithdrawalCode(): Promise<{
  ok: boolean;
  error?: string;
}> {
  if (!features.requests) return { ok: false, error: UNAVAILABLE };
  const user = await requireUser();
  if (!user)
    return { ok: false, error: "Your session has ended. Log in again." };

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithOtp({
    email: user.email,
    options: { shouldCreateUser: false },
  });
  if (error) {
    return {
      ok: false,
      error:
        error.status === 429
          ? "Too many codes requested. Wait a few minutes and try again."
          : "We couldn't send the code. Try again in a moment.",
    };
  }
  return { ok: true };
}

/**
 * Files the request through the site's own withdrawal form (Gravity Forms
 * form 10), so the team receives it exactly like one filed on dank.capital.
 * The app only checks who is asking (session + emailed code); the amount
 * rules (10% of capital, $50,000 left, card limit, one request per day)
 * are applied by the site.
 */
export async function submitWithdrawal(
  input: unknown,
): Promise<WithdrawalResult> {
  // Hidden until the site connection is tested: never report a fake success.
  if (!features.requests) return { ok: false, error: UNAVAILABLE };
  // Server Actions are public endpoints: authorize inside the action itself.
  const user = await requireUser();
  if (!user)
    return { ok: false, error: "Your session has ended. Log in again." };

  const parsed = withdrawalSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0].message };
  }
  const request = parsed.data;

  const account = await getAccount();
  if (!account) {
    return {
      ok: false,
      error:
        "Your account hasn't been set up yet. Contact DANK Capital support.",
    };
  }

  // Confirm with the emailed code; it must belong to the signed-in investor.
  const supabase = await createClient();
  const { data, error } = await supabase.auth.verifyOtp({
    email: user.email,
    token: request.code,
    type: "email",
  });
  if (error || data.user?.id !== user.id) {
    return {
      ok: false,
      error: "That code didn't work or has expired. Send a new code.",
    };
  }

  const result = await submitSiteForm(
    "withdraw",
    account.wpUserId,
    request.requestId,
    {
      amount: String(request.amount),
      ...request.details,
    },
  );
  if (!result.ok) {
    return { ok: false, error: result.message, fieldErrors: result.errors };
  }
  return { ok: true, message: result.message };
}
