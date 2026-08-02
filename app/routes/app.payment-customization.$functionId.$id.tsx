import { redirect } from "react-router";
import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs
} from "react-router";
import { authenticate } from "../shopify.server";

import { useEffect, useState } from "react";
import {
  useActionData,
  useLoaderData,
  useNavigation,
  useParams,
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

export const loader = async ({ params, request }: LoaderFunctionArgs) => {
  const { id } = params;

  // CREATE branch: Shopify opens .../new, nothing exists yet, so we
  // return an empty form without hitting the Admin API.
  if (id === "new") {
    return { title: "", threshold: "" };
  }

  // EDIT branch: `id` is the numeric part of the PaymentCustomization GID.
  const { admin } = await authenticate.admin(request);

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
    return { title: "", threshold: "" };
  }

  // Same defensive parse as the Function: metafield contents are
  // merchant-editable and not trusted.
  let threshold = "";
  const rawValue = customization.metafield?.value;
  if (rawValue) {
    try {
      const parsed = JSON.parse(rawValue);
      // A threshold of 0 is legitimate: do not discard it.
      if (parsed?.threshold !== undefined && parsed?.threshold !== null) {
        threshold = String(parsed.threshold);
      }
    } catch {
      // Malformed metafield: empty form, the merchant re-enters the value.
      threshold = "";
    }
  }

  return {
    title: customization.title ?? "",
    threshold,
  };
};

export const action = async ({ params, request }: ActionFunctionArgs) => {
  const { id, functionId } = params;
  const { admin } = await authenticate.admin(request);

  const formData = await request.formData();
  const title = String(formData.get("title") ?? "").trim();
  const thresholdRaw = String(formData.get("threshold") ?? "").trim();

  // --- Server-side validation: client input is not trusted ---
  const errors: { title?: string; threshold?: string } = {};

  if (!title) {
    errors.title = "Title is required.";
  }

  // Finite number >= 0. Not a falsy check: 0 means "hide COD on every
  // order above zero".
  const threshold = Number(thresholdRaw);
  if (thresholdRaw === "" || Number.isNaN(threshold) || threshold < 0) {
    errors.threshold = "Enter a valid threshold (a number of 0 or more).";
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
      value: JSON.stringify({ threshold }),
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
    // form and the save bar reset to a clean state.
    const newGid = result?.paymentCustomization?.id ?? "";
    const newId = newGid.split("/").pop();
    return redirect(`/app/payment-customization/${functionId}/${newId}`);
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

  const saveBarId = "payment-customization-save-bar";
  const isNew = params.id === "new";

  const [title, setTitle] = useState(loaderData.title);
  const [threshold, setThreshold] = useState(loaderData.threshold);

  // The action returns one of three shapes: field errors (object),
  // Shopify userErrors (array), or { ok: true }.
  const actionData = useActionData() as
    | {
        errors?:
          | { title?: string; threshold?: string }
          | { message: string }[];
        ok?: boolean;
      }
    | undefined;

  const errors = actionData?.errors;
  const titleError =
    errors && !Array.isArray(errors) ? errors.title : undefined;
  const thresholdError =
    errors && !Array.isArray(errors) ? errors.threshold : undefined;
  const generalErrors = Array.isArray(errors) ? errors : [];

  const isSaving =
    navigation.state === "submitting" || navigation.state === "loading";

  const isDirty =
    title !== loaderData.title || threshold !== loaderData.threshold;

  // Loaders revalidate after a save: realign local state with the
  // server's canonical values (covers create-redirect and update).
  useEffect(() => {
    setTitle(loaderData.title);
    setThreshold(loaderData.threshold);
  }, [loaderData]);

  useEffect(() => {
    if (isDirty) {
      shopify.saveBar.show(saveBarId);
    } else {
      shopify.saveBar.hide(saveBarId);
    }
  }, [isDirty, shopify]);

  useEffect(() => {
    if (actionData?.ok) {
      shopify.toast.show("Configuration saved");
    }
  }, [actionData?.ok, shopify]);

  const handleSave = () => {
    submit({ title, threshold }, { method: "POST" });
  };

  const handleDiscard = () => {
    setTitle(loaderData.title);
    setThreshold(loaderData.threshold);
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
            label="Cart total threshold (USD)"
            details="Above this amount, Cash on Delivery is hidden at checkout."
            value={threshold}
            min={0}
            inputMode="decimal"
            error={thresholdError}
            onInput={(event) => setThreshold(event.currentTarget.value)}
          />
        </s-stack>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};