import type {
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import { Link, useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";
import { boundary } from "@shopify/shopify-app-react-router/server";

// The :functionId route segment is pass-through: the edit loader never
// looks it up. Links must use this literal handle, not the
// PaymentCustomization's ULID functionId, or they 404.
const FUNCTION_HANDLE = "payment-customization";
const BASE_PATH = `/app/payment-customization/${FUNCTION_HANDLE}`;

type CustomizationRow = {
  id: string; // numeric part of the GID, ready for edit links
  title: string;
  enabled: boolean;
  threshold: number | null; // null = metafield missing or malformed
};

// Mirrors the parsing in the edit loader. Anything that is not a
// finite number becomes null and renders as "Not configured".
// A threshold of 0 is valid and must survive this.
function parseThreshold(rawValue: string | null | undefined): number | null {
  if (!rawValue) return null;
  try {
    const parsed = JSON.parse(rawValue);
    if (parsed?.threshold !== undefined && parsed?.threshold !== null) {
      const n = Number(parsed.threshold);
      return Number.isFinite(n) ? n : null;
    }
  } catch {
    // malformed metafield: treated as not configured
    return null;
  }
  return null;
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin } = await authenticate.admin(request);

  // No pagination: a store has a handful of payment customizations at
  // most. The $app: namespace resolves because we query as the app.
  // Measured query cost ~3 points out of 20,000.
  const response = await admin.graphql(
    `#graphql
      query listPaymentCustomizations {
        paymentCustomizations(first: 50) {
          nodes {
            id
            title
            enabled
            metafield(namespace: "$app:payment-customization", key: "function-configuration") {
              value
            }
          }
        }
      }`,
  );

  const responseJson = await response.json();
  const nodes = responseJson.data?.paymentCustomizations?.nodes ?? [];

  const customizations: CustomizationRow[] = nodes.map((node: any) => ({
    // Strip the GID to its numeric part, matching the create redirect,
    // so links match what the edit loader expects.
    id: String(node.id).split("/").pop() ?? "",
    title: node.title ?? "",
    enabled: Boolean(node.enabled),
    threshold: parseThreshold(node.metafield?.value),
  }));

  // Store currency for the threshold label. Separate query so that a
  // failure here can only blank the label, never break the list.
  let currencyCode = "";
  try {
    const shopResponse = await admin.graphql(
      `#graphql
        query getShopCurrency {
          shop {
            currencyCode
          }
        }`,
    );
    const shopJson = await shopResponse.json();
    currencyCode = shopJson.data?.shop?.currencyCode ?? "";
  } catch {
    currencyCode = "";
  }

  return { customizations, currencyCode };
};

export default function Index() {
  const { customizations, currencyCode } = useLoaderData<typeof loader>();
  const isEmpty = customizations.length === 0;

  return (
    <s-page heading="Payment customizations">
      <s-section>
        <s-stack direction="block" gap="base">
          <s-paragraph>
            Manage the payment customizations for your store. Each one hides
            Cash on Delivery at checkout when the cart total goes above a
            threshold you choose.
          </s-paragraph>
          <Link to={`${BASE_PATH}/new`}>Create payment customization</Link>
        </s-stack>
      </s-section>

      {isEmpty ? (
        <s-section heading="No customizations yet">
          <s-stack direction="block" gap="base">
            <s-paragraph>
              You haven&apos;t created any payment customization yet. Create one
              to start hiding Cash on Delivery above a cart total.
            </s-paragraph>
            <Link to={`${BASE_PATH}/new`}>Create payment customization</Link>
          </s-stack>
        </s-section>
      ) : (
        customizations.map((c) => (
          <s-section key={c.id} heading={c.title}>
            <s-stack direction="block" gap="base">
              <s-paragraph>
                {c.enabled ? "Enabled" : "Disabled"}
                {" · "}
                {c.threshold != null
                  ? `Hides COD above ${c.threshold.toLocaleString("en-US")} ${currencyCode}`.trim()
                  : "Not configured"}
              </s-paragraph>
              <Link to={`${BASE_PATH}/${c.id}`}>Edit</Link>
            </s-stack>
          </s-section>
        ))
      )}
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};