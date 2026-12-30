// Public changelog, linked from the App Store listing ("Changelog"
// field). Flat route outside the `app.` prefix: no authentication, like
// /privacy. Newest entry first.

export const meta = () => [
  { title: "Changelog — Hide COD by Cart Total" },
  { name: "robots", content: "noindex" },
];

type Entry = {
  date: string;
  title: string;
  changes: string[];
};

const ENTRIES: Entry[] = [
  {
    date: "December 30, 2026",
    title: "Pro plan: a different limit for each country",
    changes: [
      "Set a maximum and a minimum cart total for single countries, for example 50,000 for Hungary and 20,000 for Romania. Every other country keeps the general limits.",
      "Included in the Pro plan, together with the rules by postal code. If the plan ends, those countries go back to the general limits.",
    ],
  },
  {
    date: "December 30, 2026",
    title: "Pro plan: rules by postal code",
    changes: [
      "Hide Cash on Delivery in the postal codes (PIN codes, ZIP codes) you choose, or offer it only there.",
      "Cover a whole area with a prefix: 1100* means every code that starts with 1100. Paste a list or add it from a CSV file.",
      "Everything that was free stays free: maximum, minimum, country, product, collection and tag rules. If the Pro plan ends, only the postal code rule switches off.",
    ],
  },
  {
    date: "December 27, 2026",
    title: "Terms of Service and clearer privacy policy",
    changes: [
      "The app now has Terms of Service, including the data processing terms for merchants. You can read them at any time from the app's home page.",
      "The privacy policy explains more precisely which checkout data the app reads and how technical records are handled.",
    ],
  },
  {
    date: "December 27, 2026",
    title: "Rules by product, collection or tag",
    changes: [
      "Hide Cash on Delivery when the cart contains certain products, or offer it only when every product in the cart is on your list.",
      "Choose single products, whole collections, or product tags. Products and collections need permission to read your products: the app asks for it the first time you choose them. Tags need no permission.",
      "The product rule works together with the maximum, the minimum and the country rule. Existing customizations keep working exactly as before.",
    ],
  },
  {
    date: "December 27, 2026",
    title: "Choose countries by name",
    changes: [
      "Pick the delivery countries from a menu with their full names, instead of typing two-letter codes.",
      "Countries you already saved are kept and now show their full name.",
    ],
  },
  {
    date: "December 23, 2026",
    title: "Minimum order total and delivery country",
    changes: [
      "Hide Cash on Delivery below a minimum cart total, on its own or together with the maximum.",
      "Hide Cash on Delivery for orders delivered to the countries you choose, or offer it only in those countries (for example, to block it on orders shipped abroad).",
      "Rules work together: Cash on Delivery is hidden as soon as one of them applies. While the delivery address is not known yet, the country rule hides nothing.",
      "Existing customizations keep working exactly as before. The maximum is now optional, so a customization can use only a minimum or only a country rule.",
    ],
  },
  {
    date: "December 8, 2026",
    title: "Store currency and local payment method names",
    changes: [
      "The threshold is entered in your store currency. Buyers paying in another currency are converted automatically.",
      "Cash on Delivery is recognised in about 20 languages (for example Utánvét, Contrassegno, Nachnahme, Ramburs), and you can add your own method names.",
      "When a store has more than one Cash on Delivery method, all of them are hidden.",
    ],
  },
  {
    date: "August 4, 2026",
    title: "First release",
    changes: [
      "Hide Cash on Delivery at checkout when the cart total is above a threshold you choose.",
    ],
  },
];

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
  intro: { color: "#6d7175", marginTop: 0 },
  h2: { fontSize: "1.15rem", marginTop: "2.25rem", marginBottom: "0.25rem" },
  date: { color: "#6d7175", fontSize: "0.9rem", margin: 0 },
} as const;

export default function Changelog() {
  return (
    <main style={styles.main}>
      <h1 style={styles.h1}>Changelog</h1>
      <p style={styles.intro}>
        What&apos;s new in Hide COD by Cart Total, the Shopify app that limits
        Cash on Delivery at checkout.
      </p>

      {ENTRIES.map((entry) => (
        <section key={entry.title}>
          <h2 style={styles.h2}>{entry.title}</h2>
          <p style={styles.date}>{entry.date}</p>
          <ul>
            {entry.changes.map((change) => (
              <li key={change}>{change}</li>
            ))}
          </ul>
        </section>
      ))}

      <p style={{ marginTop: "2.5rem" }}>
        Questions or requests:{" "}
        <a href="mailto:info@ecomera.it">info@ecomera.it</a>
      </p>
    </main>
  );
}
