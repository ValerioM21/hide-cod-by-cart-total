// Reading, validating and summarising a rule's configuration in the
// admin. It mirrors the JSON the Function reads from the metafield
// (extensions/payment-customization/src/cart_payment_methods_transform_run.ts):
//   { threshold?, minimumTotal?, paymentMethodNames?, countryMode?, countryCodes?,
//     productMode?, productIds?, collectionIds?, productTags? }
// Every field is optional. Configurations saved before minimumTotal and
// the country rule existed ({ threshold } or { threshold,
// paymentMethodNames }) are read, saved and run exactly as before.
//
// The postal code rule (Pro plan) is saved apart, in the "zip-rule"
// metafield: { zipMode, zipCodes, zipUntil? }. So are the limits by country
// (Pro plan), in "country-limits": { limits: { HU: { max?, min? } }, until? }.

import {
  describeInvalid,
  joinZipCodes,
  MAX_ZIP_LIST_LENGTH,
  parseZipCodes,
} from "./postal-codes.ts";

export type CountryMode = "all" | "hide" | "only";
export type ProductMode = "all" | "hide" | "only";

// A product or collection chosen in Shopify's picker. The rule stores only
// the id; titles are kept in a second metafield (see RULE_LABELS_KEY) so
// the form can show them without reading the store's products again.
export type PickedItem = { id: string; title: string };
export type RuleLabels = Record<string, string>;
export const RULE_LABELS_KEY = "rule-labels";

export const ZIP_RULE_KEY = "zip-rule";
export type ZipRule = {
  zipMode: "hide" | "only";
  zipCodes: string; // see joinZipCodes
  // Last paid day (YYYY-MM-DD), only when the Pro plan is ending or has
  // ended. The Function switches this rule off after that day.
  zipUntil?: string;
};

export const COUNTRY_LIMITS_KEY = "country-limits";
export type CountryLimits = {
  // By country code. A listed country uses these amounts instead of the
  // general maximum and minimum. A missing one means "no limit".
  limits: Record<string, { max?: number; min?: number }>;
  until?: string; // like zipUntil
};

// One row of the form, amounts as typed.
export type CountryLimitRow = {
  country: string;
  maximum: string;
  minimum: string;
};

export type RuleConfig = {
  threshold: number | null; // maximum cart total
  minimumTotal: number | null;
  countryMode: CountryMode; // "all" = no country rule
  countryCodes: string[];
  productMode: ProductMode; // "all" = no product rule
  productIds: string[];
  collectionIds: string[];
  productTags: string[];
  paymentMethodNames: string[];
};

// Values as the form sends and shows them: always strings.
export type RuleForm = {
  threshold: string;
  minimumTotal: string;
  countryMode: string;
  countryCodes: string;
  productMode: string;
  products: string; // JSON: PickedItem[]
  collections: string; // JSON: PickedItem[]
  productTags: string;
  countryLimits: string; // JSON: CountryLimitRow[]
  zipMode: string;
  zipCodes: string;
  paymentMethodNames: string;
};

export type RuleFormErrors = {
  threshold?: string;
  minimumTotal?: string;
  countryMode?: string;
  countryCodes?: string;
  productMode?: string;
  products?: string;
  productTags?: string;
  countryLimits?: string;
  zipMode?: string;
  zipCodes?: string;
  paymentMethodNames?: string;
  rules?: string;
};

export const MAX_NAMES = 20;
export const MAX_NAME_LENGTH = 100;
export const MAX_COUNTRY_CODES = 250;
export const MAX_COUNTRY_LIMITS = 100;
// Shopify rejects input query variables with more than 100 elements
// (collections, tags); same cap for products.
export const MAX_PICKED = 100;
export const MAX_TAG_LENGTH = 255;
// Above this size Shopify passes null to the Function, i.e. the whole
// rule would silently stop working.
const MAX_CONFIG_BYTES = 10_000;

const COUNTRY_CODE = /^[A-Z]{2}$/;

