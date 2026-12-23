// Polaris web components version loaded from Shopify's CDN.
//
// From v4, @shopify/shopify-app-react-router loads Polaris 2.x (polaris-2.js,
// the "Admin Next" look) unless told otherwise. This app was built and tested
// on Polaris 1.x (types too: @shopify/polaris-types 1.x), so it stays pinned
// here for AppProvider (app/routes/app.tsx), shopifyApp (app/shopify.server.ts,
// preload header) and the login page. Moving to Polaris 2 is a separate change,
// together with the 2.x types.
export const POLARIS_URL = "https://cdn.shopify.com/shopifycloud/polaris-1.js";
