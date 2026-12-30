// The store's plan: Free, or Pro (postal code rule and limits by country). Plans, prices and
// charges live in Shopify App Pricing; the app only asks which one is
// active and never charges anyone itself.
//
// Asked to the Partner API, not to billing.check() or the Admin API: those
// follow the charge, so after a cancellation they already say "no plan"
// while the merchant has paid until the end of the month.
// https://shopify.dev/docs/apps/launch/billing/shopify-app-pricing

import {
  COUNTRY_LIMITS_KEY,
  parseCountryLimits,
  parseZipRule,
  ZIP_RULE_KEY,
} from "./rule-config.server.ts";
import type { CountryLimits, ZipRule } from "./rule-config.server.ts";

export type Plan =
  // No Partner API token on this server: Pro is not offered anywhere.
  | { status: "off" }
  // Shopify did not answer: leave every rule as it is.
  | { status: "unknown" }
  | { status: "free" }
  // until = last paid day (YYYY-MM-DD) when Pro is about to end.
  | { status: "pro"; until: string | null };

type Admin = {
  graphql: (
    query: string,
    options?: { variables?: Record<string, unknown> },
  ) => Promise<Response>;
};

const PARTNER_API_VERSION = "2026-10";
const TIMEOUT_MS = 4_000;
// Right after a plan change Shopify can take longer than that to answer.
export const PLAN_CHANGE_TIMEOUT_MS = 10_000;

// A day already gone: the rule is off, the list stays saved.
const ENDED = "1970-01-01";

// Shopify's own page, where merchants choose, change or cancel the plan.
export function plansUrl(shop: string): string {
  const store = shop.replace(/\.myshopify\.com$/, "");
  return `https://admin.shopify.com/store/${store}/charges/hide-cod-by-cart-total/pricing_plans`;
}

type ActiveSubscription = {
  cancelAtEndOfCycle: boolean;
  trialEndsAt: string | null;
  currentBillingCycle: { endTime: string } | null;
  items: { handle: string }[];
  pendingUpdate: { items: { handle: string }[] } | null;
};

export function planFromSubscription(
  subscription: ActiveSubscription | null,
  proHandle: string,
): Plan {
  const isPro = (items: { handle: string }[]) =>
    items.some(({ handle }) => handle === proHandle);

  if (subscription === null || !isPro(subscription.items)) {
    return { status: "free" };
  }

  // Cancelled, or moving to Free, but paid until the cycle ends.
  const { cancelAtEndOfCycle, pendingUpdate } = subscription;
  const ending =
    cancelAtEndOfCycle || (pendingUpdate !== null && !isPro(pendingUpdate.items));
  const end = subscription.currentBillingCycle?.endTime ?? subscription.trialEndsAt;

  return { status: "pro", until: ending && end ? end.slice(0, 10) : null };
}

export async function readPlan(
  admin: Admin,
  timeoutMs = TIMEOUT_MS,
): Promise<Plan> {
  // eslint-disable-next-line no-undef
  const env = process.env;
  const partnerId = env.SHOPIFY_PARTNER_ID;
  const token = env.SHOPIFY_PARTNER_API_TOKEN;
  const proHandle = env.SHOPIFY_PRO_PLAN_HANDLE || "pro";

  if (!partnerId || !token) {
    return { status: "off" };
  }

  try {
    const idsResponse = await admin.graphql(
      `#graphql
        query getPlanIds {
          shop {
            id
          }
          currentAppInstallation {
            app {
              id
            }
          }
        }`,
    );
    const ids = (await idsResponse.json()).data;

    const response = await fetch(
      `https://partners.shopify.com/${partnerId}/api/${PARTNER_API_VERSION}/graphql.json`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Shopify-Access-Token": token,
        },
        body: JSON.stringify({
          query: `query ActiveSubscription($appId: ID!, $shopId: ID!) {
            activeSubscription(appId: $appId, shopId: $shopId) {
              cancelAtEndOfCycle
              trialEndsAt
              currentBillingCycle { endTime }
              items { handle }
              pendingUpdate { items { handle } }
            }
          }`,
          variables: {
            appId: ids.currentAppInstallation.app.id,
            shopId: ids.shop.id,
          },
        }),
        signal: AbortSignal.timeout(timeoutMs),
      },
    );
    const { data, errors } = await response.json();

    // An error is not "no subscription": never switch a paying store off
    // because of it.
    if (!response.ok || errors || data?.activeSubscription === undefined) {
      console.error("[plan] Partner API error", response.status, errors);
      return { status: "unknown" };
    }

    const plan = planFromSubscription(data.activeSubscription, proHandle);
    if (plan.status === "free" && data.activeSubscription !== null) {
      // Helps to spot a wrong SHOPIFY_PRO_PLAN_HANDLE.
      console.info(
        "[plan] not Pro, plan handles:",
        data.activeSubscription.items.map((item: { handle: string }) => item.handle),
      );
    }
    return plan;
  } catch (error) {
    console.error("[plan] could not be read", error);
    return { status: "unknown" };
  }
}

