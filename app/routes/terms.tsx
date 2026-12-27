// Terms of Service with the data processing terms. Public, like /privacy.
// Shopify's API Terms (6.1.2) require every public app to have an agreement
// with its merchants that says what "The App and Shopify" says below.

export const meta = () => [
  { title: "Terms of Service — Hide COD by Cart Total" },
  { name: "robots", content: "noindex" },
];

const UPDATED = "December 27, 2026";

const styles = {
  main: {
    fontFamily:
      "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
    lineHeight: 1.6,
    color: "#202223",
    maxWidth: "48rem",
    margin: "0 auto",
    padding: "3rem 1.5rem 5rem",
  },
  h1: { fontSize: "2rem", marginBottom: "0.25rem" },
  updated: { color: "#6d7175", fontSize: "0.9rem", marginTop: 0 },
  h2: { fontSize: "1.15rem", marginTop: "2.25rem", marginBottom: "0.5rem" },
} as const;

export default function Terms() {
  return (
    <main style={styles.main}>
      <h1 style={styles.h1}>Terms of Service</h1>
      <p style={styles.updated}>
        Hide COD by Cart Total — last updated {UPDATED}
      </p>

      <p>
        These terms are an agreement between the merchant who installs or uses
        the Shopify app "Hide COD by Cart Total" (the "App") and Valerio Manca,
        an independent developer based in Sassari, Italy (the "Developer"). By
        installing or using the App, the merchant accepts them.
      </p>

      <h2 style={styles.h2}>The service</h2>
      <p>
        The App hides the Cash on Delivery payment method at checkout according
        to the rules chosen by the merchant. The merchant decides the rules and
        is responsible for them. After every change, the merchant should place a
        test checkout to confirm the result.
      </p>
      <p>
        The App depends on Shopify. If Shopify's checkout does not run the rule,
        or does not provide the data the rule needs, Cash on Delivery stays
        visible.
      </p>

      <h2 style={styles.h2}>The App and Shopify</h2>
      <p>
        The Developer alone is responsible for the App. Shopify is not liable
        for any fault in the App or any harm that may result from installing or
        using it. Shopify does not provide assistance with the App, except where
        Shopify expressly says otherwise. The Developer is liable for how the
        App and the Developer handle the merchant's data.
      </p>

      <h2 style={styles.h2}>Plans and charges</h2>
      <p>
        The App has a free plan. Paid plans, where available, show their price
        before the merchant accepts them. Shopify collects the charges under its
        own terms. A paid plan can be cancelled at any time from Shopify or by
        uninstalling the App; its features stay active until the end of the
        period already paid.
      </p>

      <h2 style={styles.h2}>Data processing terms</h2>
      <p>
        These terms apply when the App handles personal data about the
        merchant's customers. For that data the merchant is the controller and
        the Developer is the processor, as defined by the EU General Data
        Protection Regulation (GDPR).
      </p>
      <ul>
        <li>
          <strong>What and why.</strong> The country and the postal code of the
          delivery address, the cart total and the products in the cart, only to
          decide whether to show Cash on Delivery at that checkout.
        </li>
        <li>
          <strong>How long.</strong> The data is evaluated on Shopify's servers
          during the checkout. The Developer does not store it. Shopify keeps
          the technical records described in the{" "}
          <a href="/privacy">Privacy Policy</a> for up to 30 days.
        </li>
        <li>
          <strong>Instructions.</strong> The Developer handles the data only on
          the merchant's instructions, which are the rules set in the App and
          any written request, unless the law requires otherwise. The Developer
          tells the merchant if an instruction appears to break the law.
        </li>
        <li>
          <strong>Confidentiality and security.</strong> Only the Developer has
          access, and is bound to confidentiality. The Developer applies
          appropriate technical and organisational measures, including encrypted
          connections, restricted access and a register of accesses.
        </li>
        <li>
          <strong>Other processors.</strong> Shopify runs the rule at checkout.
          Render (Frankfurt, Germany) hosts the App and does not receive the
          data of the merchant's customers. The merchant authorises them. The
          Developer announces a change on the{" "}
          <a href="/changelog">changelog</a> page beforehand, so that the
          merchant can object or uninstall the App, and remains responsible for
          the processors the Developer chooses.
        </li>
        <li>
          <strong>Help.</strong> The Developer helps the merchant answer
          requests from customers about their data and meet the merchant's
          security, breach and impact assessment duties, as far as the data
          handled by the App is concerned.
        </li>
        <li>
          <strong>Breaches.</strong> The Developer informs the affected
          merchants of a personal data breach without undue delay and at the
          latest 48 hours after becoming aware of it.
        </li>
        <li>
          <strong>End of the service.</strong> When the App is uninstalled, the
          Developer deletes the data held for that store within 30 days, unless
          the law requires keeping it.
        </li>
        <li>
          <strong>Checks.</strong> On request the Developer gives the merchant
          the information needed to show that these terms are respected, and
          allows reasonable checks.
        </li>
      </ul>

      <h2 style={styles.h2}>Liability</h2>
      <p>
        The App is provided as it is, without a guarantee that it will always be
        available or free of errors. As far as the law allows, the Developer is
        not liable for indirect losses or lost profits, and total liability is
        limited to the amount the merchant paid for the App in the 12 months
        before the event. Nothing in these terms limits liability for wilful
        misconduct, gross negligence, or anything that cannot be limited by law.
      </p>

      <h2 style={styles.h2}>Ending the agreement</h2>
      <p>
        The merchant can end this agreement at any time by uninstalling the App.
        The Developer can stop providing the App with at least 30 days' notice
        on the <a href="/changelog">changelog</a> page, or at once if required
        by law or by Shopify.
      </p>

      <h2 style={styles.h2}>Changes to these terms</h2>
      <p>
        Changes are published at this address and announced on the{" "}
        <a href="/changelog">changelog</a> page. The date above is revised.
      </p>

      <h2 style={styles.h2}>Law</h2>
      <p>
        These terms are governed by Italian law. The courts of Sassari, Italy,
        have jurisdiction, unless mandatory law provides otherwise.
      </p>

      <h2 style={styles.h2}>Contact</h2>
      <p>
        Valerio Manca — Sassari, Italy
        <br />
        <a href="mailto:info@ecomera.it">info@ecomera.it</a>
      </p>
    </main>
  );
}
