import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  // authenticate.webhook verifies the HMAC and throws a 401 on failure.
  // App Store review requires that test requests carrying an invalid
  // HMAC receive exactly that.
  const { shop, topic, payload } = await authenticate.webhook(request);

  console.log(`Received compliance webhook ${topic} for ${shop}`);

  switch (topic) {
    case "CUSTOMERS_DATA_REQUEST":
      // The app stores no customer personal data: the Function reads only
      // the cart total, and the config metafield holds a single number.
      // Nothing to return.
      break;

    case "CUSTOMERS_REDACT":
      // No customer data stored, nothing to erase.
      break;

    case "SHOP_REDACT":
      // Sent 48h after uninstall. The only per-shop data is the Prisma
      // session, normally already removed by the app/uninstalled webhook;
      // deleting again here covers a missed or failed uninstall delivery.
      await db.session.deleteMany({ where: { shop } });
      break;

    default:
      // Unexpected topic: log it, never throw.
      console.log(`Unhandled compliance topic: ${topic}`);
      break;
  }

  return new Response();
};