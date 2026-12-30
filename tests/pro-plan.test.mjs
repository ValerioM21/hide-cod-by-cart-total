// Logic of the Pro plan: postal codes, CSV, plan status, and the whole path
// from the form to the Function. Run with: npm test
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import {
  findShortCodes,
  joinZipCodes,
  MAX_ZIP_LIST_LENGTH,
  parseZipCodes,
  readZipCsv,
} from "../app/postal-codes.ts";
import {
  EMPTY_RULE_FORM,
  MAX_COUNTRY_LIMITS,
  parseCountryLimits,
  parseRuleConfig,
  parseZipRule,
  ruleConfigToForm,
  summarizeRule,
  validateRuleForm,
} from "../app/rule-config.server.ts";
import {
  applyPlan,
  applyPlanToLimits,
  planFromSubscription,
  plansUrl,
  readPlan,
  syncProRules,
} from "../app/plan.server.ts";
import { cartPaymentMethodsTransformRun } from "../extensions/payment-customization/src/cart_payment_methods_transform_run.ts";

const PRO = { status: "pro", until: null };
const FREE = { status: "free" };

// Is COD hidden at checkout, for a rule saved from this form?
function hidesCod({
  form,
  zip = "",
  country = "IN",
  plan = PRO,
  date = "2026-12-27",
  total = "100",
  rate = "1.0",
}) {
  const saved = validateRuleForm({ ...EMPTY_RULE_FORM, ...form });
  assert.ok(saved.ok, JSON.stringify(saved.errors));
  const zips = Array.isArray(zip) ? zip : [zip];
  const { operations } = cartPaymentMethodsTransformRun({
    cart: {
      cost: { totalAmount: { amount: total } },
      lines: [],
      deliveryGroups: zips.map((value) => ({
        deliveryAddress: value === undefined ? null : { countryCode: country, zip: value },
      })),
    },
    shop: { localTime: { date } },
    presentmentCurrencyRate: rate,
    paymentMethods: [
      { id: "card", name: "Credit card" },
      { id: "cod", name: "Cash on Delivery (COD)" },
    ],
    paymentCustomization: {
      metafield: { value: JSON.stringify(saved.config) },
      zipRule: saved.zipRule && {
        value: JSON.stringify(applyPlan(saved.zipRule, plan)),
      },
      countryLimits: saved.countryLimits && {
        value: JSON.stringify(applyPlanToLimits(saved.countryLimits, plan)),
      },
    },
  });
  return operations.length === 1;
}

test("reads codes separated by commas, new lines, tabs or semicolons", () => {
  assert.deepEqual(parseZipCodes("110001, 110002\n400001;400002\t560001,,"), {
    codes: ["110001", "110002", "400001", "400002", "560001"],
    invalid: [],
  });
});

test("ignores spaces, hyphens and case; drops duplicates", () => {
  const { codes, invalid } = parseZipCodes(
    "110 001, 110001, sw1a 1aa, 00-950, 01310-100, 1100 *, 10001-1234",
  );
  assert.deepEqual(codes, ["110001", "SW1A1AA", "00950", "01310100", "1100*", "10001"]);
  assert.deepEqual(invalid, []);
});

test("complete numbers separated only by spaces are separate codes", () => {
  assert.deepEqual(parseZipCodes("00100 00184 4000*").codes, ["00100", "00184", "4000*"]);
});

test("zeros at the start are kept, from the form to the checkout", () => {
  const form = { zipMode: "hide", zipCodes: "00184, 07100, 09*" };
  assert.equal(hidesCod({ form, zip: "00184" }), true);
  assert.equal(hidesCod({ form, zip: "07100" }), true);
  assert.equal(hidesCod({ form, zip: "09124" }), true);
  assert.equal(hidesCod({ form, zip: "00185" }), false);
});

test("points out the codes that may have lost their zeros", () => {
  const { codes } = readZipCsv("CAP\r\n184\r\n7100\r\n20121\r\n");
  assert.deepEqual(findShortCodes(codes), ["184", "7100"]);
  assert.deepEqual(findShortCodes(["00184", "07100", "20121"]), []);
  // Prefixes and codes with letters have no fixed length to compare.
  assert.deepEqual(findShortCodes(["110001", "11*", "SW1A1AA"]), []);
  assert.deepEqual(findShortCodes([]), []);
});

