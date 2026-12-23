import type {
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import { useEffect, useState } from "react";
import { Link, useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { parseRuleConfig, summarizeRule } from "../rule-config.server";

// The :functionId route segment is pass-through: the edit loader never
// looks it up. Links must use this literal handle, not the
// PaymentCustomization's ULID functionId, or they 404.
const FUNCTION_HANDLE = "payment-customization";
const BASE_PATH = `/app/payment-customization/${FUNCTION_HANDLE}`;

// Announcement of the minimum and country rules, shown to stores that
// already have a customization. Dismissing it is remembered in this
// browser only (localStorage, no personal data); it also stops showing
// on its own after BANNER_UNTIL. A new announcement needs a new key.
const BANNER_KEY = "hide-cod:dismissed:2026-12-minimum-and-country";
const BANNER_UNTIL = "2027-03-01";

type CustomizationRow = {
  id: string; // numeric part of the GID, ready for edit links
  title: string;
  enabled: boolean;
  // e.g. "Hides COD above 50,000 HUF · outside HU", or "Not configured"
  // when the metafield is missing or malformed. Same parsing as the
  // edit loader and the Function.
  summary: string;
};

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

  // Store currency for the amounts. Separate query so that a failure
  // here can only blank the currency, never break the list.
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

  const customizations: CustomizationRow[] = nodes.map((node: any) => ({
    // Strip the GID to its numeric part, matching the create redirect,
    // so links match what the edit loader expects.
    id: String(node.id).split("/").pop() ?? "",
    title: node.title ?? "",
    enabled: Boolean(node.enabled),
    summary: summarizeRule(parseRuleConfig(node.metafield?.value), currencyCode),
  }));

  return { customizations };
};

// Decided in the browser only (after hydration), so the server never
// renders the banner and it cannot flash for stores that closed it.
function useAnnouncement(): [boolean, () => void] {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (new Date() >= new Date(BANNER_UNTIL)) {
      return;
    }
    try {
      if (window.localStorage.getItem(BANNER_KEY) === "1") {
        return;
      }
    } catch {
      // Storage blocked: show it; closing it then lasts for this visit.
    }
    setVisible(true);
  }, []);

  const dismiss = () => {
    setVisible(false);
    try {
      window.localStorage.setItem(BANNER_KEY, "1");
    } catch {
      // Storage blocked: nothing to remember.
    }
  };

  return [visible, dismiss];
}

export default function Index() {
  const { customizations } = useLoaderData<typeof loader>();
  const isEmpty = customizations.length === 0;
  const [announcementVisible, dismissAnnouncement] = useAnnouncement();

  return (
    <s-page heading="Payment customizations">
      {announcementVisible && !isEmpty && (
        <s-banner
          tone="info"
          heading="New: hide Cash on Delivery below a minimum order or by country"
          dismissible
          onDismiss={dismissAnnouncement}
        >
          <s-paragraph>
            Each customization can now also hide Cash on Delivery below a
            minimum cart total, or depending on the delivery country (for
            example, on orders shipped abroad). Your current settings keep
            working as they are.{" "}
            {customizations.length === 1 ? (
              <Link to={`${BASE_PATH}/${customizations[0].id}`}>
                Edit your customization
              </Link>
            ) : (
              "Open a customization below to add them."
            )}
          </s-paragraph>
        </s-banner>
      )}

      <s-section>
        <s-stack direction="block" gap="base">
          <s-paragraph>
            Manage the payment customizations for your store. Each one hides
            Cash on Delivery at checkout depending on the cart total (above a
            maximum or below a minimum) and, if you want, the delivery
            country.
          </s-paragraph>
          <Link to={`${BASE_PATH}/new`}>Create payment customization</Link>
        </s-stack>
      </s-section>

      {isEmpty ? (
        <s-section heading="No customizations yet">
          <s-stack direction="block" gap="base">
            <s-paragraph>
              You haven&apos;t created any payment customization yet. Create one
              to start limiting Cash on Delivery at checkout.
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
                {c.summary}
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