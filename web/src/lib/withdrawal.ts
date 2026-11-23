import { z } from "zod";

// One schema for the withdrawal request, used by the form and the server
// action. The fields are those of Gravity Forms form 10 ("Withdraw") on
// dank.capital; the site validates the request again and has the last word.

export const METHODS = {
  card: { label: "Card deposit", detail: "Mexico only" },
  wire: { label: "Wire transfer", detail: "Domestic or international" },
  check: { label: "Check", detail: "Delivered to your address" },
} as const;

export type Method = keyof typeof METHODS;

/** The site's rule: a card deposit is limited to this amount. */
export const CARD_LIMIT = 500;
/** The site's rule: a single withdrawal is at most this share of capital. */
export const MAX_SHARE = 0.1;

/**
 * The most an investor can withdraw now, by the site's rules (theme
 * functions.php): at most 10% of current capital, and at least the minimum
 * balance (50,000) must remain. Null when withdrawals aren't open yet.
 */
export function maxWithdrawal(
  capital: number,
  minimumBalance: number,
): number | null {
  if (capital <= minimumBalance) return null;
  const max = Math.min(capital * MAX_SHARE, capital - minimumBalance);
  return max > 0 ? Math.floor(max * 100) / 100 : null;
}

// The same message for a missing field and an empty one.
const required = (label: string) =>
  z.string(`Enter the ${label}.`).trim().min(1, `Enter the ${label}.`);
const optional = z.string().trim().optional();

export const methodSchema = z.discriminatedUnion("method", [
  z.object({
    method: z.literal("card"),
    bankName: required("bank name"),
    cardNumber: z
      .string("Enter the full card number.")
      .transform((v) => v.replace(/\s+/g, ""))
      .pipe(z.string().regex(/^\d{15,19}$/, "Enter the full card number.")),
  }),
  z
    .object({
      method: z.literal("wire"),
      bankName: required("bank name"),
      accountNumber: required("account number"),
      holderFirst: required("account holder's first name"),
      holderLast: required("account holder's last name"),
      routingNumber: optional,
      swift: optional,
      bankStreet: optional,
      bankStreet2: optional,
      bankCity: optional,
      bankState: optional,
      bankZip: optional,
      bankCountry: optional,
      furtherCredit: z.enum(["Yes", "No"]).default("No"),
      furtherCreditNote: optional,
    })
    .refine((v) => Boolean(v.routingNumber || v.swift), {
      message: "Enter a routing number (US) or a SWIFT code (international).",
      path: ["swift"],
    })
    .refine((v) => v.furtherCredit === "No" || Boolean(v.furtherCreditNote), {
      message: "Enter the For Further Credit instructions.",
      path: ["furtherCreditNote"],
    }),
  z.object({
    method: z.literal("check"),
    payeeFirst: required("first name for the check"),
    payeeLast: required("last name for the check"),
    deliverTo: required("delivery address"),
  }),
]);

export const withdrawalSchema = z.object({
  amount: z.coerce.number().positive("Enter an amount above zero."),
  details: methodSchema,
  confirmed: z.literal(
    true,
    "Confirm that the amount and details are correct.",
  ),
  // Supabase "Email OTP Length" is configurable (6–10 digits).
  code: z.string().regex(/^\d{6,10}$/, "Enter the code from the email."),
  // One id per attempt: a retry of the same request never files it twice.
  requestId: z.string().min(8).max(64),
});

export type WithdrawalRequest = z.infer<typeof withdrawalSchema>;
