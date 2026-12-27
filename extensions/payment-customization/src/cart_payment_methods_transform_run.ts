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
// stems such as "dobirk" cover several grammatical forms.
//
// Written already normalized (what normalizeName returns), because
// normalizing them on every run cost a third of the instruction limit.
// A name added here must be lower case, without accents or hyphens.
const DEFAULT_COD_NAMES = [
  "cash on delivery", // en
  "contrassegno", // it
  "pagamento alla consegna", // it
  "nachnahme", // de
  "paiement a la livraison", // fr: paiement à la livraison
  "contre remboursement", // fr: contre-remboursement
  "contra reembolso", // es
  "contrareembolso", // es
  "pago contra entrega", // es
  "pago a la entrega", // es
  "pagamento na entrega", // pt
  "pagamento contra entrega", // pt
  "rembours", // nl
  "utanvet", // hu: utánvét
  "za pobraniem", // pl
  "płatnosc przy odbiorze", // pl: płatność przy odbiorze
  "dobirk", // cs: dobírka, dobírkou
  "dobierk", // sk: dobierka, dobierkou
  "ramburs", // ro
  "plata la livrare", // ro: plată la livrare
  "pouzec", // hr/sr/bs: pouzeće, pouzećem
  "po povzetju", // sl
  "наложен платеж", // bg
  "наложенныи платеж", // ru: наложенный платёж
  "оплата при получении", // ru
  "накладении платіж", // uk: накладений платіж
  "αντικαταβολη", // el: αντικαταβολή
  "kapida odeme", // tr: kapıda ödeme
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

// "COD" on its own, as a whole word: matches "COD" or "Pagamento (COD)"
// but not "Barcode" or "Código".
const COD_WORD = /(^|[^a-z0-9])cod([^a-z0-9]|$)/;

// extraNames must already be normalized: the caller does it once, not
// once per payment method.
function isCashOnDelivery(name: string, extraNames: string[]): boolean {
  const normalized = normalizeName(name);

  if (COD_WORD.test(normalized)) {
    return true;
  }

  const matches = (candidate: string) =>
    candidate !== "" && normalized.includes(candidate);

  return DEFAULT_COD_NAMES.some(matches) || extraNames.some(matches);
}

// Shape of the JSON stored in the configuration metafield:
//   { threshold?, minimumTotal?, paymentMethodNames?, countryMode?, countryCodes?,
//     productMode?, productIds?, collectionIds?, productTags? }
// collectionIds and productTags are also the input query variables, so
// Shopify answers inAnyCollection / hasAnyTag for each cart line.
// Every field is optional, so configurations saved by older versions of
// the app ({ threshold } or { threshold, paymentMethodNames }) keep
// working exactly as before. A missing or invalid field switches its
// own rule off: a broken rule never hides COD.
//
// The postal code rule (Pro plan) lives in its own metafield, "zip-rule":
//   { zipMode, zipCodes, zipUntil? }
// so the free rules above never depend on it, and it has the whole
// 10,000 bytes for itself (above that Shopify passes null).
type CountryMode = "hide" | "only";
type ProductMode = "hide" | "only";

type ZipRule = {
  mode: "hide" | "only";
  codes: string; // "110001 4000*": sorted, one space between codes
};

type Configuration = {
  maximum: number | null; // "threshold": hide COD above this total
  minimum: number | null; // "minimumTotal": hide COD below this total
  countryMode: CountryMode | null; // null = no country rule
  countryCodes: string[]; // ISO 3166-1 alpha-2, upper case
  productMode: ProductMode | null; // null = no product rule
  productIds: string[]; // gid://shopify/Product/...
  zipRule: ZipRule | null;
  paymentMethodNames: string[];
};

const COUNTRY_CODE = /^[A-Z]{2}$/;

// A threshold of 0 is valid ("hide COD on every paid order"), so this
// must not treat 0 as "not configured".
function readAmount(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function readCountryCodes(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const codes: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") {
      continue;
    }
    const code = item.trim().toUpperCase();
    if (COUNTRY_CODE.test(code) && !codes.includes(code)) {
      codes.push(code);
    }
  }
  return codes;
}

function readStrings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter(
        (item): item is string => typeof item === "string" && item !== ""
      )
    : [];
}

