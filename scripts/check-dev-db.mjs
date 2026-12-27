// Runs before `shopify app dev` (predev in shopify.web.toml). `app dev`
// applies the migrations of the current branch to DATABASE_URL, so it must
// never point at the production database: only a database on this computer
// is accepted.
if (!process.env.DATABASE_URL) {
  try {
    process.loadEnvFile(".env");
  } catch {
    // No .env file: handled below.
  }
}

let host = "";
try {
  host = new URL(process.env.DATABASE_URL ?? "").hostname;
} catch {
  // Missing or malformed address: handled below.
}

if (host !== "localhost" && host !== "127.0.0.1") {
  console.error(
    `\nStopped: DATABASE_URL ${host ? `points at ${host}` : "is missing"}, not at a database on this computer.\n` +
      "Set a local address in .env, e.g.\n" +
      "DATABASE_URL=postgresql://postgres:postgres@localhost:5432/hidecod_dev\n",
  );
  process.exit(1);
}
