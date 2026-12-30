import { redirect } from "react-router";
import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs
} from "react-router";
import { authenticate } from "../shopify.server";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import {
  useActionData,
  useLoaderData,
  useNavigation,
  useParams,
  useSearchParams,
  useSubmit,
} from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import {
  COUNTRY_LIMITS_KEY,
  EMPTY_RULE_FORM,
  listCountryOptions,
  parseCountryLimits,
  parseRuleConfig,
  parseRuleLabels,
  parseZipRule,
  RULE_LABELS_KEY,
  ruleConfigToForm,
  validateRuleForm,
  ZIP_RULE_KEY,
} from "../rule-config.server";
import type {
  CountryLimitRow,
  PickedItem,
  RuleFormErrors,
} from "../rule-config.server";
import {
  applyPlan,
  applyPlanToLimits,
  plansUrl,
  readPlan,
} from "../plan.server";
import {
  describeInvalid,
  findShortCodes,
  parseZipCodes,
  readZipCsv,
} from "../postal-codes";

// Stable Function handle from shopify.extension.toml. On this API
// version the input accepts functionHandle only, never functionId.
const FUNCTION_HANDLE = "payment-customization";

// Same namespace/key the Function reads at checkout.
const METAFIELD_NAMESPACE = "$app:payment-customization";
const METAFIELD_KEY = "function-configuration";

// The threshold is entered in the store currency: read it so the form
// shows HUF, EUR, etc. instead of a hard-coded USD.
async function readShopCurrency(admin: {
  graphql: (query: string) => Promise<Response>;
}): Promise<string> {
  try {
    const response = await admin.graphql(
      `#graphql
        query getShopCurrency {
          shop {
            currencyCode
          }
        }`,
    );
    const responseJson = await response.json();
    return responseJson.data?.shop?.currencyCode ?? "";
  } catch {
    // Label only: never block the form on this.
    return "";
  }
}

async function readSavedProRules(
  admin: {
    graphql: (
      query: string,
      options: { variables: Record<string, unknown> },
    ) => Promise<Response>;
  },
  id: string | undefined,
) {
  const response = await admin.graphql(
    `#graphql
      query getProRules($id: ID!) {
        paymentCustomization(id: $id) {
          zipRule: metafield(namespace: "$app:payment-customization", key: "zip-rule") {
            value
          }
          countryLimits: metafield(namespace: "$app:payment-customization", key: "country-limits") {
            value
          }
        }
      }`,
    { variables: { id: `gid://shopify/PaymentCustomization/${id}` } },
  );
  const { data } = await response.json();
  const saved = data?.paymentCustomization;
  return {
    zipRule: parseZipRule(saved?.zipRule?.value),
    countryLimits: parseCountryLimits(saved?.countryLimits?.value),
  };
}

export const loader = async ({ params, request }: LoaderFunctionArgs) => {
  const { id } = params;
  const { admin, session } = await authenticate.admin(request);
  const [currencyCode, plan] = await Promise.all([
    readShopCurrency(admin),
    readPlan(admin),
  ]);
  const shared = {
    currencyCode,
    countryOptions: listCountryOptions(),
    plan,
    plansUrl: plansUrl(session.shop),
  };

  // CREATE branch: Shopify opens .../new, nothing exists yet, so we
  // return an empty form.
  if (id === "new") {
    return { title: "", ...EMPTY_RULE_FORM, ...shared };
  }

  // EDIT branch: `id` is the numeric part of the PaymentCustomization GID.
  const response = await admin.graphql(
    `#graphql
      query getPaymentCustomization($id: ID!) {
        paymentCustomization(id: $id) {
          id
          title
          metafield(namespace: "$app:payment-customization", key: "function-configuration") {
            value
          }
          labels: metafield(namespace: "$app:payment-customization", key: "rule-labels") {
            value
          }
          zipRule: metafield(namespace: "$app:payment-customization", key: "zip-rule") {
            value
          }
          countryLimits: metafield(namespace: "$app:payment-customization", key: "country-limits") {
            value
          }
        }
      }`,
    {
      variables: {
        id: `gid://shopify/PaymentCustomization/${id}`,
      },
    },
  );

  const responseJson = await response.json();
  const customization = responseJson.data?.paymentCustomization;

  // Unknown id: fall back to an empty form rather than throwing.
  if (!customization) {
    return { title: "", ...EMPTY_RULE_FORM, ...shared };
  }

  // Same defensive parse as the Function: metafield contents are not
  // trusted. Missing or malformed -> empty form, the merchant re-enters
  // the values. A threshold of 0 is legitimate and is kept.
  const config = parseRuleConfig(customization.metafield?.value);

  return {
    title: customization.title ?? "",
    ...ruleConfigToForm(
      config,
      parseRuleLabels(customization.labels?.value),
      parseZipRule(customization.zipRule?.value),
      parseCountryLimits(customization.countryLimits?.value),
    ),
    ...shared,
  };
};

