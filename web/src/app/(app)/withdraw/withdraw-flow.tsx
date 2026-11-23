"use client";

import Link from "next/link";
import { useRef, useState, useTransition } from "react";
import { Check } from "lucide-react";
import { CreditCard } from "lucide-react";
import { Landmark } from "lucide-react";
import { Mail } from "lucide-react";
import { Button, LinkButton } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/field";
import { Card } from "@/components/ui/section";
import { formatUsd } from "@/lib/format";
import {
  CARD_LIMIT,
  maxWithdrawal,
  METHODS,
  methodSchema,
  type Method,
} from "@/lib/withdrawal";
import { sendWithdrawalCode, submitWithdrawal } from "./actions";

type Props = {
  capital: number;
  minimumBalance: number;
  email: string;
};

// The site's messages come back under its own field names.
const SITE_FIELD: Record<string, string> = {
  payee: "payeeFirst",
  holder: "holderFirst",
  bankAddress: "bankStreet",
};

type Details = Record<string, string>;
type Errors = Record<string, string | undefined>;

const STEPS = ["Amount", "Payout details", "Review"] as const;
const METHOD_ICONS = { card: CreditCard, wire: Landmark, check: Mail } as const;

export function WithdrawFlow({ capital, minimumBalance, email }: Props) {
  const [step, setStep] = useState(0);
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<Method>("wire");
  const [details, setDetails] = useState<Details>({});
  const [errors, setErrors] = useState<Errors>({});
  const [confirmed, setConfirmed] = useState(false);
  const [codeSent, setCodeSent] = useState(false);
  const [code, setCode] = useState("");
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [doneMessage, setDoneMessage] = useState<string | null>(null);
  // One id per attempt: if the answer is lost and the investor taps again,
  // the site still files the request once.
  const requestIdRef = useRef<string | null>(null);
  const [pending, startTransition] = useTransition();

  const max = maxWithdrawal(capital, minimumBalance);
  const amountValue = Number(amount);

  if (doneMessage !== null) {
    return <Done message={doneMessage} amount={amountValue} email={email} />;
  }

  if (max === null) {
    return (
      <Card className="p-6">
        <h2 className="text-lg">Withdrawals aren&apos;t available yet</h2>
        <p className="mt-2 text-muted">
          Withdrawals open when your balance is above{" "}
          {formatUsd(minimumBalance)}. Your current capital is{" "}
          {formatUsd(capital)}.
        </p>
        <LinkButton href="/faq" variant="outline" className="mt-6 w-full">
          Read the FAQ
        </LinkButton>
      </Card>
    );
  }

  function validateAmount(): boolean {
    let error: string | undefined;
    if (!amount || !(amountValue > 0)) error = "Enter an amount above zero.";
    else if (max !== null && amountValue > max)
      error = `You can withdraw up to ${formatUsd(max)} now.`;
    setErrors({ amount: error });
    return !error;
  }

  function validateDetails(): boolean {
    const result = methodSchema.safeParse({ method, ...details });
    if (result.success) {
      if (method === "card" && amountValue > CARD_LIMIT) {
        setErrors({
          method: `Card deposits are limited to ${formatUsd(CARD_LIMIT)} per day. Lower the amount or choose another method.`,
        });
        return false;
      }
      setErrors({});
      return true;
    }
    const next: Errors = {};
    for (const issue of result.error.issues) {
      const key = String(issue.path[0] ?? "method");
      next[key] ??= issue.message;
    }
    setErrors(next);
    return false;
  }

  function goNext() {
    if (step === 0 && validateAmount()) setStep(1);
    if (step === 1 && validateDetails()) setStep(2);
  }

  function sendCode() {
    startTransition(async () => {
      const result = await sendWithdrawalCode();
      if (result.ok) {
        setCodeSent(true);
        setSubmitError(null);
      } else {
        setSubmitError(
          result.error ?? "We couldn't send the code. Try again in a moment.",
        );
      }
    });
  }

  function submit() {
    setSubmitError(null);
    startTransition(async () => {
      const result = await submitWithdrawal({
        amount: amountValue,
        details: { method, ...details },
        confirmed,
        code,
        requestId: (requestIdRef.current ??= crypto.randomUUID()),
      });
      if (result.ok) {
        setDoneMessage(result.message);
        return;
      }
      // The code was used up; fix the request, then ask for a new one.
      setSubmitError(result.error);
      setCodeSent(false);
      setCode("");
      const siteErrors: Errors = {};
      for (const [field, message] of Object.entries(result.fieldErrors ?? {}))
        siteErrors[SITE_FIELD[field] ?? field] = message;
      if (Object.keys(siteErrors).length) {
        setErrors(siteErrors);
        setStep("amount" in siteErrors ? 0 : 1);
      }
    });
  }

  const set = (key: string) => (event: { target: { value: string } }) =>
    setDetails((prev) => ({ ...prev, [key]: event.target.value }));

  return (
    <div>
      <Progress step={step} />

      {step === 0 ? (
        <div className="flex flex-col gap-6">
          <Card className="p-5">
            <p className="text-sm text-muted">Available capital</p>
            <p className="mt-1 font-display text-2xl font-semibold tabular-nums">
              {formatUsd(capital)}
            </p>
          </Card>
          <Field label="Amount, USD" name="amount" error={errors.amount}>
            <div className="relative">
              <span
                aria-hidden
                className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-muted"
              >
                $
              </span>
              <Input
                name="amount"
                inputMode="decimal"
                autoComplete="off"
                placeholder="0.00"
                value={amount}
                onChange={(e) =>
                  setAmount(e.target.value.replace(/[^\d.]/g, ""))
                }
                error={errors.amount}
                className="pl-8 font-display text-xl tabular-nums"
                autoFocus
              />
            </div>
          </Field>
          <ul className="space-y-2 text-sm text-muted">
            <li>
              You can withdraw up to {formatUsd(max)} now: at most 10% of your
              capital, and {formatUsd(minimumBalance)} must stay in the account.
            </li>
            <li>
              Card deposits are limited to {formatUsd(CARD_LIMIT)} per day.
            </li>
            <li>One withdrawal request per day.</li>
          </ul>
        </div>
      ) : null}

      {step === 1 ? (
        <div className="flex flex-col gap-6">
          <fieldset>
            <legend className="mb-3 text-sm text-muted">
              Where should we send the money?
            </legend>
            <div className="grid gap-3">
              {(Object.keys(METHODS) as Method[]).map((key) => {
                const Icon = METHOD_ICONS[key];
                const selected = method === key;
                return (
                  <label
                    key={key}
                    className={`flex cursor-pointer items-center gap-4 rounded-card border p-4 transition-colors ${
                      selected
                        ? "border-accent bg-accent/10"
                        : "border-line bg-surface hover:border-fg/30"
                    }`}
                  >
                    <input
                      type="radio"
                      name="method"
                      value={key}
                      checked={selected}
                      onChange={() => {
                        setMethod(key);
                        setErrors({});
                      }}
                      className="sr-only"
                    />
                    <Icon
                      size={22}
                      aria-hidden
                      className={selected ? "text-accent" : "text-muted"}
                    />
                    <span className="flex-1">
                      <span className="block font-medium">
                        {METHODS[key].label}
                      </span>
                      <span className="block text-sm text-muted">
                        {METHODS[key].detail}
                      </span>
                    </span>
                    <span
                      aria-hidden
                      className={`flex size-5 items-center justify-center rounded-full border ${selected ? "border-accent bg-accent text-on-accent" : "border-line"}`}
                    >
                      {selected ? <Check size={13} strokeWidth={3} /> : null}
                    </span>
                  </label>
                );
              })}
            </div>
            {errors.method ? (
              <p className="mt-3 text-sm text-negative">{errors.method}</p>
            ) : null}
          </fieldset>

          {method === "card" ? (
            <>
              <Field label="Bank name" name="bankName" error={errors.bankName}>
                <Input
                  name="bankName"
                  autoComplete="off"
                  value={details.bankName ?? ""}
                  onChange={set("bankName")}
                  error={errors.bankName}
                />
              </Field>
              <Field
                label="Card number"
                name="cardNumber"
                error={errors.cardNumber}
              >
                <Input
                  name="cardNumber"
                  inputMode="numeric"
                  autoComplete="cc-number"
                  value={details.cardNumber ?? ""}
                  onChange={set("cardNumber")}
                  error={errors.cardNumber}
                />
              </Field>
            </>
          ) : null}

          {method === "wire" ? (
            <>
              <Field label="Bank name" name="bankName" error={errors.bankName}>
                <Input
                  name="bankName"
                  autoComplete="off"
                  value={details.bankName ?? ""}
                  onChange={set("bankName")}
                  error={errors.bankName}
                />
              </Field>
              <fieldset className="grid grid-cols-2 gap-3">
                <legend className="col-span-2 mb-2 text-sm text-muted">
                  Account holder
                </legend>
                <Field
                  label="First name"
                  name="holderFirst"
                  error={errors.holderFirst}
                >
                  <Input
                    name="holderFirst"
                    autoComplete="given-name"
                    value={details.holderFirst ?? ""}
                    onChange={set("holderFirst")}
                    error={errors.holderFirst}
                  />
                </Field>
                <Field
                  label="Last name"
                  name="holderLast"
                  error={errors.holderLast}
                >
                  <Input
                    name="holderLast"
                    autoComplete="family-name"
                    value={details.holderLast ?? ""}
                    onChange={set("holderLast")}
                    error={errors.holderLast}
                  />
                </Field>
              </fieldset>
              <Field
                label="Account number"
                name="accountNumber"
                error={errors.accountNumber}
              >
                <Input
                  name="accountNumber"
                  autoComplete="off"
                  value={details.accountNumber ?? ""}
                  onChange={set("accountNumber")}
                  error={errors.accountNumber}
                />
              </Field>
              <Field
                label="Routing number"
                name="routingNumber"
                hint="For transfers within the US"
              >
                <Input
                  name="routingNumber"
                  inputMode="numeric"
                  autoComplete="off"
                  value={details.routingNumber ?? ""}
                  onChange={set("routingNumber")}
                />
              </Field>
              <Field
                label="SWIFT code"
                name="swift"
                error={errors.swift}
                hint="For international transfers"
              >
                <Input
                  name="swift"
                  autoCapitalize="characters"
                  autoComplete="off"
                  value={details.swift ?? ""}
                  onChange={set("swift")}
                  error={errors.swift}
                />
              </Field>
              <fieldset className="flex flex-col gap-3">
                <legend className="mb-1 text-sm text-muted">
                  Bank address (optional)
                </legend>
                <Input
                  name="bankStreet"
                  aria-label="Street address"
                  placeholder="Street address"
                  autoComplete="off"
                  value={details.bankStreet ?? ""}
                  onChange={set("bankStreet")}
                  error={errors.bankStreet}
                />
                <Input
                  name="bankStreet2"
                  aria-label="Address line 2"
                  placeholder="Address line 2"
                  autoComplete="off"
                  value={details.bankStreet2 ?? ""}
                  onChange={set("bankStreet2")}
                />
                <div className="grid grid-cols-2 gap-3">
                  <Input
                    name="bankCity"
                    aria-label="City"
                    placeholder="City"
                    autoComplete="off"
                    value={details.bankCity ?? ""}
                    onChange={set("bankCity")}
                  />
                  <Input
                    name="bankState"
                    aria-label="State / Province"
                    placeholder="State / Province"
                    autoComplete="off"
                    value={details.bankState ?? ""}
                    onChange={set("bankState")}
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <Input
                    name="bankZip"
                    aria-label="ZIP / Postal code"
                    placeholder="ZIP / Postal code"
                    autoComplete="off"
                    value={details.bankZip ?? ""}
                    onChange={set("bankZip")}
                  />
                  <Input
                    name="bankCountry"
                    aria-label="Country"
                    placeholder="Country"
                    autoComplete="off"
                    value={details.bankCountry ?? ""}
                    onChange={set("bankCountry")}
                  />
                </div>
              </fieldset>
              <fieldset>
                <legend className="mb-1 text-sm text-muted">
                  For Further Credit instructions?
                </legend>
                <p className="mb-3 text-xs text-faint">
                  Commonly used for wires to brokerages or other intermediaries.
                </p>
                <div className="grid grid-cols-2 gap-2">
                  {(["No", "Yes"] as const).map((choice) => (
                    <label key={choice} className="cursor-pointer">
                      <input
                        type="radio"
                        name="furtherCredit"
                        value={choice}
                        checked={(details.furtherCredit ?? "No") === choice}
                        onChange={set("furtherCredit")}
                        className="peer sr-only"
                      />
                      <span className="flex min-h-11 items-center justify-center rounded-pill border border-line text-sm transition-colors peer-checked:border-accent peer-checked:bg-accent/10 peer-checked:text-accent peer-focus-visible:outline-2 peer-focus-visible:outline-accent">
                        {choice}
                      </span>
                    </label>
                  ))}
                </div>
                {details.furtherCredit === "Yes" ? (
                  <div className="mt-3">
                    <Field
                      label="For Further Credit instructions"
                      name="furtherCreditNote"
                      error={errors.furtherCreditNote}
                    >
                      <Textarea
                        name="furtherCreditNote"
                        value={details.furtherCreditNote ?? ""}
                        onChange={set("furtherCreditNote")}
                      />
                    </Field>
                  </div>
                ) : null}
              </fieldset>
            </>
          ) : null}

          {method === "check" ? (
            <>
              <fieldset className="grid grid-cols-2 gap-3">
                <legend className="col-span-2 mb-2 text-sm text-muted">
                  Check to
                </legend>
                <Field
                  label="First name"
                  name="payeeFirst"
                  error={errors.payeeFirst}
                >
                  <Input
                    name="payeeFirst"
                    autoComplete="given-name"
                    value={details.payeeFirst ?? ""}
                    onChange={set("payeeFirst")}
                    error={errors.payeeFirst}
                  />
                </Field>
                <Field
                  label="Last name"
                  name="payeeLast"
                  error={errors.payeeLast}
                >
                  <Input
                    name="payeeLast"
                    autoComplete="family-name"
                    value={details.payeeLast ?? ""}
                    onChange={set("payeeLast")}
                    error={errors.payeeLast}
                  />
                </Field>
              </fieldset>
              <Field
                label="Where to deliver OR deposit"
                name="deliverTo"
                error={errors.deliverTo}
                hint="In case of deposit, the name of the bank and the account. Deposits only within Mexico."
              >
                <Textarea
                  name="deliverTo"
                  autoComplete="street-address"
                  value={details.deliverTo ?? ""}
                  onChange={set("deliverTo")}
                />
              </Field>
            </>
          ) : null}
        </div>
      ) : null}

      {step === 2 ? (
        <div className="flex flex-col gap-6">
          <Card className="px-5">
            <dl className="divide-y divide-line">
              <ReviewRow label="Amount" value={formatUsd(amountValue)} strong />
              <ReviewRow label="Method" value={METHODS[method].label} />
              {summarize(method, details).map(([label, value]) => (
                <ReviewRow key={label} label={label} value={value} />
              ))}
            </dl>
          </Card>

          <label className="flex cursor-pointer items-start gap-3">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
              className="mt-1 size-5 shrink-0 accent-accent"
            />
            <span>The amount and payout details are correct.</span>
          </label>

          <div className="flex flex-col gap-3">
            {codeSent ? (
              <Field label={`Code sent to ${email}`} name="code">
                <Input
                  name="code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={10}
                  placeholder="••••••"
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                  className="tracking-[0.5em]"
                />
              </Field>
            ) : (
              <p className="text-sm text-muted">
                To protect your account, we&apos;ll email you a code to confirm
                this request.
              </p>
            )}
          </div>

          {submitError ? (
            <p
              role="alert"
              className="rounded-field border border-negative/40 bg-negative/10 p-3 text-sm text-negative"
            >
              {submitError}
            </p>
          ) : null}
        </div>
      ) : null}

      <div className="mt-8 flex gap-3">
        {step > 0 ? (
          <Button
            variant="outline"
            onClick={() => setStep(step - 1)}
            disabled={pending}
            className="flex-1"
          >
            Back
          </Button>
        ) : null}
        {step < 2 ? (
          <Button onClick={goNext} className="flex-1 uppercase">
            Continue
          </Button>
        ) : codeSent ? (
          <Button
            onClick={submit}
            disabled={pending || !confirmed || code.length < 6}
            className="flex-1 uppercase"
          >
            {pending ? "Sending…" : "Send request"}
          </Button>
        ) : (
          <Button
            onClick={sendCode}
            disabled={pending || !confirmed}
            className="flex-1 uppercase"
          >
            {pending ? "Sending code…" : "Email me a code"}
          </Button>
        )}
      </div>
    </div>
  );
}