// Every value of the CountryCode enum in the Function schema
// (extensions/payment-customization/schema.graphql, API 2026-04), i.e.
// the codes Shopify can send as the delivery country. A code outside
// this list can never match, and with "only these countries" it would
// hide COD everywhere, so the form rejects it.
const SHOPIFY_COUNTRY_CODES = new Set(
  [
    "AC AD AE AF AG AI AL AM AN AO AR AT AU AW AX AZ BA BB BD BE",
    "BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD",
    "CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM",
    "DO DZ EC EE EG EH ER ES ET FI FJ FK FO FR GA GB GD GE GF GG",
    "GH GI GL GM GN GP GQ GR GS GT GW GY HK HM HN HR HT HU ID IE",
    "IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR",
    "KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG",
    "MK ML MM MN MO MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG",
    "NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PS PT PY",
    "QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO",
    "SR SS ST SV SX SY SZ TA TC TD TF TG TH TJ TK TL TM TN TO TR",
    "TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VN VU WF WS XK YE",
    "YT ZA ZM ZW ZZ",
  ]
    .join(" ")
    .split(" "),
);

// Accepted if already saved, but not offered in the menu: AN (Netherlands
// Antilles) no longer exists and ZZ means "unknown region".
const NOT_OFFERED = new Set(["AN", "ZZ"]);

export type CountryOption = { code: string; name: string };

const countryNames = new Intl.DisplayNames(["en"], { type: "region" });
function countryName(code: string): string {
  return countryNames.of(code) ?? code;
}

// The countries for the form's menu, by English name. Built on the server
// and sent by the loader, so server and browser render the same names.
export function listCountryOptions(): CountryOption[] {
  return [...SHOPIFY_COUNTRY_CODES]
    .filter((code) => !NOT_OFFERED.has(code))
    .map((code) => ({ code, name: countryName(code) }))
    .sort((a, b) => a.name.localeCompare(b.name, "en"));
}

export const EMPTY_RULE_FORM: RuleForm = {
  threshold: "",
  minimumTotal: "",
  countryMode: "all",
  countryCodes: "",
  productMode: "all",
  products: "[]",
  collections: "[]",
  productTags: "",
  countryLimits: "[]",
  zipMode: "all",
  zipCodes: "",
  paymentMethodNames: "",
};

// Same rule as the Function: only a finite number counts. 0 is valid.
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
        (item): item is string => typeof item === "string" && item !== "",
      )
    : [];
}

// Titles saved next to the rule. Display only: missing or malformed ->
// the form falls back to the id.
export function parseRuleLabels(rawValue: string | null | undefined): RuleLabels {
  try {
    const parsed: unknown = JSON.parse(rawValue ?? "");
    if (typeof parsed !== "object" || parsed === null) {
      return {};
    }
    return Object.fromEntries(
      Object.entries(parsed).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string",
      ),
    );
  } catch {
    return {};
  }
}

// Returns null when the metafield is missing or is not a JSON object.
// Metafield contents are not trusted: anything invalid is dropped the
// same way the Function drops it.
export function parseRuleConfig(
  rawValue: string | null | undefined,
): RuleConfig | null {
  if (!rawValue) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawValue);
  } catch {
    return null;
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return null;
  }

  const record = parsed as Record<string, unknown>;
  const countryCodes = readCountryCodes(record.countryCodes);
  const countryMode: CountryMode =
    (record.countryMode === "hide" || record.countryMode === "only") &&
    countryCodes.length > 0
      ? record.countryMode
      : "all";

  const productIds = readStrings(record.productIds);
  const collectionIds = readStrings(record.collectionIds);
  const productTags = readStrings(record.productTags);
  const productMode: ProductMode =
    (record.productMode === "hide" || record.productMode === "only") &&
    productIds.length + collectionIds.length + productTags.length > 0
      ? record.productMode
      : "all";

  return {
    threshold: readAmount(record.threshold),
    minimumTotal: readAmount(record.minimumTotal),
    countryMode,
    countryCodes: countryMode === "all" ? [] : countryCodes,
    productMode,
    productIds: productMode === "all" ? [] : productIds,
    collectionIds: productMode === "all" ? [] : collectionIds,
    productTags: productMode === "all" ? [] : productTags,
    paymentMethodNames: Array.isArray(record.paymentMethodNames)
      ? record.paymentMethodNames.filter(
          (name): name is string => typeof name === "string",
        )
      : [],
  };
}

