import type {
  CartPaymentMethodsTransformRunInput,
  CartPaymentMethodsTransformRunResult,
} from "../generated/api";

const NO_CHANGES: CartPaymentMethodsTransformRunResult = {
  operations: [],
};

// Names that identify Cash on Delivery. Shopify translates its default
// COD method into the checkout language, and merchants often create
// their own manual method with a local name (e.g. "Utánvét"), so an
// English-only match silently does nothing in most non-English stores.
// Matching is a case- and accent-insensitive "contains" check: short
// stems such as "dobírk" cover several grammatical forms.
const DEFAULT_COD_NAMES = [
  "cash on delivery", // en
  "contrassegno", // it
  "pagamento alla consegna", // it
  "nachnahme", // de
  "paiement à la livraison", // fr
  "contre-remboursement", // fr
  "contra reembolso", // es
  "contrareembolso", // es
  "pago contra entrega", // es
  "pago a la entrega", // es
  "pagamento na entrega", // pt
  "pagamento contra entrega", // pt
  "rembours", // nl
  "utánvét", // hu
  "za pobraniem", // pl
  "płatność przy odbiorze", // pl
  "dobírk", // cs: dobírka, dobírkou
  "dobierk", // sk: dobierka, dobierkou
  "ramburs", // ro
  "plată la livrare", // ro
  "pouzeć", // hr/sr/bs: pouzeće, pouzećem
  "po povzetju", // sl
  "наложен платеж", // bg
  "наложенный платёж", // ru
  "оплата при получении", // ru
  "накладений платіж", // uk
  "αντικαταβολή", // el
  "kapıda ödeme", // tr
  "الدفع عند الاستلام", // ar
];

// Lower-case, strip accents, unify separators. Both the payment method
// name and the names we look for go through this same function, so the
// comparison stays consistent even if a runtime lacks normalize().
function normalizeName(value: string): string {
  let result = value.toLowerCase();
  try {
    result = result.normalize("NFD");
  } catch {
    // No Unicode normalization available: compare lower-cased text only.
  }
  return result
    .replace(/[̀-ͯ]/g, "")
    .replace(/ı/g, "i")
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const NORMALIZED_DEFAULT_COD_NAMES = DEFAULT_COD_NAMES.map(normalizeName);

// "COD" on its own, as a whole word: matches "COD" or "Pagamento (COD)"
// but not "Barcode" or "Código".
const COD_WORD = /(^|[^a-z0-9])cod([^a-z0-9]|$)/;

function isCashOnDelivery(name: string, extraNames: string[]): boolean {
  const normalized = normalizeName(name);

  if (COD_WORD.test(normalized)) {
    return true;
  }

  const candidates = [
    ...NORMALIZED_DEFAULT_COD_NAMES,
    ...extraNames.map(normalizeName),
  ];

  return candidates.some(
    (candidate) => candidate !== "" && normalized.includes(candidate)
  );
}

// Shape of the JSON stored in the configuration metafield.
// paymentMethodNames is optional: configurations saved before it
// existed contain only { threshold } and keep working.
type Configuration = {
  threshold: number;
  paymentMethodNames: string[];
};

// Returns null for any missing or invalid configuration. The caller
// treats null as "do nothing": a misconfigured app must never break
// a merchant's checkout.
function readConfiguration(
  input: CartPaymentMethodsTransformRunInput
): Configuration | null {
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

  if (typeof parsed !== "object" || parsed === null) {
    return null;
  }

  const record = parsed as Record<string, unknown>;

  if (
    typeof record.threshold !== "number" ||
    !Number.isFinite(record.threshold)
  ) {
    return null;
  }

  const paymentMethodNames = Array.isArray(record.paymentMethodNames)
    ? record.paymentMethodNames.filter(
        (name): name is string =>
          typeof name === "string" && name.trim() !== ""
      )
    : [];

  return { threshold: record.threshold, paymentMethodNames };
}

// The merchant enters the threshold in the store currency, but the cart
// total arrives in the currency the buyer is paying in. Shopify gives
// the rate between the two: cart currency = store currency * rate.
// Anything unusable falls back to 1 (same currency), which is the
// behaviour of every single-currency store.
function readCurrencyRate(input: CartPaymentMethodsTransformRunInput): number {
  const rate = parseFloat(String(input.presentmentCurrencyRate));
  return Number.isFinite(rate) && rate > 0 ? rate : 1;
}

export function cartPaymentMethodsTransformRun(
  input: CartPaymentMethodsTransformRunInput
): CartPaymentMethodsTransformRunResult {
  const configuration = readConfiguration(input);

  if (configuration === null) {
    return NO_CHANGES;
  }

  const total = parseFloat(input.cart.cost.totalAmount.amount);

  // Unreadable total: leave checkout untouched rather than hiding COD.
  if (!Number.isFinite(total)) {
    return NO_CHANGES;
  }

  // A threshold of 0 is valid ("hide COD on every paid order"), so
  // nothing here may treat 0 as "not configured".
  const thresholdInCartCurrency =
    configuration.threshold * readCurrencyRate(input);

  // COD is hidden only strictly above the threshold.
  if (total <= thresholdInCartCurrency) {
    return NO_CHANGES;
  }

  // Hide every matching method: a store can have more than one COD
  // method (e.g. Shopify's default one plus a custom local one).
  const operations = input.paymentMethods
    .filter((method) =>
      isCashOnDelivery(method.name, configuration.paymentMethodNames)
    )
    .map((method) => ({
      paymentMethodHide: {
        paymentMethodId: method.id,
      },
    }));

  if (operations.length === 0) {
    return NO_CHANGES;
  }

  return { operations };
}
