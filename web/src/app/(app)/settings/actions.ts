"use server";

import { randomUUID } from "node:crypto";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireUser } from "@/lib/auth/user";
import { getAccount } from "@/lib/data/account";
import { features } from "@/lib/features";
import { createClient } from "@/lib/supabase/server";
import { submitSiteForm } from "@/lib/wordpress/forms";

export type RequestState = {
  status: "idle" | "sent" | "error";
  message?: string;
};

const UNAVAILABLE =
  "Changes from the app are coming soon. Please use dank.capital for now.";

// The site's profile form (Gravity Forms 4) offers these three.
const profileSchema = z.object({
  appeal: z.enum(["Mr.", "Ms.", "Mrs."], "Choose how we should address you."),
  firstName: z.string().trim().min(1, "Enter your first name."),
  lastName: z.string().trim().min(1, "Enter your last name."),
  // Optional on the site, which also checks the format.
  phone: z.string().trim().max(40, "That phone number is too long."),
});

const emailSchema = z.object({
  email: z.email("Enter a valid email address."),
});

// Each action authorizes itself: Server Actions are reachable by direct POST.
async function requireSession() {
  const user = await requireUser();
  if (!user) redirect("/login");
  return user;
}

/**
 * Files the change through the site's own form (Gravity Forms 4), so it
 * behaves exactly like one made on dank.capital.
 */
export async function requestProfileChange(
  _prev: RequestState,
  formData: FormData,
): Promise<RequestState> {
  if (!features.requests) return { status: "error", message: UNAVAILABLE };
  await requireSession();
  const parsed = profileSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success)
    return { status: "error", message: parsed.error.issues[0].message };

  const account = await getAccount();
  if (!account)
    return { status: "error", message: "Your account isn't set up yet." };

  const result = await submitSiteForm(
    "profile",
    account.wpUserId,
    randomUUID(),
    parsed.data,
  );
  return result.ok
    ? { status: "sent", message: result.message || "Your details were sent." }
    : { status: "error", message: result.message };
}

/** The site's security form (Gravity Forms 3), email only: there is no password in the app. */
export async function requestEmailChange(
  _prev: RequestState,
  formData: FormData,
): Promise<RequestState> {
  if (!features.requests) return { status: "error", message: UNAVAILABLE };
  const session = await requireSession();
  const parsed = emailSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success)
    return { status: "error", message: parsed.error.issues[0].message };
  if (parsed.data.email.toLowerCase() === session.email.toLowerCase()) {
    return { status: "error", message: "That's already your email." };
  }

  const account = await getAccount();
  if (!account)
    return { status: "error", message: "Your account isn't set up yet." };

  const result = await submitSiteForm(
    "security",
    account.wpUserId,
    randomUUID(),
    parsed.data,
  );
  return result.ok
    ? { status: "sent", message: result.message || "Your request was sent." }
    : { status: "error", message: result.message };
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