// null = no postal code rule: never set, or removed ("{}").
export function parseZipRule(rawValue: string | null | undefined): ZipRule | null {
  try {
    const { zipMode, zipCodes, zipUntil } = JSON.parse(rawValue ?? "") ?? {};
    if (
      (zipMode !== "hide" && zipMode !== "only") ||
      typeof zipCodes !== "string" ||
      zipCodes.trim() === ""
    ) {
      return null;
    }
    return {
      zipMode,
      zipCodes,
      ...(typeof zipUntil === "string" ? { zipUntil } : {}),
    };
  } catch {
    return null;
  }
}

// null = no limits by country: never set, or removed ("{}").
export function parseCountryLimits(
  rawValue: string | null | undefined,
): CountryLimits | null {
  try {
    const { limits, until } = JSON.parse(rawValue ?? "") ?? {};
    const valid: CountryLimits["limits"] = {};
    for (const [country, value] of Object.entries<
      { max?: unknown; min?: unknown } | null
    >(limits ?? {})) {
      const max = readAmount(value?.max);
      const min = readAmount(value?.min);
      if (COUNTRY_CODE.test(country) && (max !== null || min !== null)) {
        valid[country] = {
          ...(max === null ? {} : { max }),
          ...(min === null ? {} : { min }),
        };
      }
    }
    return Object.keys(valid).length === 0
      ? null
      : { limits: valid, ...(typeof until === "string" ? { until } : {}) };
  } catch {
    return null;
  }
}

// True when at least one rule can hide COD.
export function hasRule(config: RuleConfig): boolean {
  return (
    config.threshold !== null ||
    config.minimumTotal !== null ||
    config.countryMode !== "all" ||
    config.productMode !== "all"
  );
}

export function ruleConfigToForm(
  config: RuleConfig | null,
  labels: RuleLabels = {},
  zipRule: ZipRule | null = null,
  countryLimits: CountryLimits | null = null,
): RuleForm {
  const proForm = {
    countryLimits: JSON.stringify(
      Object.entries(countryLimits?.limits ?? {}).map(
        ([country, { max, min }]): CountryLimitRow => ({
          country,
          maximum: max === undefined ? "" : String(max),
          minimum: min === undefined ? "" : String(min),
        }),
      ),
    ),
    zipMode: zipRule?.zipMode ?? "all",
    zipCodes: zipRule?.zipCodes.split(" ").join(", ") ?? "",
  };
  if (config === null) {
    return { ...EMPTY_RULE_FORM, ...proForm };
  }
  const withTitles = (ids: string[]): string =>
    JSON.stringify(
      ids.map((id): PickedItem => ({
        id,
        title: labels[id] ?? `#${id.split("/").pop()}`,
      })),
    );
  return {
    threshold: config.threshold === null ? "" : String(config.threshold),
    minimumTotal:
      config.minimumTotal === null ? "" : String(config.minimumTotal),
    countryMode: config.countryMode,
    countryCodes: config.countryCodes.join(", "),
    productMode: config.productMode,
    products: withTitles(config.productIds),
    collections: withTitles(config.collectionIds),
    productTags: config.productTags.join(", "),
    ...proForm,
    paymentMethodNames: config.paymentMethodNames.join(", "),
  };
}

// "Utánvét, Pay the courier" -> ["Utánvét", "Pay the courier"].
// Commas or new lines separate names; duplicates and blanks are dropped.
export function splitNames(value: string): string[] {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const part of value.split(/[,\n]/)) {
    const name = part.trim();
    const key = name.toLowerCase();
    if (name && !seen.has(key)) {
      seen.add(key);
      names.push(name);
    }
  }
  return names;
}

// "hu, ro;SK" -> ["HU", "RO", "SK"]. Commas, semicolons, spaces or new
// lines separate codes; duplicates are dropped.
export function splitCountryCodes(value: string): string[] {
  const codes: string[] = [];
  for (const part of value.split(/[\s,;]+/)) {
    const code = part.trim().toUpperCase();
    if (code && !codes.includes(code)) {
      codes.push(code);
    }
  }
  return codes;
}

