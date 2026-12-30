import type {
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import { useEffect, useState } from "react";
import { Link, useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";
import { boundary } from "@shopify/shopify-app-react-router/server";
import {
  parseCountryLimits,
  parseRuleConfig,
  parseZipRule,
  summarizeRule,
} from "../rule-config.server";
import {
  PLAN_CHANGE_TIMEOUT_MS,
  plansUrl,
  readPlan,
  syncProRules,
} from "../plan.server";

// The :functionId route segment is pass-through: the edit loader never
// looks it up. Links must use this literal handle, not the
// PaymentCustomization's ULID functionId, or they 404.
const FUNCTION_HANDLE = "payment-customization";
const BASE_PATH = `/app/payment-customization/${FUNCTION_HANDLE}`;

// Two notices, one at a time, for stores that already have a
// customization. Closing one is remembered in this browser only
// (localStorage, no personal data).
//
// Announcement of the newest rules. It also stops showing on its own
// after ANNOUNCEMENT_UNTIL. A new announcement needs a new key.
const ANNOUNCEMENT_KEY = "hide-cod:dismissed:2026-12-products";
const ANNOUNCEMENT_UNTIL = "2027-03-01";

// Review request. Shopify's review modal (asked after a save) never shows
// in the first 24 hours after installing, which is when most merchants
// set up their rule and leave. This covers those who come back later.
// App Store rules: neutral wording, no incentive, a way to opt out, and
// not during onboarding, hence the minimum age of the rule.
const REVIEW_KEY = "hide-cod:dismissed:review";
const REVIEW_AFTER_DAYS = 3;
const REVIEW_URL =
  "https://apps.shopify.com/hide-cod-by-cart-total#modal-show=WriteReviewModal";

type CustomizationRow = {
  id: string; // numeric part of the GID, ready for edit links
  title: string;
  enabled: boolean;
  // e.g. "Hides COD above 50,000 HUF · outside HU", or "Not configured"
  // when the metafield is missing or malformed. Same parsing as the
  // edit loader and the Function.
  summary: string;
  proRulesOff: boolean; // saved, but the Pro plan is not active
};

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  // Shopify adds charge_id when it sends the merchant back from the plan page.
  const planChanged = new URL(request.url).searchParams.has("charge_id");
  const planPromise = readPlan(
    admin,
    planChanged ? PLAN_CHANGE_TIMEOUT_MS : undefined,
  );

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
              createdAt
            }
            zipRule: metafield(namespace: "$app:payment-customization", key: "zip-rule") {
              value
            }
            countryLimits: metafield(namespace: "$app:payment-customization", key: "country-limits") {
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

  // Merchants land here after choosing a plan: align the Pro rules
  // now, without waiting for the webhook, which can take minutes.
  const plan = await planPromise;
  try {
    await syncProRules(admin, plan, nodes);
  } catch (error) {
    // The list must open anyway; the next visit tries again.
    console.error("[plan] Pro rules not updated", error);
  }

  const customizations: CustomizationRow[] = nodes.map((node: any) => {
    const zipRule = parseZipRule(node.zipRule?.value);
    const countryLimits = parseCountryLimits(node.countryLimits?.value);
    return {
      // Strip the GID to its numeric part, matching the create redirect,
      // so links match what the edit loader expects.
      id: String(node.id).split("/").pop() ?? "",
      title: node.title ?? "",
      enabled: Boolean(node.enabled),
      summary: summarizeRule(
        parseRuleConfig(node.metafield?.value),
        currencyCode,
        zipRule,
        countryLimits,
      ),
      proRulesOff:
        (zipRule !== null || countryLimits !== null) && plan.status === "free",
    };
  });

  // Has a rule been in place long enough to have an opinion on the app?
  const reviewBefore = Date.now() - REVIEW_AFTER_DAYS * 24 * 60 * 60 * 1000;
  const canAskReview = nodes.some(
    (node: any) => Date.parse(node.metafield?.createdAt ?? "") < reviewBefore,
  );
  const showAnnouncement = Date.now() < Date.parse(ANNOUNCEMENT_UNTIL);

  return {
    customizations,
    canAskReview,
    showAnnouncement,
    plan,
    plansUrl: plansUrl(session.shop),
  };
};

// Decided in the browser only (after hydration), so the server never
// renders the notice and it cannot flash for stores that closed it.
function useNotice(key: string): [boolean, () => void] {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    try {
      if (window.localStorage.getItem(key) === "1") {
        return;
      }
    } catch {
      // Storage blocked: show it; closing it then lasts for this visit.
    }
    setVisible(true);
  }, [key]);

  const dismiss = () => {
    setVisible(false);
    try {
      window.localStorage.setItem(key, "1");
    } catch {
      // Storage blocked: nothing to remember.
    }
  };

  return [visible, dismiss];
}

