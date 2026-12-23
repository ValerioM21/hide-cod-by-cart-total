import { redirect } from "react-router";
import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs
} from "react-router";
import { authenticate } from "../shopify.server";

import { useCallback, useEffect, useRef, useState } from "react";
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

// Stable Function handle from shopify.extension.toml. On this API
// version the input accepts functionHandle only, never functionId.
const FUNCTION_HANDLE = "payment-customization";

// Same namespace/key the Function reads at checkout.
const METAFIELD_NAMESPACE = "$app:payment-customization";
const METAFIELD_KEY = "function-configuration";

// Limits for the optional extra payment method names.
const MAX_NAMES = 20;
const MAX_NAME_LENGTH = 100;

// "Utánvét, Pay the courier" -> ["Utánvét", "Pay the courier"].
// Commas or new lines separate names; duplicates and blanks are dropped.
function splitNames(value: string): string[] {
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

export const loader = async ({ params, request }: LoaderFunctionArgs) => {
  const { id } = params;
  const { admin } = await authenticate.admin(request);
  const currencyCode = await readShopCurrency(admin);

  // CREATE branch: Shopify opens .../new, nothing exists yet, so we
  // return an empty form.
  if (id === "new") {
    return { title: "", threshold: "", paymentMethodNames: "", currencyCode };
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
    return { title: "", threshold: "", paymentMethodNames: "", currencyCode };
  }

  // Same defensive parse as the Function: metafield contents are
  // merchant-editable and not trusted.
  let threshold = "";
  let paymentMethodNames = "";
  const rawValue = customization.metafield?.value;
  if (rawValue) {
    try {
      const parsed = JSON.parse(rawValue);
      // A threshold of 0 is legitimate: do not discard it.
      if (parsed?.threshold !== undefined && parsed?.threshold !== null) {
        threshold = String(parsed.threshold);
      }
      if (Array.isArray(parsed?.paymentMethodNames)) {
        paymentMethodNames = parsed.paymentMethodNames
          .filter((name: unknown) => typeof name === "string")
          .join(", ");
      }
    } catch {
      // Malformed metafield: empty form, the merchant re-enters the value.
      threshold = "";
    }
  }

  return {
    title: customization.title ?? "",
    threshold,
    paymentMethodNames,
    currencyCode,
  };
};

export const action = async ({ params, request }: ActionFunctionArgs) => {
  const { id, functionId } = params;
  const { admin } = await authenticate.admin(request);

  const formData = await request.formData();
  const title = String(formData.get("title") ?? "").trim();
  const thresholdRaw = String(formData.get("threshold") ?? "").trim();
  const paymentMethodNames = splitNames(
    String(formData.get("paymentMethodNames") ?? ""),
  );

  // --- Server-side validation: client input is not trusted ---
  const errors: {
    title?: string;
    threshold?: string;
    paymentMethodNames?: string;
  } = {};

  if (!title) {
    errors.title = "Title is required.";
  }

  // Finite number >= 0. Not a falsy check: 0 means "hide COD on every
  // order above zero".
  const threshold = Number(thresholdRaw);
  if (thresholdRaw === "" || Number.isNaN(threshold) || threshold < 0) {
    errors.threshold = "Enter a valid threshold (a number of 0 or more).";
  }

  if (paymentMethodNames.length > MAX_NAMES) {
    errors.paymentMethodNames = `Enter at most ${MAX_NAMES} names.`;
  } else if (paymentMethodNames.some((name) => name.length > MAX_NAME_LENGTH)) {
    errors.paymentMethodNames = `Each name can be at most ${MAX_NAME_LENGTH} characters.`;
  }

  if (Object.keys(errors).length > 0) {
    return Response.json({ errors }, { status: 422 });
  }

  // Metafield type is "json", so the value must be a stringified object.
  const metafields = [
    {
      namespace: "$app:payment-customization",
      key: "function-configuration",
      type: "json",
      value: JSON.stringify({ threshold, paymentMethodNames }),
    },
  ];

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
  const [paymentMethodNames, setPaymentMethodNames] = useState(
    loaderData.paymentMethodNames,
  );

  // The action returns one of three shapes: field errors (object),
  // Shopify userErrors (array), or { ok: true }.
  const actionData = useActionData() as
    | {
        errors?:
          | { title?: string; threshold?: string; paymentMethodNames?: string }
          | { message: string }[];
        ok?: boolean;
      }
    | undefined;

  const errors = actionData?.errors;
  const titleError =
    errors && !Array.isArray(errors) ? errors.title : undefined;
  const thresholdError =
    errors && !Array.isArray(errors) ? errors.threshold : undefined;
  const paymentMethodNamesError =
    errors && !Array.isArray(errors) ? errors.paymentMethodNames : undefined;
  const generalErrors = Array.isArray(errors) ? errors : [];

  const currencyLabel = loaderData.currencyCode || "store currency";

  const isSaving =
    navigation.state === "submitting" || navigation.state === "loading";

  const isDirty =
    title !== loaderData.title ||
    threshold !== loaderData.threshold ||
    paymentMethodNames !== loaderData.paymentMethodNames;

  // Loaders revalidate after a save: realign local state with the
  // server's canonical values (covers create-redirect and update).
  useEffect(() => {
    setTitle(loaderData.title);
    setThreshold(loaderData.threshold);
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
    submit({ title, threshold, paymentMethodNames }, { method: "POST" });
  };

  const handleDiscard = () => {
    setTitle(loaderData.title);
    setThreshold(loaderData.threshold);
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

          <s-text-field
            label="Title"
            details="Shown in Settings → Payments. Only you (the merchant) see it."
            value={title}
            error={titleError}
            onInput={(event) => setTitle(event.currentTarget.value)}
          />

          <s-number-field
            label={`Cart total threshold (${currencyLabel})`}
            details="In your store currency. Above this amount, Cash on Delivery is hidden at checkout. Buyers paying in another currency are converted automatically."
            value={threshold}
            min={0}
            inputMode="decimal"
            error={thresholdError}
            onInput={(event) => setThreshold(event.currentTarget.value)}
          />

          <s-text-field
            label="Other Cash on Delivery names (optional)"
            details="Cash on Delivery is recognised automatically, including common translations such as Utánvét, Contrassegno and Nachnahme. If your method has a different name, enter it here. Separate names with commas."
            value={paymentMethodNames}
            error={paymentMethodNamesError}
            onInput={(event) => setPaymentMethodNames(event.currentTarget.value)}
          />
        </s-stack>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};