// The picker's selection as the form sends it. Client input: anything
// that is not a list of { id, title } of the right type is refused.
function parsePickedItems(
  raw: string,
  type: "Product" | "Collection",
): PickedItem[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw || "[]");
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) {
    return null;
  }
  const validId = new RegExp(`^gid://shopify/${type}/\\d+$`);
  const items = new Map<string, PickedItem>();
  for (const item of parsed) {
    if (typeof item?.id !== "string" || !validId.test(item.id)) {
      return null;
    }
    items.set(item.id, {
      id: item.id,
      title: String(item.title ?? "").slice(0, 255),
    });
  }
  return [...items.values()];
}

// Empty -> no rule. Otherwise a finite number of 0 or more.
function parseAmountField(raw: string): number | null | "invalid" {
  const value = raw.trim();
  if (value === "") {
    return null;
  }
  const amount = Number(value);
  return Number.isFinite(amount) && amount >= 0 ? amount : "invalid";
}

// The rows of the limits by country, as the form sends them. Returns the
// first problem as text: it is shown above the rows.
function parseCountryLimitRows(
  raw: string,
): { countryLimits: CountryLimits | null } | { error: string } {
  const unreadable = {
    error: "The limits by country could not be read. Reload the page and enter them again.",
  };
  let rows: unknown;
  try {
    rows = JSON.parse(raw || "[]");
  } catch {
    return unreadable;
  }
  if (!Array.isArray(rows)) {
    return unreadable;
  }
  if (rows.length > MAX_COUNTRY_LIMITS) {
    return { error: `Set limits for at most ${MAX_COUNTRY_LIMITS} countries.` };
  }
  const limits: CountryLimits["limits"] = {};
  for (const row of rows) {
    const country = String(row?.country ?? "");
    if (!SHOPIFY_COUNTRY_CODES.has(country) || country in limits) {
      return unreadable;
    }
    const max = parseAmountField(String(row.maximum ?? ""));
    const min = parseAmountField(String(row.minimum ?? ""));
    const name = countryName(country);
    if (max === "invalid" || min === "invalid") {
      return { error: `${name}: enter amounts of 0 or more.` };
    }
    if (max === null && min === null) {
      return { error: `${name}: enter a maximum or a minimum, or remove the country.` };
    }
    if (max !== null && min !== null && min >= max) {
      return { error: `${name}: the minimum must be lower than the maximum.` };
    }
    limits[country] = {
      ...(max === null ? {} : { max }),
      ...(min === null ? {} : { min }),
    };
  }
  return { countryLimits: rows.length === 0 ? null : { limits } };
}