test("refuses what is not a postal code, ranges included", () => {
  const text = "Pincode, *, 11*01, 1100**, 12, 110001-110096, 1010-1090, 1.1E+05";
  const { codes, invalid } = parseZipCodes(text);
  assert.deepEqual(codes, []);
  assert.equal(invalid.length, 8);
});

test("CSV: one column, with or without a title", () => {
  assert.deepEqual(readZipCsv("110001\r\n110002\r\n").codes, ["110001", "110002"]);
  assert.deepEqual(readZipCsv("\uFEFFPincode\n110001\n"), { codes: ["110001"], invalid: [] });
  assert.deepEqual(readZipCsv("Area\n110001\n"), { codes: ["110001"], invalid: ["Area"] });
});

test("CSV: with several columns reads only the postal code one", () => {
  const file =
    'City;Delivery Pincode;Phone;COD\n"New Delhi; Central";110001;9876543210;Y\nMumbai;400001;9876500000;N\nPune;n/a;1;N\n';
  assert.deepEqual(readZipCsv(file), { codes: ["110001", "400001"], invalid: ["n/a"] });
  assert.deepEqual(readZipCsv("city,postal_code\nBudapest,1011\n").codes, ["1011"]);
});

test("CSV: a 'Shipping' column is not taken for a PIN column", () => {
  assert.deepEqual(readZipCsv("Shipping,Zip Code\n4500,10001\n").codes, ["10001"]);
});

test("CSV: does not guess when the column is not clear", () => {
  assert.equal(readZipCsv("110001,Delhi\n400001,Mumbai\n"), null);
  assert.deepEqual(readZipCsv("110001,110002,110003").codes.length, 3);
});

test("hides COD in the listed codes and prefixes", () => {
  const form = { zipMode: "hide", zipCodes: "400001, 1100*, 110001, 560 001, SW1A*" };
  assert.equal(hidesCod({ form, zip: "400001" }), true);
  assert.equal(hidesCod({ form, zip: "560-001" }), true);
  assert.equal(hidesCod({ form, zip: "110 096" }), true);
  assert.equal(hidesCod({ form, zip: "sw1a 2aa" }), true);
  assert.equal(hidesCod({ form, zip: "400002" }), false);
  assert.equal(hidesCod({ form, zip: "4000" }), false);
  assert.equal(hidesCod({ form, zip: "11009" }), true);
  assert.equal(hidesCod({ form, zip: "110" }), false);
});

test("offers COD only in the listed codes", () => {
  const form = { zipMode: "only", zipCodes: "110001, 4000*" };
  assert.equal(hidesCod({ form, zip: "110001" }), false);
  assert.equal(hidesCod({ form, zip: "400099" }), false);
  assert.equal(hidesCod({ form, zip: "560001" }), true);
  assert.equal(hidesCod({ form, zip: ["110001", "560001"] }), true);
});

test("a missing postal code never hides COD", () => {
  for (const zipMode of ["hide", "only"]) {
    for (const zip of [undefined, null, "", "  "]) {
      assert.equal(hidesCod({ form: { zipMode, zipCodes: "110001" }, zip }), false);
    }
  }
});

test("the search finds the same codes as a plain comparison", () => {
  let seed = 1;
  const random = (n) => (seed = (seed * 16807) % 2147483647) % n;
  for (let round = 0; round < 300; round++) {
    const codes = Array.from({ length: 1 + random(40) }, () => {
      const code = String(1000 + random(900));
      return random(4) === 0 ? `${code.slice(0, 1 + random(3))}*` : code;
    });
    for (let i = 0; i < 20; i++) {
      const zip = String(1000 + random(900));
      const expected = codes.some((code) =>
        code.endsWith("*") ? zip.startsWith(code.slice(0, -1)) : zip === code,
      );
      const form = { zipMode: "hide", zipCodes: codes.join(",") };
      assert.equal(hidesCod({ form, zip }), expected, `${zip} in ${codes}`);
    }
  }
});

test("without Pro only the postal code rule is off", () => {
  const form = { threshold: "500", zipMode: "hide", zipCodes: "110001" };
  assert.equal(hidesCod({ form, zip: "110001", plan: FREE }), false);
  assert.equal(hidesCod({ form, zip: "110001", plan: FREE, total: "501" }), true);
});