// Last day of the Pro rules for this plan. null = no end; undefined = the
// plan is not known, so what is saved must not change.
function lastProDay(plan: Plan): string | null | undefined {
  if (plan.status === "off" || plan.status === "unknown") {
    return undefined;
  }
  return plan.status === "pro" ? plan.until : ENDED;
}

// The rule as it must be saved for this plan.
export function applyPlan(rule: ZipRule, plan: Plan): ZipRule {
  const until = lastProDay(plan);
  if (until === undefined) {
    return rule;
  }
  return {
    zipMode: rule.zipMode,
    zipCodes: rule.zipCodes,
    ...(until === null ? {} : { zipUntil: until }),
  };
}

export function applyPlanToLimits(
  rule: CountryLimits,
  plan: Plan,
): CountryLimits {
  const until = lastProDay(plan);
  if (until === undefined) {
    return rule;
  }
  return { limits: rule.limits, ...(until === null ? {} : { until }) };
}

// Switches the Pro rules on or off after a plan change. Touches only their
// own metafields: the free rules are never rewritten from here. Returns
// false if Shopify refused the change.
export async function syncProRules(
  admin: Admin,
  plan: Plan,
  customizations: {
    id: string;
    zipRule?: { value: string } | null;
    countryLimits?: { value: string } | null;
  }[],
): Promise<boolean> {
  const metafields = customizations.flatMap((customization) => {
    const changes: { key: string; value: string }[] = [];

    const zipRule = parseZipRule(customization.zipRule?.value);
    if (zipRule !== null) {
      const updated = applyPlan(zipRule, plan);
      if (updated.zipUntil !== zipRule.zipUntil) {
        changes.push({ key: ZIP_RULE_KEY, value: JSON.stringify(updated) });
      }
    }

    const limits = parseCountryLimits(customization.countryLimits?.value);
    if (limits !== null) {
      const updated = applyPlanToLimits(limits, plan);
      if (updated.until !== limits.until) {
        changes.push({ key: COUNTRY_LIMITS_KEY, value: JSON.stringify(updated) });
      }
    }

    return changes.map(({ key, value }) => ({
      ownerId: customization.id,
      namespace: "$app:payment-customization",
      key,
      type: "json",
      value,
    }));
  });

  // metafieldsSet takes at most 25 at a time.
  for (let start = 0; start < metafields.length; start += 25) {
    const response = await admin.graphql(
      `#graphql
        mutation saveProRules($metafields: [MetafieldsSetInput!]!) {
          metafieldsSet(metafields: $metafields) {
            userErrors {
              field
              message
            }
          }
        }`,
      { variables: { metafields: metafields.slice(start, start + 25) } },
    );
    const { data } = await response.json();
    const errors = data?.metafieldsSet?.userErrors;
    if (!errors || errors.length > 0) {
      console.error("[plan] Pro rules not updated", errors);
      return false;
    }
  }
  return true;
}