// Server-side validation of the form. On success returns the exact JSON
// object to store in the metafield. Key order keeps a re-saved old rule
// byte-identical: { threshold, paymentMethodNames }.
export function validateRuleForm(form: RuleForm):
  | {
      ok: true;
      config: Record<string, unknown>;
      labels: RuleLabels | null;
      zipRule: ZipRule | null;
      countryLimits: CountryLimits | null;
    }
  | { ok: false; errors: RuleFormErrors } {
  const errors: RuleFormErrors = {};

  const threshold = parseAmountField(form.threshold);
  if (threshold === "invalid") {
    errors.threshold =
      "Enter an amount of 0 or more, or leave it empty for no maximum.";
  }

  const minimumTotal = parseAmountField(form.minimumTotal);
  if (minimumTotal === "invalid") {
    errors.minimumTotal =
      "Enter an amount of 0 or more, or leave it empty for no minimum.";
  }

  if (
    typeof threshold === "number" &&
    typeof minimumTotal === "number" &&
    minimumTotal >= threshold
  ) {
    errors.minimumTotal = "The minimum must be lower than the maximum.";
  }

  const countryMode = form.countryMode || "all";
  if (countryMode !== "all" && countryMode !== "hide" && countryMode !== "only") {
    errors.countryMode = "Choose one of the options.";
  }

  // The codes only matter when a country rule is chosen. With "All
  // countries" they are ignored and not saved.
  let countryCodes: string[] = [];
  if (countryMode === "hide" || countryMode === "only") {
    countryCodes = splitCountryCodes(form.countryCodes);
    const invalid = countryCodes.filter(
      (code) => !SHOPIFY_COUNTRY_CODES.has(code),
    );
    if (countryCodes.length === 0) {
      errors.countryCodes = "Choose at least one country.";
    } else if (invalid.includes("UK")) {
      errors.countryCodes = "Use GB for the United Kingdom.";
    } else if (invalid.length > 0) {
      errors.countryCodes = `Not a valid country code: ${invalid.join(", ")}. Use two-letter ISO codes such as HU, RO, IT.`;
    } else if (countryCodes.length > MAX_COUNTRY_CODES) {
      errors.countryCodes = `Enter at most ${MAX_COUNTRY_CODES} country codes.`;
    }
  }

  const productMode = form.productMode || "all";
  if (productMode !== "all" && productMode !== "hide" && productMode !== "only") {
    errors.productMode = "Choose one of the options.";
  }

  // Like the countries: with "All products" the choices are ignored.
  let products: PickedItem[] = [];
  let collections: PickedItem[] = [];
  let productTags: string[] = [];
  if (productMode === "hide" || productMode === "only") {
    const pickedProducts = parsePickedItems(form.products, "Product");
    const pickedCollections = parsePickedItems(form.collections, "Collection");
    products = pickedProducts ?? [];
    collections = pickedCollections ?? [];
    productTags = splitNames(form.productTags);
    if (pickedProducts === null || pickedCollections === null) {
      errors.products = "The selection could not be read. Choose the products again.";
    } else if (products.length + collections.length + productTags.length === 0) {
      errors.products = "Choose at least one product or collection, or enter a tag.";
    } else if (products.length > MAX_PICKED || collections.length > MAX_PICKED) {
      errors.products = `Choose at most ${MAX_PICKED} products and ${MAX_PICKED} collections. For more products, use a collection or a tag.`;
    }
    if (productTags.length > MAX_PICKED) {
      errors.productTags = `Enter at most ${MAX_PICKED} tags.`;
    } else if (productTags.some((tag) => tag.length > MAX_TAG_LENGTH)) {
      errors.productTags = `Each tag can be at most ${MAX_TAG_LENGTH} characters.`;
    }
  }

  const parsedLimits = parseCountryLimitRows(form.countryLimits);
  if ("error" in parsedLimits) {
    errors.countryLimits = parsedLimits.error;
  }
  const countryLimits =
    "error" in parsedLimits ? null : parsedLimits.countryLimits;

  const zipMode = form.zipMode || "all";
  let zipRule: ZipRule | null = null;
  if (zipMode === "hide" || zipMode === "only") {
    const { codes, invalid } = parseZipCodes(form.zipCodes);
    const zipCodes = joinZipCodes(codes);
    if (invalid.length > 0) {
      errors.zipCodes = `Not a valid postal code: ${describeInvalid(invalid)}. Correct or remove it. For a whole area use a prefix such as 1100*.`;
    } else if (codes.length === 0) {
      errors.zipCodes = "Enter at least one postal code.";
    } else if (zipCodes.length > MAX_ZIP_LIST_LENGTH) {
      const fitting = Math.floor(
        (MAX_ZIP_LIST_LENGTH * codes.length) / zipCodes.length,
      );
      errors.zipCodes = `The list is too long: ${codes.length} postal codes, about ${fitting} fit. Replace whole areas with a prefix such as 1100*.`;
    }
    zipRule = { zipMode, zipCodes };
  } else if (zipMode !== "all") {
    errors.zipMode = "Choose one of the options.";
  }

  const paymentMethodNames = splitNames(form.paymentMethodNames);
  if (paymentMethodNames.length > MAX_NAMES) {
    errors.paymentMethodNames = `Enter at most ${MAX_NAMES} names.`;
  } else if (paymentMethodNames.some((name) => name.length > MAX_NAME_LENGTH)) {
    errors.paymentMethodNames = `Each name can be at most ${MAX_NAME_LENGTH} characters.`;
  }

  if (
    threshold === null &&
    minimumTotal === null &&
    countryMode === "all" &&
    productMode === "all" &&
    zipMode === "all" &&
    countryLimits === null &&
    !errors.countryLimits
  ) {
    errors.rules =
      "Set at least one rule: a maximum, a minimum, a delivery country rule or a product rule.";
  }

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors };
  }

  const config: Record<string, unknown> = {};
  if (typeof threshold === "number") {
    config.threshold = threshold;
  }
  if (typeof minimumTotal === "number") {
    config.minimumTotal = minimumTotal;
  }
  config.paymentMethodNames = paymentMethodNames;
  if (countryMode === "hide" || countryMode === "only") {
    config.countryMode = countryMode;
    config.countryCodes = countryCodes;
  }

  let labels: RuleLabels | null = null;
  if (productMode === "hide" || productMode === "only") {
    config.productMode = productMode;
    config.productIds = products.map(({ id }) => id);
    config.collectionIds = collections.map(({ id }) => id);
    config.productTags = productTags;
    labels = Object.fromEntries(
      [...products, ...collections].map(({ id, title }) => [id, title]),
    );
  }

  if (new TextEncoder().encode(JSON.stringify(config)).length > MAX_CONFIG_BYTES) {
    return {
      ok: false,
      errors: {
        rules:
          "This customization is too large to run at checkout. Use a collection or a tag instead of many single products.",
      },
    };
  }

  return { ok: true, config, labels, zipRule, countryLimits };
}