test("a cancelled plan works until the last paid day", () => {
  const form = { zipMode: "hide", zipCodes: "110001" };
  const plan = { status: "pro", until: "2027-01-15" };
  assert.equal(hidesCod({ form, zip: "110001", plan, date: "2027-01-15" }), true);
  assert.equal(hidesCod({ form, zip: "110001", plan, date: "2027-01-16" }), false);
});

const limits = (...rows) =>
  JSON.stringify(
    rows.map(([country, maximum = "", minimum = ""]) => ({ country, maximum, minimum })),
  );

test("a country with its own limits ignores the general ones", () => {
  const form = {
    threshold: "100",
    minimumTotal: "10",
    countryLimits: limits(["HU", "500", "50"], ["RO", "", "5"]),
  };
  const hidden = (country, total) => hidesCod({ form, country, total });
  assert.equal(hidden("HU", "500"), false); // the exact limit keeps COD
  assert.equal(hidden("HU", "500.01"), true);
  assert.equal(hidden("HU", "49.99"), true);
  assert.equal(hidden("RO", "9999"), false); // no maximum for Romania
  assert.equal(hidden("RO", "4.99"), true);
  assert.equal(hidden("SK", "101"), true); // not listed: general limits
  assert.equal(hidden("SK", "9"), true);
  assert.equal(hidden("SK", "50"), false);
});

test("limits by country alone, in the buyer's currency", () => {
  const form = { countryLimits: limits(["HU", "100"]) };
  assert.equal(hidesCod({ form, country: "HU", total: "39000", rate: "400" }), false);
  assert.equal(hidesCod({ form, country: "HU", total: "41000", rate: "400" }), true);
  assert.equal(hidesCod({ form, country: "RO", total: "41000" }), false);
  assert.equal(hidesCod({ form, country: null, total: "41000" }), false);
});

test("when Pro ends the listed countries go back to the general limits", () => {
  const form = { threshold: "100", countryLimits: limits(["HU", "500"]) };
  assert.equal(hidesCod({ form, country: "HU", total: "300" }), false);
  assert.equal(hidesCod({ form, country: "HU", total: "300", plan: FREE }), true);
  const plan = { status: "pro", until: "2027-01-15" };
  assert.equal(hidesCod({ form, country: "HU", total: "300", plan, date: "2027-01-15" }), false);
  assert.equal(hidesCod({ form, country: "HU", total: "300", plan, date: "2027-01-16" }), true);
});

test("limits by country: form validation", () => {
  const error = (value) =>
    validateRuleForm({ ...EMPTY_RULE_FORM, countryLimits: value }).errors.countryLimits;
  assert.match(error(limits(["HU"])), /^Hungary: enter a maximum or a minimum/);
  assert.match(error(limits(["HU", "-1"])), /^Hungary: enter amounts/);
  assert.match(error(limits(["HU", "x"])), /^Hungary: enter amounts/);
  assert.match(error(limits(["HU", "5", "5"])), /^Hungary: the minimum/);
  for (const value of [limits(["UK", "5"]), limits(["HU", "5"], ["HU", "6"]), "{bad", "{}", "[1]"]) {
    assert.match(error(value), /could not be read/);
  }
  const many = Array.from({ length: MAX_COUNTRY_LIMITS + 1 }, () => ["HU", "5"]);
  assert.match(error(limits(...many)), /at most 100/);
  // Only one message for one problem.
  const { errors } = validateRuleForm({ ...EMPTY_RULE_FORM, countryLimits: limits(["HU"]) });
  assert.deepEqual(Object.keys(errors), ["countryLimits"]);
});

test("saved limits open in the form and save the same", () => {
  const saved = { limits: { HU: { max: 50000, min: 0 }, RO: { min: 20.5 } } };
  const form = ruleConfigToForm(parseRuleConfig("{}"), {}, null, saved);
  assert.equal(form.countryLimits, limits(["HU", "50000", "0"], ["RO", "", "20.5"]));
  assert.deepEqual(validateRuleForm(form).countryLimits, saved);
  assert.equal(
    summarizeRule(parseRuleConfig('{"threshold":100}'), "HUF", null, saved),
    "Hides COD above 100 HUF · above 50,000 HUF or below 0 HUF in HU · below 20.5 HUF in RO",
  );
  for (const value of [null, "", "{}", "null", "[]", "{bad", '{"limits":{"HU":{}}}', '{"limits":{"HU":null}}']) {
    assert.equal(parseCountryLimits(value), null);
  }
});

