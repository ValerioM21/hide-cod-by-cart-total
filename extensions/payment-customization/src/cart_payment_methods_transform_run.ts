import type {
  CartPaymentMethodsTransformRunInput,
  CartPaymentMethodsTransformRunResult,
} from "../generated/api";

const NO_CHANGES: CartPaymentMethodsTransformRunResult = {
  operations: [],
};

// Shape of the JSON stored in the configuration metafield.
type Configuration = {
  threshold: number;
};

// Returns null for any missing or invalid configuration. The caller
// treats null as "do nothing": a misconfigured app must never break
// a merchant's checkout.
function readThreshold(
  input: CartPaymentMethodsTransformRunInput
): number | null {
  const raw = input.paymentCustomization.metafield?.value;

  if (!raw) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    // Not JSON: e.g. a value typed by hand in GraphiQL.
    return null;
  }

  if (
    typeof parsed !== "object" ||
    parsed === null ||
    typeof (parsed as Record<string, unknown>).threshold !== "number"
  ) {
    return null;
  }

  return (parsed as Configuration).threshold;
}

export function cartPaymentMethodsTransformRun(
  input: CartPaymentMethodsTransformRunInput
): CartPaymentMethodsTransformRunResult {
  const threshold = readThreshold(input);

  // Compared with === null rather than a falsy check: a threshold of 0
  // is a valid configuration and must not be discarded here.
  if (threshold === null) {
    return NO_CHANGES;
  }

  const total = parseFloat(input.cart.cost.totalAmount.amount);

  if (total <= threshold) {
    return NO_CHANGES;
  }

  const cod = input.paymentMethods.find((method) =>
    method.name.toLowerCase().includes("cash on delivery")
  );

  if (!cod) {
    return NO_CHANGES;
  }

  return {
    operations: [
      {
        paymentMethodHide: {
          paymentMethodId: cod.id,
        },
      },
    ],
  };
}