function formatAmount(amount: number, currencyCode: string): string {
  return `${amount.toLocaleString("en-US")} ${currencyCode}`.trim();
}

function count(items: string[], singular: string, plural: string): string[] {
  if (items.length === 0) {
    return [];
  }
  return [`${items.length} ${items.length === 1 ? singular : plural}`];
}

// "2 products, 1 collection, tag fragile"
function describeProducts(config: RuleConfig): string {
  return [
    ...count(config.productIds, "product", "products"),
    ...count(config.collectionIds, "collection", "collections"),
    ...config.productTags.map((tag) => `tag ${tag}`),
  ].join(", ");
}

// One line for the home list, e.g.
// "Hides COD above 50,000 HUF · below 5,000 HUF · outside HU".
export function summarizeRule(
  config: RuleConfig | null,
  currencyCode: string,
  zipRule: ZipRule | null = null,
  countryLimits: CountryLimits | null = null,
): string {
  if (
    config === null ||
    (!hasRule(config) && zipRule === null && countryLimits === null)
  ) {
    return "Not configured";
  }
  const parts: string[] = [];
  if (config.threshold !== null) {
    parts.push(`above ${formatAmount(config.threshold, currencyCode)}`);
  }
  if (config.minimumTotal !== null) {
    parts.push(`below ${formatAmount(config.minimumTotal, currencyCode)}`);
  }
  for (const [country, { max, min }] of Object.entries(
    countryLimits?.limits ?? {},
  )) {
    const amounts = [
      ...(max === undefined ? [] : [`above ${formatAmount(max, currencyCode)}`]),
      ...(min === undefined ? [] : [`below ${formatAmount(min, currencyCode)}`]),
    ];
    parts.push(`${amounts.join(" or ")} in ${country}`);
  }
  if (config.countryMode === "hide") {
    parts.push(`in ${config.countryCodes.join(", ")}`);
  } else if (config.countryMode === "only") {
    parts.push(`outside ${config.countryCodes.join(", ")}`);
  }
  if (config.productMode === "hide") {
    parts.push(`if the cart contains any of: ${describeProducts(config)}`);
  } else if (config.productMode === "only") {
    parts.push(`unless the cart contains only: ${describeProducts(config)}`);
  }
  if (zipRule !== null) {
    const entries = zipRule.zipCodes.split(" ");
    const isPrefix = (entry: string) => entry.endsWith("*");
    const listed = [
      ...count(entries.filter((entry) => !isPrefix(entry)), "postal code", "postal codes"),
      ...count(entries.filter(isPrefix), "prefix", "prefixes"),
    ].join(" and ");
    parts.push(`${zipRule.zipMode === "hide" ? "in" : "outside"} ${listed}`);
  }
  return `Hides COD ${parts.join(" · ")}`;
}