// zipCodes is written by the admin already normalized and sorted, as one
// string: it takes less room than a JSON list and is faster to read.
// zipUntil is the last paid day, set only when the Pro plan is ending or
// has ended. After that day this rule is off and the others go on.
function readZipRule(input: CartPaymentMethodsTransformRunInput): ZipRule | null {
  const raw = input.paymentCustomization.zipRule?.value;

  if (!raw) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }

  if (typeof parsed !== "object" || parsed === null) {
    return null;
  }

  const { zipMode, zipCodes, zipUntil } = parsed as Record<string, unknown>;

  if (
    (zipMode !== "hide" && zipMode !== "only") ||
    typeof zipCodes !== "string" ||
    zipCodes.trim() === ""
  ) {
    return null;
  }

  // Both are YYYY-MM-DD, so comparing the text compares the dates.
  if (typeof zipUntil === "string" && input.shop.localTime.date > zipUntil) {
    return null;
  }

  return { mode: zipMode, codes: zipCodes };
}

// Returns null when no rule is usable. The caller treats null as
// "do nothing": a misconfigured app must never break a merchant's
// checkout.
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

  const maximum = readAmount(record.threshold);
  const minimum = readAmount(record.minimumTotal);
  const countryCodes = readCountryCodes(record.countryCodes);

  // A country rule needs a mode AND at least one valid code: "only"
  // with an empty list would otherwise hide COD in every country.
  const countryMode: CountryMode | null =
    (record.countryMode === "hide" || record.countryMode === "only") &&
    countryCodes.length > 0
      ? record.countryMode
      : null;

  // Same for products: a mode with nothing selected is ignored, or
  // "only" would hide COD on every cart.
  const productIds = readStrings(record.productIds);
  const productMode: ProductMode | null =
    (record.productMode === "hide" || record.productMode === "only") &&
    (productIds.length > 0 ||
      readStrings(record.collectionIds).length > 0 ||
      readStrings(record.productTags).length > 0)
      ? record.productMode
      : null;

  const zipRule = readZipRule(input);

  if (
    maximum === null &&
    minimum === null &&
    countryMode === null &&
    productMode === null &&
    zipRule === null
  ) {
    return null;
  }

  const paymentMethodNames = Array.isArray(record.paymentMethodNames)
    ? record.paymentMethodNames.filter(
        (name): name is string =>
          typeof name === "string" && name.trim() !== ""
      )
    : [];

  return {
    maximum,
    minimum,
    countryMode,
    countryCodes,
    productMode,
    productIds,
    zipRule,
    paymentMethodNames,
  };
}

// The merchant enters amounts in the store currency, but the cart
// total arrives in the currency the buyer is paying in. Shopify gives
// the rate between the two: cart currency = store currency * rate.
// Anything unusable falls back to 1 (same currency), which is the
// behaviour of every single-currency store.
function readCurrencyRate(input: CartPaymentMethodsTransformRunInput): number {
  const rate = parseFloat(String(input.presentmentCurrencyRate));
  return Number.isFinite(rate) && rate > 0 ? rate : 1;
}

// Maximum and minimum. Boundaries are kept visible: COD is hidden only
// strictly above the maximum and strictly below the minimum.
function amountRuleHidesCod(
  input: CartPaymentMethodsTransformRunInput,
  configuration: Configuration
): boolean {
  if (configuration.maximum === null && configuration.minimum === null) {
    return false;
  }

  const total = parseFloat(input.cart.cost.totalAmount.amount);

  // Unreadable total: the amount rules cannot decide, so they hide
  // nothing.
  if (!Number.isFinite(total)) {
    return false;
  }

  const rate = readCurrencyRate(input);

  if (configuration.maximum !== null && total > configuration.maximum * rate) {
    return true;
  }

  if (configuration.minimum !== null && total < configuration.minimum * rate) {
    return true;
  }

  return false;
}

// "hide": COD is hidden if a delivery group ships to a listed country.
// "only": COD is hidden if a delivery group ships outside the list.
function countryRuleHidesCod(
  input: CartPaymentMethodsTransformRunInput,
  configuration: Configuration
): boolean {
  const mode = configuration.countryMode;

  if (mode === null) {
    return false;
  }

  const groups = input.cart.deliveryGroups ?? [];

  return groups.some((group) => {
    const country = group.deliveryAddress?.countryCode;

    // No address yet (it can be missing, e.g. after a checkout reload):
    // the country rule cannot decide for this group, so it hides nothing.
    if (!country) {
      return false;
    }

    const listed = configuration.countryCodes.includes(country);
    return mode === "hide" ? listed : !listed;
  });
}

