import type {
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import { Link, useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";
import { boundary } from "@shopify/shopify-app-react-router/server";

// Segmento :functionId della route di edit. È una stringa PASSANTE: il
// loader di edit non la usa per nessun lookup, coincide con l'handle
// della Function. I link devono usare questo valore letterale, NON il
// functionId (ULID) dell'oggetto PaymentCustomization -> altrimenti 404.
const FUNCTION_HANDLE = "payment-customization";
const BASE_PATH = `/app/payment-customization/${FUNCTION_HANDLE}`;

type CustomizationRow = {
  id: string; // parte NUMERICA del GID, pronta per i link di edit
  title: string;
  enabled: boolean;
  threshold: number | null; // null = metafield assente o malformato
};

// Parsing soglia: identica difesa in profondità del loader di edit.
// `value` = stringa json grezza -> JSON.parse in try/catch + guardia
// esplicita. La soglia 0 è legittima (nasconde COD sopra 0), quindi
// NON uso !threshold. Tutto ciò che non è un numero valido -> null ->
// "Not configured" in UI.
function parseThreshold(rawValue: string | null | undefined): number | null {
  if (!rawValue) return null;
  try {
    const parsed = JSON.parse(rawValue);
    if (parsed?.threshold !== undefined && parsed?.threshold !== null) {
      const n = Number(parsed.threshold);
      return Number.isFinite(n) ? n : null;
    }
  } catch {
    // metafield malformato -> trattato come non configurato
    return null;
  }
  return null;
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin } = await authenticate.admin(request);

  // first: 50 senza paginazione: un merchant ha pochissime payment
  // customization. Namespace $app: inline nel #graphql (come nella
  // route di edit): risolto perché siamo autenticati come app. Costo
  // query verificato ~3 punti su 20.000 -> irrilevante.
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
    // GID -> parte numerica: stesso stripping del redirect di create
    // (newGid.split("/").pop()), così il link combacia col contratto
    // del loader di edit, che ricompone il GID da un id numerico.
    id: String(node.id).split("/").pop() ?? "",
    title: node.title ?? "",
    enabled: Boolean(node.enabled),
    threshold: parseThreshold(node.metafield?.value),
  }));

  return { customizations };
};

export default function Index() {
  const { customizations } = useLoaderData<typeof loader>();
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
                  ? `Hides COD above ${c.threshold} USD`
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