test("the most limits accepted fit in a metafield", () => {
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  const rule = { limits: {} };
  for (let i = 0; i < MAX_COUNTRY_LIMITS; i++) {
    rule.limits[letters[Math.floor(i / 26)] + letters[i % 26]] = { max: 999999999.99, min: 999999998.99 };
  }
  assert.ok(JSON.stringify(applyPlanToLimits(rule, FREE)).length <= 10_000);
});

test("the free rules are saved exactly as before", () => {
  const form = { ...EMPTY_RULE_FORM, threshold: "100", paymentMethodNames: "Utánvét" };
  const saved = validateRuleForm(form);
  assert.equal(JSON.stringify(saved.config), '{"threshold":100,"paymentMethodNames":["Utánvét"]}');
  assert.equal(saved.zipRule, null);
  // A form without the postal code fields, as today's page sends it.
  delete form.zipMode;
  delete form.zipCodes;
  delete form.countryLimits;
  assert.deepEqual(validateRuleForm(form), saved);
});

test("form validation", () => {
  const errors = (form) => validateRuleForm({ ...EMPTY_RULE_FORM, ...form }).errors;
  assert.ok(errors({}).rules);
  assert.ok(errors({ zipMode: "hide" }).zipCodes);
  assert.match(errors({ zipMode: "hide", zipCodes: "110001, abc" }).zipCodes, /abc/);
  assert.ok(errors({ zipMode: "x", zipCodes: "110001" }).zipMode);
});

test("the longest accepted list fits in a metafield", () => {
  const list = (n) => Array.from({ length: n }, (_, i) => 100000 + i).join(",");
  const saved = validateRuleForm({ ...EMPTY_RULE_FORM, zipMode: "hide", zipCodes: list(1414) });
  assert.ok(saved.ok);
  const stored = JSON.stringify(applyPlan(saved.zipRule, FREE));
  assert.ok(saved.zipRule.zipCodes.length <= MAX_ZIP_LIST_LENGTH);
  assert.ok(new TextEncoder().encode(stored).length <= 10_000);
  const tooLong = validateRuleForm({ ...EMPTY_RULE_FORM, zipMode: "hide", zipCodes: list(1415) });
  assert.match(tooLong.errors.zipCodes, /too long/);
});

test("a saved rule opens in the form and saves the same", () => {
  const zipRule = { zipMode: "only", zipCodes: joinZipCodes(["400001", "1100*"]) };
  const form = ruleConfigToForm(parseRuleConfig("{}"), {}, zipRule);
  assert.equal(form.zipCodes, "1100*, 400001");
  assert.deepEqual(validateRuleForm(form).zipRule, zipRule);
  assert.equal(
    summarizeRule(parseRuleConfig('{"threshold":100}'), "INR", zipRule),
    "Hides COD above 100 INR · outside 1 postal code and 1 prefix",
  );
  for (const value of [null, "", "{}", "null", "[]", "{bad", '{"zipMode":"hide"}']) {
    assert.equal(parseZipRule(value), null);
  }
});

test("reads the plan from the subscription", () => {
  const active = {
    cancelAtEndOfCycle: false,
    trialEndsAt: null,
    currentBillingCycle: { endTime: "2027-01-15T10:00:00Z" },
    items: [{ handle: "pro" }],
    pendingUpdate: null,
  };
  const plan = (changes) => planFromSubscription({ ...active, ...changes }, "pro");
  assert.deepEqual(plan({}), PRO);
  assert.deepEqual(plan({ cancelAtEndOfCycle: true }), { status: "pro", until: "2027-01-15" });
  assert.deepEqual(plan({ pendingUpdate: { items: [{ handle: "free" }] } }), {
    status: "pro",
    until: "2027-01-15",
  });
  assert.deepEqual(plan({ pendingUpdate: { items: [{ handle: "pro" }] } }), PRO);
  assert.deepEqual(plan({ items: [{ handle: "free" }] }), FREE);
  assert.deepEqual(planFromSubscription(null, "pro"), FREE);
  assert.equal(
    plansUrl("valerio-dev-01.myshopify.com"),
    "https://admin.shopify.com/store/valerio-dev-01/charges/hide-cod-by-cart-total/pricing_plans",
  );
});

// --- Partner API and Admin API, both replaced by fakes ---