// Same rule as normalizeZip in app/postal-codes.ts: "110 001" -> "110001",
// "sw1a-1aa" -> "SW1A1AA", US ZIP+4 "10001-1234" -> "10001".
function normalizeZip(value: string): string {
  return value
    .trim()
    .replace(/^(\d{5})-\d{4}$/, "$1")
    .replace(/[\s-]+/g, "")
    .toUpperCase();
}

// No postal code is longer. It also caps the work done below when a buyer
// types a very long text in that field.
const MAX_ZIP_LENGTH = 10;

// Binary search on the sorted text, about ten short comparisons for 1,400
// codes. Scanning the whole text once per prefix length cost 11.6M
// instructions on a full list, over the 11M limit; this costs 2M.
function hasCode(codes: string, code: string): boolean {
  let from = 0; // start of the first code still possible
  let to = codes.length; // end of the last one
  while (from < to) {
    const start = codes.lastIndexOf(" ", (from + to) >> 1) + 1;
    const space = codes.indexOf(" ", start);
    const end = space === -1 ? codes.length : space;
    const found = codes.slice(start, end);
    if (found === code) {
      return true;
    }
    if (found < code) {
      from = end + 1;
    } else {
      to = start - 1;
    }
  }
  return false;
}

// Listed as it is ("110001") or through a prefix ("1100*").
function isListedZip(zip: string, codes: string): boolean {
  if (hasCode(codes, zip)) {
    return true;
  }
  if (!codes.includes("*")) {
    return false;
  }
  for (let length = 1; length <= zip.length; length++) {
    if (hasCode(codes, `${zip.slice(0, length)}*`)) {
      return true;
    }
  }
  return false;
}

// "hide": COD is hidden if a delivery group ships to a listed code.
// "only": COD is hidden if a delivery group ships to any other code.
function zipRuleHidesCod(
  input: CartPaymentMethodsTransformRunInput,
  configuration: Configuration
): boolean {
  const rule = configuration.zipRule;

  if (rule === null) {
    return false;
  }

  const groups = input.cart.deliveryGroups ?? [];

  return groups.some((group) => {
    const zip = normalizeZip(group.deliveryAddress?.zip ?? "").slice(
      0,
      MAX_ZIP_LENGTH + 1
    );

    // No address yet, or a country without postal codes: this rule cannot
    // decide, so it hides nothing.
    if (zip === "") {
      return false;
    }

    const listed = isListedZip(zip, rule.codes);
    return rule.mode === "hide" ? listed : !listed;
  });
}

// "hide": COD is hidden if at least one product in the cart is listed.
// "only": COD is hidden if at least one product in the cart is not.
// Listed = chosen one by one, or in a chosen collection, or with a
// chosen tag. Lines that are not store products (custom items of a
// draft order) are never listed.
function productRuleHidesCod(
  input: CartPaymentMethodsTransformRunInput,
  configuration: Configuration
): boolean {
  const mode = configuration.productMode;

  if (mode === null) {
    return false;
  }

  const productIds = new Set(configuration.productIds);

  return input.cart.lines.some(({ merchandise }) => {
    const listed =
      merchandise.__typename === "ProductVariant" &&
      (productIds.has(merchandise.product.id) ||
        merchandise.product.inAnyCollection ||
        merchandise.product.hasAnyTag);
    return mode === "hide" ? listed : !listed;
  });
}

export function cartPaymentMethodsTransformRun(
  input: CartPaymentMethodsTransformRunInput
): CartPaymentMethodsTransformRunResult {
  const configuration = readConfiguration(input);

  if (configuration === null) {
    return NO_CHANGES;
  }

  // Rules combine with OR: COD is hidden as soon as one rule says so.
  const hideCod =
    amountRuleHidesCod(input, configuration) ||
    countryRuleHidesCod(input, configuration) ||
    productRuleHidesCod(input, configuration) ||
    zipRuleHidesCod(input, configuration);

  if (!hideCod) {
    return NO_CHANGES;
  }

  // Hide every matching method: a store can have more than one COD
  // method (e.g. Shopify's default one plus a custom local one).
  const extraNames = configuration.paymentMethodNames.map(normalizeName);
  const operations = input.paymentMethods
    .filter((method) => isCashOnDelivery(method.name, extraNames))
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