export const action = async ({ params, request }: ActionFunctionArgs) => {
  const { id, functionId } = params;
  const { admin } = await authenticate.admin(request);

  const formData = await request.formData();
  const field = (name: string) => String(formData.get(name) ?? "");
  const title = field("title").trim();

  // --- Server-side validation: client input is not trusted ---
  // Maximum, minimum, country, product and postal code rule are each
  // optional, but at least one is required. 0 is a valid amount, never "empty".
  const validation = validateRuleForm({
    threshold: field("threshold"),
    minimumTotal: field("minimumTotal"),
    countryMode: field("countryMode"),
    countryCodes: field("countryCodes"),
    productMode: field("productMode"),
    products: field("products"),
    collections: field("collections"),
    productTags: field("productTags"),
    countryLimits: field("countryLimits"),
    zipMode: field("zipMode"),
    zipCodes: field("zipCodes"),
    paymentMethodNames: field("paymentMethodNames"),
  });

  const errors: RuleFormErrors & { title?: string } = validation.ok
    ? {}
    : { ...validation.errors };

  if (!title) {
    errors.title = "Title is required.";
  }

  if (!validation.ok || Object.keys(errors).length > 0) {
    return Response.json({ errors }, { status: 422 });
  }

  // Metafield type is "json", so the value must be a stringified object.
  const metafields = [
    {
      namespace: "$app:payment-customization",
      key: "function-configuration",
      type: "json",
      value: JSON.stringify(validation.config),
    },
  ];
  if (validation.labels) {
    metafields.push({
      namespace: "$app:payment-customization",
      key: RULE_LABELS_KEY,
      type: "json",
      value: JSON.stringify(validation.labels),
    });
  }

  // Pro rules: on or off according to the plan, checked here and not in the
  // browser. Without Pro they are saved switched off, so a merchant whose
  // plan ended can still save the free rules.
  const { zipRule, countryLimits } = validation;
  const [saved, plan] = await Promise.all([
    id === "new" ? null : readSavedProRules(admin, id),
    zipRule || countryLimits ? readPlan(admin) : null,
  ]);
  const saveProRule = (key: string, value: unknown) =>
    metafields.push({
      namespace: "$app:payment-customization",
      key,
      type: "json",
      value: JSON.stringify(value),
    });
  if (zipRule && plan) {
    const rule = { zipUntil: saved?.zipRule?.zipUntil, ...zipRule };
    saveProRule(ZIP_RULE_KEY, applyPlan(rule, plan));
  } else if (saved?.zipRule) {
    // Removed from the form: an empty object means "no rule".
    saveProRule(ZIP_RULE_KEY, {});
  }
  if (countryLimits && plan) {
    const rule = { until: saved?.countryLimits?.until, ...countryLimits };
    saveProRule(COUNTRY_LIMITS_KEY, applyPlanToLimits(rule, plan));
  } else if (saved?.countryLimits) {
    saveProRule(COUNTRY_LIMITS_KEY, {});
  }

  // --- CREATE: we are on .../new ---
  if (id === "new") {
    const response = await admin.graphql(
      `#graphql
        mutation createPaymentCustomization($input: PaymentCustomizationInput!) {
          paymentCustomizationCreate(paymentCustomization: $input) {
            paymentCustomization {
              id
            }
            userErrors {
              field
              message
            }
          }
        }`,
      {
        variables: {
          input: {
            functionHandle: "payment-customization",
            title,
            enabled: true,
            metafields,
          },
        },
      },
    );

    const responseJson = await response.json();
    const result = responseJson.data?.paymentCustomizationCreate;

    if (result?.userErrors?.length) {
      return Response.json({ errors: result.userErrors }, { status: 422 });
    }

    // Redirect to the edit page of the newly created customization so the
    // form and the save bar reset to a clean state. `saved=1` tells the
    // page to confirm the save (toast + review request) once.
    const newGid = result?.paymentCustomization?.id ?? "";
    const newId = newGid.split("/").pop();
    return redirect(`/app/payment-customization/${functionId}/${newId}?saved=1`);
  }

  // --- UPDATE: id is a real GID ---
  const response = await admin.graphql(
    `#graphql
      mutation updatePaymentCustomization($id: ID!, $input: PaymentCustomizationInput!) {
        paymentCustomizationUpdate(id: $id, paymentCustomization: $input) {
          paymentCustomization {
            id
          }
          userErrors {
            field
            message
          }
        }
      }`,
    {
      variables: {
        id: `gid://shopify/PaymentCustomization/${id}`,
        // No functionHandle on update: a customization's Function cannot be
        // changed after creation. Only title/enabled/metafields.
        input: {
          title,
          enabled: true,
          metafields,
        },
      },
    },
  );

  const responseJson = await response.json();
  const result = responseJson.data?.paymentCustomizationUpdate;

  if (result?.userErrors?.length) {
    return Response.json({ errors: result.userErrors }, { status: 422 });
  }

  // Update succeeded: no redirect, just a success flag.
  return Response.json({ ok: true });
};

