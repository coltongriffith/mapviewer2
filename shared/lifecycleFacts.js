// The plan numbers the lifecycle emails quote.
//
// Kept as literals because this module is loaded by plain Node in the scheduled
// job, where src/utils/pricing.js cannot be imported (it uses extensionless
// imports that only the bundler resolves). tests/lifecycle-emails.test.js
// fails if any value here differs from pricing.js or entitlements.js, so the
// emails cannot quote a price or limit the product does not enforce.
export const LIFECYCLE_FACTS = {
  currency: 'USD',
  monthly: 29,
  yearly: 290,
  freePixels: 2000,
  proPixels: 12000,
  freeProjects: 2,
  freeTenures: 3,
};
