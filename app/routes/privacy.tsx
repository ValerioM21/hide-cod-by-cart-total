export const meta = () => [
  { title: "Privacy Policy — Hide COD by Cart Total" },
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

export default function Privacy() {
  return (
    <main style={styles.main}>
      <h1 style={styles.h1}>Privacy Policy</h1>
      <p style={styles.updated}>
        Hide COD by Cart Total — last updated {UPDATED}
      </p>

      <p>
        This policy explains what data the Shopify app "Hide COD by Cart Total"
        (the "App") accesses, what it stores, and how a merchant can have it
        deleted. The App is operated by Valerio Manca, an independent developer
        based in Sassari, Italy.
      </p>

      <h2 style={styles.h2}>What the App does</h2>
      <p>
        The App hides the Cash on Delivery payment method at checkout according
        to rules chosen by the merchant: when the cart total is above a maximum
        or below a minimum, and, if the merchant sets it, depending on the
        country or postal code the order is delivered to or on the products in
        the cart. It does this with a Shopify Function that runs inside
        Shopify's own checkout. The postal code rule belongs to a paid plan and
        is used only where that plan is available.
      </p>

      <h2 style={styles.h2}>What the App stores</h2>
      <p>
        When a merchant installs the App, Shopify issues an access token so the
        App can act on the store's behalf. The App stores only the data needed
        to keep that connection working:
      </p>
      <ul>
        <li>the store's myshopify.com domain;</li>
        <li>
          the offline access token and refresh token issued by Shopify, together
          with their expiry dates, the granted scopes, and the OAuth state
          value.
        </li>
      </ul>
      <p>
        The rules configured by the merchant (amounts, countries, postal codes,
        chosen products, collections and product tags, and payment method names) are
        not stored by the App. They are saved as metafields on the merchant's
        own store, on Shopify's infrastructure.
      </p>
      <p>
        To choose products or collections for a rule, the App asks the merchant
        for permission to read the store's products. The permission is optional,
        is requested only when this feature is used, and is used only to let the
        merchant choose them.
      </p>

      <p>
        For paid plans, Shopify handles the plan, the charges and the payment.
        The App only asks Shopify which plan the store is on, does not store the
        answer, and never receives payment details.
      </p>

      <h2 style={styles.h2}>Server logs</h2>
      <p>
        Like any web service, the App and its hosting platform generate standard
        server logs when a request is made. These logs may contain an IP
        address, a timestamp, the requested path, and the browser user agent.
        They are used only to operate, debug, and secure the service. They are
        not used for analytics, profiling, or marketing, are not combined with
        any other data, and are not shared with anyone.
      </p>

      <h2 style={styles.h2}>How the data is used</h2>
      <p>
        The data described above is used for one purpose only: to authenticate
        the App with the merchant's store and to run the payment rule the
        merchant has configured. It is not used for profiling, advertising,
        market research, or model training, and it is not sold.
      </p>

      <h2 style={styles.h2}>Cookies</h2>
      <p>
        The App sets no advertising, analytics, or tracking cookies. Only the
        cookies strictly necessary for Shopify's authentication flow may be set
        while a merchant is signing in. For the App's page on the Shopify App
        Store, see "Shopify App Store page statistics" below.
      </p>

      <h2 style={styles.h2}>What the App does not collect</h2>
      <p>
        The App does not collect, store, or transmit any personal data about
        customers or about the merchant's staff. It does not access customer
        names, email addresses, phone numbers, street addresses, payment
        details, or order history.
      </p>
      <p>
        When a buyer reaches checkout, the Shopify Function reads the cart
        total, the country and, from the release of the postal code rule, the
        postal code of the delivery address (nothing else from the address) and
        which products are in the cart (their ID and whether they belong to the
        collections or have the tags chosen by the merchant) in order to decide
        whether Cash on Delivery should be shown. The postal code is used only
        to check whether it is in the list written by the merchant; without
        that list it is ignored. These values are evaluated on Shopify's servers
        and are never sent to, or stored by, the App's own server or database.
      </p>
      <p>
        Shopify keeps a technical record of each run of the Function for up to
        30 days. Shopify can make these records, including the values above,
        visible to the developer in its Dev Dashboard. They are opened only to
        investigate a malfunction or to answer a merchant's request, are not
        copied elsewhere, and every access is written in an internal register.
      </p>

      <h2 style={styles.h2}>Where data is stored</h2>
      <p>
        Data is stored in a PostgreSQL database hosted by Render in Frankfurt,
        Germany (European Union). Data is transmitted over TLS.
      </p>

      <h2 style={styles.h2}>Retention and deletion</h2>
      <p>
        When a merchant uninstalls the App, Shopify sends an uninstall
        notification and the App deletes the stored session for that store.
        Access tokens also expire on their own and become unusable.
      </p>
      <p>
        The App implements Shopify's mandatory compliance webhooks for customer
        data requests, customer redaction, and shop redaction. Because the App
        holds no customer data, there is no customer data to return or erase in
        response to those requests; the App confirms receipt and has nothing to
        delete.
      </p>
      <p>
        Emails you send us are kept for up to 24 months after your last message.
      </p>

      <h2 style={styles.h2}>Sharing with third parties</h2>
      <p>
        The App does not sell, rent, or share data with third parties for
        advertising or any other purpose. The processors involved are Shopify,
        which provides the platform and issues the access tokens; Render, which
        provides hosting and the database; only if you email us, OVHcloud (our
        mailbox, MX Plan service, emails stored in France) and Microsoft (the
        Outlook email software, which keeps a synced copy of the emails on
        Microsoft's servers; for transfers to the United States, Microsoft
        participates in the EU-U.S. Data Privacy Framework); and Google, only
        for the statistics of the App's Shopify App Store page described in the
        next section. The App itself uses no analytics, tracking, or advertising
        services.
      </p>

      <h2 style={styles.h2}>Shopify App Store page statistics</h2>
      <p>
        To understand how merchants find the App, we use Google Analytics 4 on
        the App's page in the Shopify App Store. When you visit that page,
        Shopify sends to our Google Analytics account the pages you view, your
        clicks on the buttons to add or open the App, the Shopify App Store page
        you came from (home page, category or search, with the search term), the
        position where the App appeared and the language of the Shopify App
        Store. When you complete the installation, Shopify also sends us the
        name, web address and Shopify ID of your shop. We do not receive any
        data about your customers.
      </p>
      <p>
        Legal basis: our legitimate interest in understanding how the App is
        found (Article 6(1)(f) GDPR). Google processes this data on our behalf;
        for transfers to the United States, Google participates in the EU-U.S.
        Data Privacy Framework. Event-level data is kept in Google Analytics for
        14 months. You can object by writing to the contact address below or by
        blocking Google Analytics in your browser.
      </p>

      <h2 style={styles.h2}>Agreement with merchants</h2>
      <p>
        The <a href="/terms">Terms of Service</a> include the data processing
        terms that apply when the App handles data about a merchant's customers.
      </p>

      <h2 style={styles.h2}>Merchant rights</h2>
      <p>
        A merchant may request access to, correction of, or deletion of the data
        described above by writing to the contact address below. Requests are
        answered within 30 days.
      </p>

      <h2 style={styles.h2}>Changes to this policy</h2>
      <p>
        If this policy changes, the updated version is published at this address
        and the date above is revised.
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