const realFetch = globalThis.fetch;
const realConsoleError = console.error;
beforeEach(() => {
  process.env.SHOPIFY_PARTNER_ID = "1";
  process.env.SHOPIFY_PARTNER_API_TOKEN = "test";
  console.error = () => {};
});
afterEach(() => {
  globalThis.fetch = realFetch;
  console.error = realConsoleError;
});

function fakeAdmin(calls = []) {
  return {
    graphql: async (query, options) => {
      calls.push({ query, variables: options?.variables });
      return Response.json({
        data: {
          shop: { id: "gid://shopify/Shop/2" },
          currentAppInstallation: { app: { id: "gid://shopify/App/3" } },
          metafieldsSet: { userErrors: [] },
        },
      });
    },
  };
}

test("asks Shopify for the plan of this store", async () => {
  let sent;
  globalThis.fetch = async (url, options) => {
    sent = { url, ...JSON.parse(options.body) };
    return Response.json({ data: { activeSubscription: null } });
  };
  assert.deepEqual(await readPlan(fakeAdmin()), FREE);
  assert.match(sent.url, /^https:\/\/partners\.shopify\.com\/1\/api\//);
  assert.deepEqual(sent.variables, {
    appId: "gid://shopify/App/3",
    shopId: "gid://shopify/Shop/2",
  });
});

test("an error is never read as 'no plan'", async () => {
  const answers = [
    async () => Response.json({ errors: [{ message: "x" }] }),
    async () =>
      Response.json({ data: { activeSubscription: null }, errors: [{ message: "x" }] }),
    async () => Response.json({ errors: "Unauthorized" }, { status: 401 }),
    async () => new Response("<html>", { status: 502 }),
    async () => {
      throw new Error("timeout");
    },
  ];
  for (const answer of answers) {
    globalThis.fetch = answer;
    assert.deepEqual(await readPlan(fakeAdmin()), { status: "unknown" });
  }
});

test("without the token Pro does not exist and nothing is called", async () => {
  delete process.env.SHOPIFY_PARTNER_API_TOKEN;
  const calls = [];
  assert.deepEqual(await readPlan(fakeAdmin(calls)), { status: "off" });
  assert.equal(calls.length, 0);
});

test("a plan change touches only the postal code rules that need it", async () => {
  const on = '{"zipMode":"hide","zipCodes":"110001"}';
  const off = '{"zipMode":"hide","zipCodes":"110001","zipUntil":"1970-01-01"}';
  const nodes = [
    { id: "a", zipRule: { value: on } },
    { id: "b", zipRule: { value: off } },
    { id: "c", zipRule: null },
    { id: "d", zipRule: { value: "{}" } },
  ];
  const changed = async (plan) => {
    const calls = [];
    assert.equal(await syncProRules(fakeAdmin(calls), plan, nodes), true);
    return calls.flatMap(({ variables }) => variables.metafields);
  };
  const ended = await changed(FREE);
  assert.deepEqual(ended.map(({ ownerId, key, value }) => [ownerId, key, value]), [
    ["a", "zip-rule", off],
  ]);
  const back = await changed(PRO);
  assert.deepEqual(back.map(({ ownerId, value }) => [ownerId, value]), [["b", on]]);
  assert.deepEqual(await changed({ status: "unknown" }), []);
  assert.deepEqual(await changed({ status: "off" }), []);
});

test("a plan change switches the limits by country too", async () => {
  const on = '{"limits":{"HU":{"max":500}}}';
  const off = '{"limits":{"HU":{"max":500}},"until":"1970-01-01"}';
  const zipOn = '{"zipMode":"hide","zipCodes":"110001"}';
  const nodes = [
    { id: "a", countryLimits: { value: on }, zipRule: { value: zipOn } },
    { id: "b", countryLimits: { value: off } },
    { id: "c", countryLimits: { value: "{}" } },
  ];
  const calls = [];
  await syncProRules(fakeAdmin(calls), FREE, nodes);
  await syncProRules(fakeAdmin(calls), PRO, nodes);
  assert.deepEqual(
    calls.map(({ variables }) =>
      variables.metafields.map(({ ownerId, key, value }) => [ownerId, key, value]),
    ),
    [
      [
        ["a", "zip-rule", '{"zipMode":"hide","zipCodes":"110001","zipUntil":"1970-01-01"}'],
        ["a", "country-limits", off],
      ],
      [["b", "country-limits", on]],
    ],
  );
});
