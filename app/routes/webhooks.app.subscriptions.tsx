import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import {
  PLAN_CHANGE_TIMEOUT_MS,
  readPlan,
  syncProRules,
} from "../plan.server";

// app_subscriptions/update: a plan was chosen, changed or cancelled. The
// message is only a signal, its content can be out of date: the plan is
// read from Shopify, then the Pro rules are switched on or off.
export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, topic, admin } = await authenticate.webhook(request);

  console.log(`Received ${topic} webhook for ${shop}`);

  // No session: the app has been uninstalled, there is nothing to update.
  if (!admin) {
    return new Response();
  }

  const plan = await readPlan(admin, PLAN_CHANGE_TIMEOUT_MS);
  const response = await admin.graphql(
    `#graphql
      query listProRules {
        paymentCustomizations(first: 50) {
          nodes {
            id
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
  const { data } = await response.json();
  const nodes = data?.paymentCustomizations?.nodes;
  const synced = nodes ? await syncProRules(admin, plan, nodes) : false;

  // On an error Shopify sends the webhook again later.
  const failed = plan.status === "unknown" || !synced;
  return new Response(null, { status: failed ? 500 : 200 });
};