export default function Index() {
  const { customizations, canAskReview, showAnnouncement, plan, plansUrl } =
    useLoaderData<typeof loader>();
  const isEmpty = customizations.length === 0;
  const [reviewOpen, dismissReview] = useNotice(REVIEW_KEY);
  const [announcementOpen, dismissAnnouncement] = useNotice(ANNOUNCEMENT_KEY);
  const reviewVisible = canAskReview && reviewOpen;

  return (
    <s-page heading="Payment customizations">
      {reviewVisible && (
        <s-banner tone="info" heading="We value your feedback">
          <s-paragraph>
            How is the app working for you? An honest review, good or bad, helps
            other merchants and helps improve the app.
          </s-paragraph>
          <s-button
            slot="secondary-actions"
            href={REVIEW_URL}
            target="_blank"
            onClick={dismissReview}
          >
            Write a review
          </s-button>
          <s-button slot="secondary-actions" onClick={dismissReview}>
            Don&apos;t ask again
          </s-button>
        </s-banner>
      )}

      {showAnnouncement && announcementOpen && !reviewVisible && !isEmpty && (
        <s-banner
          tone="info"
          heading="New: Cash on Delivery rules by product, collection or tag"
          dismissible
          onDismiss={dismissAnnouncement}
        >
          <s-paragraph>
            Each customization can now also hide Cash on Delivery for the
            products you choose, below a minimum cart total, or depending on the
            delivery country. Your current settings keep working as they are.{" "}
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
            maximum or below a minimum), the delivery country or the products
            in the cart.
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
              {c.proRulesOff && (
                <s-paragraph>
                  The Pro rules (postal codes, limits by country) are off
                  because the Pro plan is not active. They are saved, and the
                  other rules keep working.
                </s-paragraph>
              )}
              <Link to={`${BASE_PATH}/${c.id}`}>Edit</Link>
            </s-stack>
          </s-section>
        ))
      )}

      {plan.status === "free" && (
        <s-section heading="Pro plan">
          <s-stack direction="block" gap="base">
            <s-paragraph>
              Set a different maximum and minimum for each country, and hide
              Cash on Delivery in the postal codes you choose, or offer it only
              there. Whole areas with a prefix such as 1100*, long lists from a
              CSV file. All the other rules are free and stay free.
            </s-paragraph>
            <s-button href={plansUrl} target="_top">
              See plans
            </s-button>
          </s-stack>
        </s-section>
      )}

      {plan.status === "unknown" && (
        <s-section heading="Pro plan">
          <s-paragraph>
            Your plan could not be checked right now. Reload the page to try
            again. Your rules have not changed.
          </s-paragraph>
        </s-section>
      )}

      {plan.status === "pro" && (
        <s-section heading="Pro plan">
          <s-stack direction="block" gap="base">
            <s-paragraph>
              {plan.until === null
                ? "Active. You can add limits by country and a postal code rule to any customization."
                : `Active until ${plan.until}. After that day the limits by country and the postal code rules switch off; the other rules keep working.`}
            </s-paragraph>
            <s-button href={plansUrl} target="_top">
              Manage plan
            </s-button>
          </s-stack>
        </s-section>
      )}

      <s-section>
        <s-paragraph>
          Using the app means accepting the{" "}
          <s-link href="/terms" target="_blank">
            Terms of Service
          </s-link>
          , which include the data processing terms. See also the{" "}
          <s-link href="/privacy" target="_blank">
            Privacy Policy
          </s-link>
          .
        </s-paragraph>
      </s-section>
    </s-page>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};