function readRows(json: string): CountryLimitRow[] {
  try {
    return JSON.parse(json) as CountryLimitRow[];
  } catch {
    return [];
  }
}

// The form keeps the picker's selection as a JSON string, like every
// other field, so the "unsaved changes" check stays a plain comparison.
function readItems(json: string): PickedItem[] {
  try {
    return JSON.parse(json) as PickedItem[];
  } catch {
    return [];
  }
}

export default function PaymentCustomization() {
  const loaderData = useLoaderData<typeof loader>();
  const navigation = useNavigation();
  const submit = useSubmit();
  const shopify = useAppBridge();
  const params = useParams();
  const [searchParams, setSearchParams] = useSearchParams();

  const saveBarId = "payment-customization-save-bar";
  const isNew = params.id === "new";

  const [title, setTitle] = useState(loaderData.title);
  const [threshold, setThreshold] = useState(loaderData.threshold);
  const [minimumTotal, setMinimumTotal] = useState(loaderData.minimumTotal);
  const [countryMode, setCountryMode] = useState(loaderData.countryMode);
  const [countryCodes, setCountryCodes] = useState(loaderData.countryCodes);
  const [productMode, setProductMode] = useState(loaderData.productMode);
  const [products, setProducts] = useState(loaderData.products);
  const [collections, setCollections] = useState(loaderData.collections);
  const [productTags, setProductTags] = useState(loaderData.productTags);
  const [countryLimits, setCountryLimits] = useState(loaderData.countryLimits);
  const [zipMode, setZipMode] = useState(loaderData.zipMode);
  const [zipCodes, setZipCodes] = useState(loaderData.zipCodes);
  const [csvMessage, setCsvMessage] = useState("");
  const [paymentMethodNames, setPaymentMethodNames] = useState(
    loaderData.paymentMethodNames,
  );

  // The action returns one of three shapes: field errors (object),
  // Shopify userErrors (array), or { ok: true }.
  const actionData = useActionData() as
    | {
        errors?: (RuleFormErrors & { title?: string }) | { message: string }[];
        ok?: boolean;
      }
    | undefined;

  const errors = actionData?.errors;
  const fieldErrors = errors && !Array.isArray(errors) ? errors : {};
  const generalErrors = Array.isArray(errors) ? errors : [];

  const currencyLabel = loaderData.currencyCode || "store currency";

  // The form still holds and sends the codes as one string ("HU, RO"), the
  // same format the loader returns: only the way to pick them is a menu.
  const { countryOptions } = loaderData;
  const selectedCountries = countryCodes ? countryCodes.split(", ") : [];
  const countryLabel = (code: string) => {
    const option = countryOptions.find((country) => country.code === code);
    return option ? `${option.name} (${code})` : code;
  };
  // On a closed menu every key pressed changes the value ("Hu" goes
  // through Haiti), so while typing the country is added only on Enter or
  // when leaving the field. A mouse choice is added at once.
  const typingCountry = useRef(false);
  // Spread on the menu: s-select handles all these events, but its types
  // only declare change, input, focus and blur.
  const countryMenuEvents = (add: (code: string) => void) => {
    // Adds the picked country and puts the menu back on its placeholder.
    const pick = (field: { value: string }) => {
      const code = field.value;
      field.value = "";
      if (code) {
        add(code);
      }
    };
    return {
      onPointerDown: () => {
        typingCountry.current = false;
      },
      onKeyDown: (event: KeyboardEvent<HTMLElementTagNameMap["s-select"]>) => {
        typingCountry.current = event.key !== "Enter";
        if (event.key === "Enter") {
          pick(event.currentTarget);
        }
      },
      onChange: (event: { currentTarget: { value: string } }) => {
        if (!typingCountry.current) {
          pick(event.currentTarget);
        }
      },
      onBlur: (event: { currentTarget: { value: string } }) =>
        pick(event.currentTarget),
    };
  };
  const addCountry = (code: string) => {
    if (!selectedCountries.includes(code)) {
      setCountryCodes([...selectedCountries, code].join(", "));
    }
  };

  // Limits by country (Pro): one row per country, amounts as typed.
  const limitRows = readRows(countryLimits);
  const saveRows = (rows: CountryLimitRow[]) =>
    setCountryLimits(JSON.stringify(rows));
  const addLimit = (country: string) => {
    if (!limitRows.some((row) => row.country === country)) {
      saveRows([...limitRows, { country, maximum: "", minimum: "" }]);
    }
  };
  const editLimit = (country: string, change: Partial<CountryLimitRow>) =>
    saveRows(
      limitRows.map((row) =>
        row.country === country ? { ...row, ...change } : row,
      ),
    );

  const pickedItems = [
    ...readItems(products).map((item) => ({ ...item, type: "product" })),
    ...readItems(collections).map((item) => ({ ...item, type: "collection" })),
  ];

  const removePicked = (id: string) => {
    const without = (json: string) =>
      JSON.stringify(readItems(json).filter((item) => item.id !== id));
    setProducts(without);
    setCollections(without);
  };

  // Shopify's own picker. It needs read_products, an optional scope: only
  // merchants who use this rule are asked for it, the first time. Tags
  // need no permission.
  const pickItems = async (type: "product" | "collection") => {
    try {
      const { granted } = await shopify.scopes.query();
      if (!granted.includes("read_products")) {
        const answer = await shopify.scopes.request(["read_products"]);
        if (answer.result !== "granted-all") {
          shopify.toast.show("Without access to products you can still use tags");
          return;
        }
      }
      const current = readItems(type === "product" ? products : collections);
      const selection = await shopify.resourcePicker({
        type,
        action: "select",
        multiple: 100,
        selectionIds: current.map(({ id }) => ({ id })),
        ...(type === "product" ? { filter: { variants: false } } : {}),
      });
      if (!selection) {
        return; // Closed without confirming.
      }
      const picked = JSON.stringify(
        selection.map(({ id, title }): PickedItem => ({ id, title })),
      );
      if (type === "product") {
        setProducts(picked);
      } else {
        setCollections(picked);
      }
    } catch (error) {
      console.warn("[picker] failed", error);
      shopify.toast.show("Couldn't open the list. Please try again.", {
        isError: true,
      });
    }
  };

  const { plan } = loaderData;
  const hasSavedZipRule = loaderData.zipMode !== "all";
  const hasSavedLimits = loaderData.countryLimits !== "[]";
  const hasSavedProRule = hasSavedZipRule || hasSavedLimits;
  const zipList = useMemo(() => parseZipCodes(zipCodes), [zipCodes]);
  const prefixes = zipList.codes.filter((code) => code.endsWith("*")).length;
  const shortCodes = useMemo(() => findShortCodes(zipList.codes), [zipList]);

  // Adds the codes of a CSV file to the ones already in the field. The file
  // is read in the browser and never uploaded.
  const importCsv = async (field: { files: readonly File[]; value: string | null }) => {
    const file = field.files[0];
    if (!file) {
      return;
    }
    const list = readZipCsv(await file.text());
    field.value = ""; // So the same file can be chosen again.
    if (list === null) {
      setCsvMessage(
        `${file.name}: it isn't clear which column has the postal codes. Title it "Postal code" or keep only that column.`,
      );
      return;
    }
    const known = new Set(zipList.codes);
    const added = list.codes.filter((code) => !known.has(code));
    setZipCodes(
      [...zipList.codes, ...added, ...zipList.invalid].join(", "),
    );
    const read = `${file.name}: ${list.codes.length} read, ${added.length} added`;
    setCsvMessage(
      list.invalid.length === 0
        ? `${read}.`
        : `${read}, ${list.invalid.length} skipped (${describeInvalid(list.invalid)}).`,
    );
  };

  const isSaving =
    navigation.state === "submitting" || navigation.state === "loading";

  const isDirty =
    title !== loaderData.title ||
    threshold !== loaderData.threshold ||
    minimumTotal !== loaderData.minimumTotal ||
    countryMode !== loaderData.countryMode ||
    countryCodes !== loaderData.countryCodes ||
    productMode !== loaderData.productMode ||
    products !== loaderData.products ||
    collections !== loaderData.collections ||
    productTags !== loaderData.productTags ||
    countryLimits !== loaderData.countryLimits ||
    zipMode !== loaderData.zipMode ||
    zipCodes !== loaderData.zipCodes ||
    paymentMethodNames !== loaderData.paymentMethodNames;

  // Loaders revalidate after a save: realign local state with the
  // server's canonical values (covers create-redirect and update).
  useEffect(() => {
    setTitle(loaderData.title);
    setThreshold(loaderData.threshold);
    setMinimumTotal(loaderData.minimumTotal);
    setCountryMode(loaderData.countryMode);
    setCountryCodes(loaderData.countryCodes);
    setProductMode(loaderData.productMode);
    setProducts(loaderData.products);
    setCollections(loaderData.collections);
    setProductTags(loaderData.productTags);
    setCountryLimits(loaderData.countryLimits);
    setZipMode(loaderData.zipMode);
    setZipCodes(loaderData.zipCodes);
    setCsvMessage("");
    setPaymentMethodNames(loaderData.paymentMethodNames);
  }, [loaderData]);

  useEffect(() => {
    if (isDirty) {
      shopify.saveBar.show(saveBarId);
    } else {
      shopify.saveBar.hide(saveBarId);
    }
  }, [isDirty, shopify]);

  // Shopify's native review modal (App Bridge Reviews API). Asked only
  // after a successful save, i.e. at the end of a completed task, never
  // on page load or from a button. Shopify decides whether it actually
  // shows (cooldowns, recently installed stores, already reviewed...),
  // so a declined request is normal and is only logged.
  const reviewRequested = useRef(false);
  const requestReview = useCallback(() => {
    if (reviewRequested.current || !shopify.reviews?.request) {
      return;
    }
    reviewRequested.current = true;
    // Let the "Configuration saved" toast appear first.
    window.setTimeout(async () => {
      try {
        const result = await shopify.reviews.request();
        if (!result.success) {
          console.info(`[reviews] modal not shown: ${result.code}`);
        }
      } catch (error) {
        console.warn("[reviews] request failed", error);
      }
    }, 1500);
  }, [shopify]);

  // Update succeeded. Depends on actionData itself, not actionData?.ok,
  // so the toast also shows on the second and later saves.
  useEffect(() => {
    if (actionData?.ok) {
      shopify.toast.show("Configuration saved");
      requestReview();
    }
  }, [actionData, shopify, requestReview]);

  // Create succeeded: the action redirected here with ?saved=1. Confirm
  // once, then drop only that parameter (the embedded app keeps others).
  useEffect(() => {
    if (searchParams.get("saved") !== "1") {
      return;
    }
    shopify.toast.show("Configuration saved");
    requestReview();
    const next = new URLSearchParams(searchParams);
    next.delete("saved");
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams, shopify, requestReview]);

  const handleSave = () => {
    submit(
      {
        title,
        threshold,
        minimumTotal,
        countryMode,
        countryCodes,
        productMode,
        products,
        collections,
        productTags,
        countryLimits,
        zipMode,
        zipCodes,
        paymentMethodNames,
      },
      { method: "POST" },
    );
  };

  const handleDiscard = () => {
    setTitle(loaderData.title);
    setThreshold(loaderData.threshold);
    setMinimumTotal(loaderData.minimumTotal);
    setCountryMode(loaderData.countryMode);
    setCountryCodes(loaderData.countryCodes);
    setProductMode(loaderData.productMode);
    setProducts(loaderData.products);
    setCollections(loaderData.collections);
    setProductTags(loaderData.productTags);
    setCountryLimits(loaderData.countryLimits);
    setZipMode(loaderData.zipMode);
    setZipCodes(loaderData.zipCodes);
    setCsvMessage("");
    setPaymentMethodNames(loaderData.paymentMethodNames);
    shopify.saveBar.hide(saveBarId);
  };

  return (
    <s-page heading={isNew ? "Create payment customization" : "Edit payment customization"}>
      <ui-save-bar id={saveBarId}>
        <button
          variant="primary"
          onClick={handleSave}
          {...(isSaving ? { disabled: true } : {})}
        >
          {isSaving ? "Saving…" : "Save"}
        </button>
        <button onClick={handleDiscard}>Discard</button>
      </ui-save-bar>

      <s-section heading="Configuration">
        <s-stack direction="block" gap="base">
          {generalErrors.length > 0 && (
            <s-banner tone="critical" heading="Couldn't save">
              {generalErrors.map((e, i) => (
                <s-paragraph key={i}>{e.message}</s-paragraph>
              ))}
            </s-banner>
          )}

          {fieldErrors.rules && (
            <s-banner tone="critical" heading="Couldn't save">
              <s-paragraph>{fieldErrors.rules}</s-paragraph>
            </s-banner>
          )}

          <s-text-field
            label="Title"
            details="Shown in Settings → Payments. Only you (the merchant) see it."
            value={title}
            error={fieldErrors.title}
            onInput={(event) => setTitle(event.currentTarget.value)}
          />

          <s-number-field
            label={`Maximum cart total (${currencyLabel})`}
            details="Above this amount, Cash on Delivery is hidden at checkout. Leave empty for no maximum. Amounts are in your store currency: buyers paying in another currency are converted automatically."
            value={threshold}
            min={0}
            inputMode="decimal"
            error={fieldErrors.threshold}
            onInput={(event) => setThreshold(event.currentTarget.value)}
          />

          <s-number-field
            label={`Minimum cart total (${currencyLabel})`}
            details="Below this amount, Cash on Delivery is hidden at checkout. Leave empty for no minimum."
            value={minimumTotal}
            min={0}
            inputMode="decimal"
            error={fieldErrors.minimumTotal}
            onInput={(event) => setMinimumTotal(event.currentTarget.value)}
          />

          <s-select
            label="Delivery country"
            details="Uses the delivery address entered at checkout. While the address is not known, this rule hides nothing."
            value={countryMode}
            error={fieldErrors.countryMode}
            onChange={(event) => setCountryMode(event.currentTarget.value)}
          >
            <s-option value="all">All countries (no country rule)</s-option>
            <s-option value="hide">Hide Cash on Delivery in these countries</s-option>
            <s-option value="only">Offer Cash on Delivery only in these countries</s-option>
          </s-select>

          {countryMode !== "all" && (
            <s-select
              label="Countries"
              placeholder="Select a country to add"
              details="Select a country to add it to the list. Repeat to add more."
              value=""
              error={fieldErrors.countryCodes}
              {...countryMenuEvents(addCountry)}
            >
              {countryOptions
                .filter(({ code }) => !selectedCountries.includes(code))
                .map(({ code }) => (
                  <s-option key={code} value={code}>
                    {countryLabel(code)}
                  </s-option>
                ))}
            </s-select>
          )}

          {countryMode !== "all" && selectedCountries.length > 0 && (
            <s-stack direction="inline" gap="small-200">
              {selectedCountries.map((code) => (
                <s-clickable-chip
                  key={code}
                  removable
                  accessibilityLabel={`Remove ${countryLabel(code)}`}
                  onRemove={() =>
                    setCountryCodes(
                      selectedCountries
                        .filter((selected) => selected !== code)
                        .join(", "),
                    )
                  }
                >
                  {countryLabel(code)}
                </s-clickable-chip>
              ))}
            </s-stack>
          )}

          <s-select
            label="Products"
            details="Choose products, collections or product tags. A product counts as listed if it matches any of them."
            value={productMode}
            error={fieldErrors.productMode}
            onChange={(event) => setProductMode(event.currentTarget.value)}
          >
            <s-option value="all">All products (no product rule)</s-option>
            <s-option value="hide">
              Hide Cash on Delivery if the cart contains a listed product
            </s-option>
            <s-option value="only">
              Offer Cash on Delivery only if every product is listed
            </s-option>
          </s-select>

          {productMode !== "all" && (
            <s-stack direction="block" gap="base">
              {fieldErrors.products && (
                <s-banner tone="critical" heading="Couldn't save">
                  <s-paragraph>{fieldErrors.products}</s-paragraph>
                </s-banner>
              )}
              <s-stack direction="inline" gap="small-200">
                <s-button onClick={() => pickItems("product")}>
                  Choose products
                </s-button>
                <s-button onClick={() => pickItems("collection")}>
                  Choose collections
                </s-button>
              </s-stack>
              {pickedItems.length > 0 && (
                <s-stack direction="inline" gap="small-200">
                  {pickedItems.map(({ id, title, type }) => {
                    const label =
                      type === "collection" ? `${title} (collection)` : title;
                    return (
                      <s-clickable-chip
                        key={id}
                        removable
                        accessibilityLabel={`Remove ${label}`}
                        onRemove={() => removePicked(id)}
                      >
                        {label}
                      </s-clickable-chip>
                    );
                  })}
                </s-stack>
              )}
              <s-text-field
                label="Product tags"
                details="Separate tags with commas, e.g. fragile, made-to-order."
                value={productTags}
                error={fieldErrors.productTags}
                onInput={(event) => setProductTags(event.currentTarget.value)}
              />
            </s-stack>
          )}

          <s-text-field
            label="Other Cash on Delivery names (optional)"
            details="Cash on Delivery is recognised automatically, including common translations such as Utánvét, Contrassegno and Nachnahme. If your method has a different name, enter it here. Separate names with commas."
            value={paymentMethodNames}
            error={fieldErrors.paymentMethodNames}
            onInput={(event) => setPaymentMethodNames(event.currentTarget.value)}
          />
        </s-stack>
      </s-section>

      {(plan.status !== "off" || hasSavedProRule) && (
        <s-section heading="Pro plan">
          <s-stack direction="block" gap="base">
            {plan.status === "free" && hasSavedProRule && (
              <s-banner tone="warning" heading="These rules are off">
                <s-paragraph>
                  They need the Pro plan, which is not active. They are saved,
                  and the other rules keep working.
                </s-paragraph>
              </s-banner>
            )}

            {plan.status === "free" && (
              <s-stack direction="block" gap="base">
                <s-paragraph>
                  Set a different maximum and minimum for each country, and hide
                  Cash on Delivery in the postal codes you choose, or offer it
                  only there. All the other rules are free and stay free.
                </s-paragraph>
                <s-button href={loaderData.plansUrl} target="_top">
                  See plans
                </s-button>
              </s-stack>
            )}

            {plan.status === "unknown" && (
              <s-paragraph>
                Your plan could not be checked right now. Reload the page to try
                again.
              </s-paragraph>
            )}

            {(plan.status === "pro" || hasSavedLimits) && (
              <s-stack direction="block" gap="base">
                <s-heading>Limits by country</s-heading>
                <s-paragraph>
                  {`The countries you add here use their own maximum and minimum instead of the general ones above. Leave an amount empty for no limit. Amounts are in your store currency (${currencyLabel}).`}
                </s-paragraph>
                {fieldErrors.countryLimits && (
                  <s-banner tone="critical" heading="Couldn't save">
                    <s-paragraph>{fieldErrors.countryLimits}</s-paragraph>
                  </s-banner>
                )}
                {limitRows.map(({ country, maximum, minimum }) => (
                  <s-grid
                    key={country}
                    gridTemplateColumns="1fr 1fr auto"
                    gap="base"
                    alignItems="end"
                  >
                    <s-number-field
                      label={`${countryLabel(country)}: maximum`}
                      value={maximum}
                      min={0}
                      inputMode="decimal"
                      onInput={(event) =>
                        editLimit(country, { maximum: event.currentTarget.value })
                      }
                    />
                    <s-number-field
                      label={`${countryLabel(country)}: minimum`}
                      value={minimum}
                      min={0}
                      inputMode="decimal"
                      onInput={(event) =>
                        editLimit(country, { minimum: event.currentTarget.value })
                      }
                    />
                    <s-button
                      accessibilityLabel={`Remove ${countryLabel(country)}`}
                      onClick={() =>
                        saveRows(
                          limitRows.filter((row) => row.country !== country),
                        )
                      }
                    >
                      Remove
                    </s-button>
                  </s-grid>
                ))}
                <s-select
                  label="Add a country"
                  placeholder="Select a country to add"
                  value=""
                  {...countryMenuEvents(addLimit)}
                >
                  {countryOptions
                    .filter(
                      ({ code }) =>
                        !limitRows.some(({ country }) => country === code),
                    )
                    .map(({ code }) => (
                      <s-option key={code} value={code}>
                        {countryLabel(code)}
                      </s-option>
                    ))}
                </s-select>
              </s-stack>
            )}

            {(plan.status === "pro" || hasSavedZipRule) && (
              <s-select
                label="Postal codes"
                details="Uses the delivery address entered at checkout. While the postal code is not known, this rule hides nothing."
                value={zipMode}
                error={fieldErrors.zipMode}
                onChange={(event) => setZipMode(event.currentTarget.value)}
              >
                <s-option value="all">All postal codes (no postal code rule)</s-option>
                <s-option value="hide">
                  Hide Cash on Delivery in these postal codes
                </s-option>
                <s-option value="only">
                  Offer Cash on Delivery only in these postal codes
                </s-option>
              </s-select>
            )}

            {zipMode !== "all" && (
              <s-stack direction="block" gap="base">
                <s-text-area
                  label="Postal code list"
                  details="Separate codes with commas or new lines. Use a prefix for a whole area: 1100* covers every code that starts with 1100. Keep the zeros at the start: 00184, not 184. Excel may remove them. About 1,400 six-digit codes fit."
                  rows={8}
                  value={zipCodes}
                  error={fieldErrors.zipCodes}
                  onInput={(event) => setZipCodes(event.currentTarget.value)}
                />
                <s-paragraph>
                  {`Postal codes: ${zipList.codes.length - prefixes}. Prefixes: ${prefixes}.`}
                  {zipList.invalid.length > 0 &&
                    ` Not valid: ${zipList.invalid.length} (${describeInvalid(zipList.invalid)}).`}
                </s-paragraph>
                {shortCodes.length > 0 && (
                  <s-banner tone="warning" heading="Some codes may be missing a zero">
                    <s-paragraph>
                      {`Fewer digits than the others: ${shortCodes.length} (${describeInvalid(shortCodes)}). If these codes start with 0, add it back: Excel often removes it. If they are correct, ignore this message.`}
                    </s-paragraph>
                  </s-banner>
                )}
                <s-drop-zone
                  label="Add from a CSV file"
                  accept=".csv,.txt"
                  onChange={(event) => importCsv(event.currentTarget)}
                />
                {csvMessage && <s-paragraph>{csvMessage}</s-paragraph>}
              </s-stack>
            )}
          </s-stack>
        </s-section>
      )}
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};