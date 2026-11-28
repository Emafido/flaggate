// Smoke test: can the Flagsmith SDK do local evaluation on Node 24 on Windows, and are the
// Staging/Production keys the right way round? Expected: checkout_v2 ON in Staging, OFF in Production.
// Run: npm run smoke
import { Flagsmith } from "@flagsmith/nodejs";

const envs = {
  Staging: process.env.FLAGSMITH_STAGING_SERVER_KEY,
  Production: process.env.FLAGSMITH_PRODUCTION_SERVER_KEY,
};

for (const [name, key] of Object.entries(envs)) {
  if (!key?.startsWith("ser.")) throw new Error(`${name} key is missing or is not a server-side key (ser.)`);

  const flagsmith = new Flagsmith({ environmentKey: key, enableLocalEvaluation: true });
  const env = await flagsmith.getEnvironmentFlags();
  console.log(`${name}:`, {
    checkout_v2: env.isFeatureEnabled("checkout_v2"),
    search_v2: env.isFeatureEnabled("search_v2"),
  });

  if (name === "Staging") {
    // Local evaluation should NOT create this identity in Flagsmith.
    const user = await flagsmith.getIdentityFlags("flaggate-smoke-user", { plan: "free", country: "NG" });
    console.log("  checkout_v2 for flaggate-smoke-user:", user.isFeatureEnabled("checkout_v2"));
  }
  flagsmith.close(); // stops the background environment refresh so the process exits
}
