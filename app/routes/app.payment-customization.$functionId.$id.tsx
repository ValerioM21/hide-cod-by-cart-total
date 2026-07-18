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

// Handle stabile della Function (da shopify.extension.toml). Alla tua
// api_version l'input accetta SOLO functionHandle, non functionId.
const FUNCTION_HANDLE = "payment-customization";

// Metafield di configurazione: stessi namespace/key che legge la Function.
const METAFIELD_NAMESPACE = "$app:payment-customization";
const METAFIELD_KEY = "function-configuration";

export const loader = async ({ params, request }: LoaderFunctionArgs) => {
  const { id } = params;

  // Ramo CREATE: Shopify apre .../new. Nessuna customization ancora ->
  // form vuoto con default. (Nessuna authenticate necessaria qui: non
  // tocchiamo l'Admin API, ma la lasciamo comunque per coerenza sotto.)
  if (id === "new") {
    return { title: "", threshold: "" };
  }

  // Ramo EDIT: `id` e' la parte numerica del GID PaymentCustomization.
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

  // id inesistente/errato -> ripieghiamo sul form vuoto invece di crashare.
  if (!customization) {
    return { title: "", threshold: "" };
  }

  // `value` = stringa json grezza. JSON.parse in try/catch: stessa
  // difesa in profondita' della Function, non ci fidiamo del contenuto.
  let threshold = "";
  const rawValue = customization.metafield?.value;
  if (rawValue) {
    try {
      const parsed = JSON.parse(rawValue);
      // Guardia esplicita: threshold 0 e' legittima, non scartarla.
      if (parsed?.threshold !== undefined && parsed?.threshold !== null) {
        threshold = String(parsed.threshold);
      }
    } catch {
      // metafield malformato -> form vuoto, il merchant reimposta.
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

  // Leggiamo i due campi del form.
  const formData = await request.formData();
  const title = String(formData.get("title") ?? "").trim();
  const thresholdRaw = String(formData.get("threshold") ?? "").trim();

  // --- Validazione lato server (non ci fidiamo del client) ---
  const errors: { title?: string; threshold?: string } = {};

  if (!title) {
    errors.title = "Title is required.";
  }

  // threshold: numero finito >= 0. Lo 0 e' legittimo (nasconde COD
  // sopra 0), quindi NON uso !threshold come guardia.
  const threshold = Number(thresholdRaw);
  if (thresholdRaw === "" || Number.isNaN(threshold) || threshold < 0) {
    errors.threshold = "Enter a valid threshold (a number of 0 or more).";
  }

  if (Object.keys(errors).length > 0) {
    // 422 = Unprocessable Entity: il form c'e' ma i dati non vanno.
    return Response.json({ errors }, { status: 422 });
  }

  // Il metafield di config: stessa forma che legge la Function.
  // value e' una STRINGA json (type "json"): JSON.stringify.
  const metafields = [
    {
      namespace: "$app:payment-customization",
      key: "function-configuration",
      type: "json",
      value: JSON.stringify({ threshold }),
    },
  ];

  // --- CREATE: siamo su .../new ---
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

    // userErrors = errori di dominio Shopify (es. handle errato).
    if (result?.userErrors?.length) {
      return Response.json({ errors: result.userErrors }, { status: 422 });
    }

    // Dopo la create passiamo alla pagina di EDIT della customization
    // appena creata: il form si "pulisce" e la Save Bar si resetta.
    const newGid = result?.paymentCustomization?.id ?? "";
    const newId = newGid.split("/").pop();
    return redirect(`/app/payment-customization/${functionId}/${newId}`);
  }

  // --- UPDATE: id e' un GID reale ---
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
        // In update NON si passa functionHandle: la function non e'
        // modificabile dopo la creazione. Solo title/enabled/metafields.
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

  // Update riuscito: niente redirect, torniamo un flag di successo.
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

  // Stato locale del form, inizializzato dai dati del loader.
  const [title, setTitle] = useState(loaderData.title);
  const [threshold, setThreshold] = useState(loaderData.threshold);

  // Tipizzo actionData in modo esplicito: l'action puo' tornare errori
  // di validazione (oggetto), userErrors Shopify (array) o { ok: true }.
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

  // "Sporco" = i valori differiscono da quelli salvati (dal loader).
  const isDirty =
    title !== loaderData.title || threshold !== loaderData.threshold;

  // Dopo un salvataggio i loader rivalidano: riallineo lo stato locale
  // ai valori canonici del server (gestisce create->redirect e update).
  useEffect(() => {
    setTitle(loaderData.title);
    setThreshold(loaderData.threshold);
  }, [loaderData]);

  // Mostra/nascondi la Save Bar in base allo stato "sporco".
  useEffect(() => {
    if (isDirty) {
      shopify.saveBar.show(saveBarId);
    } else {
      shopify.saveBar.hide(saveBarId);
    }
  }, [isDirty, shopify]);

  // Toast di conferma sull'update riuscito.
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