import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  // authenticate.webhook verifica l'HMAC. Se non valido, lancia da solo
  // una risposta 401 (richiesto dalla review: le richieste-test di
  // Shopify con HMAC errato DEVONO ricevere 401).
  const { shop, topic, payload } = await authenticate.webhook(request);

  console.log(`Received compliance webhook ${topic} for ${shop}`);

  switch (topic) {
    case "CUSTOMERS_DATA_REQUEST":
      // Il merchant deve poter consegnare al cliente i suoi dati.
      // La nostra app NON memorizza dati personali dei clienti: la
      // Function legge solo il totale del carrello, e il metafield di
      // config contiene solo una soglia numerica. Nessun dato cliente
      // da restituire -> rispondiamo 200 e basta.
      break;

    case "CUSTOMERS_REDACT":
      // Richiesta di cancellare i dati di un cliente specifico.
      // Non memorizziamo dati clienti -> niente da cancellare.
      break;

    case "SHOP_REDACT":
      // 48h dopo la disinstallazione: cancella i dati del negozio.
      // I nostri unici dati per-shop sono le sessioni in Prisma, gia'
      // rimosse dal webhook app/uninstalled. Difesa in profondita':
      // (eventuale cleanup aggiuntivo andrebbe qui). Nessun altro dato.
      break;

    default:
      // Topic non gestito: non deve succedere, ma non lanciamo errori.
      console.log(`Unhandled compliance topic: ${topic}`);
      break;
  }

  // 200 vuoto: conferma a Shopify la ricezione.
  return new Response();
};