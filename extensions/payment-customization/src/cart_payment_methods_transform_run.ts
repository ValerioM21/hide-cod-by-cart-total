import type {
  CartPaymentMethodsTransformRunInput,
  CartPaymentMethodsTransformRunResult,
} from "../generated/api";

const NO_CHANGES: CartPaymentMethodsTransformRunResult = {
  operations: [],
};

// Forma attesa del JSON salvato nel metafield di configurazione.
type Configuration = {
  threshold: number;
};

// Legge la soglia dal metafield della payment customization.
// Ritorna la soglia (number) se la config è valida, altrimenti null.
// null = "nessuna config valida" -> il chiamante fa il fallback conservativo.
function readThreshold(
  input: CartPaymentMethodsTransformRunInput
): number | null {
  // Il ?. copre sia metafield null/undefined (assente) in un colpo solo.
  const raw = input.paymentCustomization.metafield?.value;

  // Metafield assente o value stringa vuota: nessuna configurazione.
  if (!raw) {
    return null;
  }

  // Il value è una stringa grezza: la parsiamo noi, sotto il nostro try/catch.
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    // Stringa non-JSON (es. typo scritto a mano in GraphiQL): scartiamo.
    return null;
  }

  // JSON valido ma va verificato che sia un oggetto con threshold: number.
  if (
    typeof parsed !== "object" ||
    parsed === null ||
    typeof (parsed as Record<string, unknown>).threshold !== "number"
  ) {
    return null;
  }

  return (parsed as Configuration).threshold;
}

export function cartPaymentMethodsTransformRun(
  input: CartPaymentMethodsTransformRunInput
): CartPaymentMethodsTransformRunResult {
  const threshold = readThreshold(input);

  // Nessuna configurazione valida -> non modifichiamo il checkout.
  // NB: === null, non !threshold: una soglia legittima di 0 deve passare.
  if (threshold === null) {
    return NO_CHANGES;
  }

  const total = parseFloat(input.cart.cost.totalAmount.amount);

  if (total <= threshold) {
    return NO_CHANGES;
  }

  const cod = input.paymentMethods.find((method) =>
    method.name.toLowerCase().includes("cash on delivery")
  );

  if (!cod) {
    return NO_CHANGES;
  }

  return {
    operations: [
      {
        paymentMethodHide: {
          paymentMethodId: cod.id,
        },
      },
    ],
  };
}