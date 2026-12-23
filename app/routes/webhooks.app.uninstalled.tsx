import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, topic } = await authenticate.webhook(request);

  console.log(`Received ${topic} webhook for ${shop}`);

  // Always delete, even without a session. From
  // @shopify/shopify-app-react-router 4.0.7, when the offline token can no
  // longer be refreshed (the app is already uninstalled) authenticate.webhook()
  // returns the context with session undefined instead of throwing a 500:
  // with the old "if (session)" the shop's sessions would stay in the database.
  // deleteMany by shop is harmless if the webhook is delivered more than once.
  await db.session.deleteMany({ where: { shop } });

  return new Response();
};
