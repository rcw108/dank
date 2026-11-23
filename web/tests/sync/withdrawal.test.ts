/**
 * Withdrawal rules and schema. Run from web/:  npm run test:withdrawal
 * The rules mirror the site's theme (functions.php, Gravity Forms form 10).
 */
import { maxWithdrawal, withdrawalSchema } from "../../src/lib/withdrawal";

let failures = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}`);
  if (!ok) {
    failures++;
    if (detail !== undefined) console.log("    ", JSON.stringify(detail));
  }
};

// 10% of capital, and $50,000 must stay.
check(
  "capital 145,458.78 → 10% = 14,545.87",
  maxWithdrawal(145458.78, 50000) === 14545.87,
);
check("capital 100,000 → 10,000", maxWithdrawal(100000, 50000) === 10000);
check(
  "capital 52,000 → 2,000 (balance rule is tighter)",
  maxWithdrawal(52000, 50000) === 2000,
);
check("capital 50,000 → closed", maxWithdrawal(50000, 50000) === null);
check("capital 11,695.50 → closed", maxWithdrawal(11695.5, 50000) === null);
check(
  "never rounds up past the limit",
  (maxWithdrawal(123456.789, 50000) ?? 0) <= 12345.6789,
);

const base = {
  amount: "1000",
  confirmed: true,
  code: "123456",
  requestId: "11111111-2222-3333-4444-555555555555",
};
const wire = {
  method: "wire",
  bankName: "Chase",
  accountNumber: "123",
  holderFirst: "Ana",
  holderLast: "Lopez",
  swift: "CHASUS33",
};
const ok = (details: object, extra: object = {}) =>
  withdrawalSchema.safeParse({ ...base, ...extra, details });

check("wire with SWIFT is valid", ok(wire).success);
check("wire needs routing or SWIFT", !ok({ ...wire, swift: "" }).success);
check(
  "wire further credit 'Yes' needs instructions",
  !ok({ ...wire, furtherCredit: "Yes" }).success,
);
check(
  "wire further credit 'Yes' with instructions",
  ok({ ...wire, furtherCredit: "Yes", furtherCreditNote: "Account 9" }).success,
);
check(
  "wire further credit defaults to No",
  (() => {
    const r = ok(wire);
    return (
      r.success &&
      r.data.details.method === "wire" &&
      r.data.details.furtherCredit === "No"
    );
  })(),
);
check(
  "card: 16 digits with spaces",
  ok({ method: "card", bankName: "BBVA", cardNumber: "4111 1111 1111 1111" })
    .success,
);
check(
  "card: short number rejected",
  !ok({ method: "card", bankName: "BBVA", cardNumber: "4111" }).success,
);
check(
  "check: payee first, last and where to deliver",
  ok({
    method: "check",
    payeeFirst: "Ana",
    payeeLast: "Lopez",
    deliverTo: "Calle 1",
  }).success,
);
check(
  "check: missing last name rejected",
  !ok({ method: "check", payeeFirst: "Ana", payeeLast: "", deliverTo: "x" })
    .success,
);
check(
  "unchecked confirmation rejected",
  !ok(wire, { confirmed: false }).success,
);
check("request id is required", !ok(wire, { requestId: "" }).success);
check(
  "code of 6–10 digits only",
  !ok(wire, { code: "12ab56" }).success &&
    ok(wire, { code: "12345678" }).success,
);

console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
