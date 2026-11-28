import { Flagsmith } from "@flagsmith/nodejs";

export interface ShopUser {
  id: string;
  plan: "free" | "pro";
  country: string;
  betaTester: boolean;
}

// Values used when Flagsmith can't be reached.
const FALLBACKS: Record<string, boolean> = {
  checkout_v2: true,
  search_v2: false,
};

const flagsmith = new Flagsmith({
  environmentKey: process.env.FLAGSMITH_SERVER_KEY!,
  enableLocalEvaluation: true,
  defaultFlagHandler: (featureName: string) => ({
    enabled: FALLBACKS[featureName] ?? false,
    isDefault: true,
    value: null,
  }),
});

async function isEnabled(flag: string, user?: ShopUser): Promise<boolean> {
  const flags = user
    ? await flagsmith.getIdentityFlags(user.id, {
        plan: user.plan,
        country: user.country,
        beta_tester: user.betaTester,
      })
    : await flagsmith.getEnvironmentFlags();
  return flags.isFeatureEnabled(flag);
}

export const isCheckoutV2On = (user?: ShopUser) => isEnabled("checkout_v2", user);
export const isSearchV2On = (user?: ShopUser) => isEnabled("search_v2", user);