function Progress({ step }: { step: number }) {
  return (
    <div className="mb-8">
      <div className="mb-3 flex items-baseline justify-between text-sm">
        <span className="font-medium">{STEPS[step]}</span>
        <span className="text-muted">
          Step {step + 1} of {STEPS.length}
        </span>
      </div>
      <div className="grid grid-cols-3 gap-1.5" aria-hidden>
        {STEPS.map((label, index) => (
          <span
            key={label}
            className={`h-1 rounded-full ${index <= step ? "bg-accent" : "bg-line"}`}
          />
        ))}
      </div>
    </div>
  );
}

function ReviewRow({
  label,
  value,
  strong,
}: {
  label: string;
  value: string;
  strong?: boolean;
}) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-3.5">
      <dt className="text-sm text-muted">{label}</dt>
      <dd
        className={`text-right ${strong ? "font-display text-xl font-semibold tabular-nums" : ""}`}
      >
        {value}
      </dd>
    </div>
  );
}

function summarize(method: Method, d: Details): [string, string][] {
  const name = (first?: string, last?: string) =>
    [first, last].filter(Boolean).join(" ");
  if (method === "card") {
    const digits = (d.cardNumber ?? "").replace(/\D/g, "");
    return [
      ["Bank", d.bankName ?? ""],
      ["Card", `•••• ${digits.slice(-4)}`],
    ];
  }
  if (method === "wire") {
    const address = [d.bankStreet, d.bankCity, d.bankState, d.bankCountry]
      .filter(Boolean)
      .join(", ");
    const rows: [string, string][] = [
      ["Bank", d.bankName ?? ""],
      ["Account holder", name(d.holderFirst, d.holderLast)],
      ["Account", `•••• ${(d.accountNumber ?? "").slice(-4)}`],
    ];
    if (d.routingNumber) rows.push(["Routing number", d.routingNumber]);
    if (d.swift) rows.push(["SWIFT", d.swift]);
    if (address) rows.push(["Bank address", address]);
    if (d.furtherCredit === "Yes" && d.furtherCreditNote)
      rows.push(["Further credit", d.furtherCreditNote]);
    return rows;
  }
  return [
    ["Check to", name(d.payeeFirst, d.payeeLast)],
    ["Where to deliver", d.deliverTo ?? ""],
  ];
}

function Done({
  message,
  amount,
  email,
}: {
  message: string;
  amount: number;
  email: string;
}) {
  return (
    <div className="flex flex-col items-center pt-6 text-center animate-rise">
      <span className="flex size-16 items-center justify-center rounded-full bg-accent text-on-accent">
        <Check size={32} strokeWidth={2.5} aria-hidden />
      </span>
      <h2 className="mt-6 text-2xl">Request sent</h2>
      <p className="mt-3 max-w-sm text-muted">
        {message ||
          `We received your request to withdraw ${formatUsd(amount)}.`}
      </p>
      <p className="mt-4 text-sm text-faint">
        A confirmation was sent to {email}.
      </p>
      <div className="mt-8 grid w-full gap-3">
        <LinkButton href="/overview" className="uppercase">
          Back to overview
        </LinkButton>
        <Link href="/operations" className="py-2 text-sm text-accent">
          View operations
        </Link>
      </div>
    </div>
  );
}
