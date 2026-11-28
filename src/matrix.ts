// Test matrix: a fixed set of TEST PERSONAS run through real Flagsmith evaluation. It shows which kinds
// of user would change behaviour. It does not count or sample real users.
import { Flagsmith } from "@flagsmith/nodejs";

interface Persona {
  label: string;
  identifier?: string; // no identifier = anonymous (environment flags only)
  traits?: Record<string, string | number | boolean>;
}

const PLANS = ["free", "pro", "enterprise"];
const COUNTRIES = ["US", "DE", "FR", "NG", "GB", "IN", "BR", "JP"];

// 1 anonymous + 25 identified test personas with varied traits. Trait names match what demo-shop sends.
// Fixed identifiers, so % split buckets are the same on every run.
export const PERSONAS: Persona[] = [
  { label: "anonymous" },
  ...Array.from({ length: 25 }, (_, n) => {
    const i = n + 1;
    const traits = { plan: PLANS[i % 3], country: COUNTRIES[i % 8], beta_tester: i % 5 === 0 };
    const label = `#${String(i).padStart(2, "0")} ${traits.plan} ${traits.country}${traits.beta_tester ? " beta" : ""}`;
    return { label, identifier: `flaggate-test-persona-${i}`, traits };
  }),
];

// Local evaluation: the SDK downloads the environment once and evaluates in-process, so no identities
// are created in Flagsmith and personas cost no API requests. Returns, per persona, whether the flag is ON.
export async function evaluateAll(serverKey: string, flag: string): Promise<boolean[]> {
  const flagsmith = new Flagsmith({ environmentKey: serverKey, enableLocalEvaluation: true });
  try {
    const results: boolean[] = [];
    for (const p of PERSONAS) {
      const flags = p.identifier
        ? await flagsmith.getIdentityFlags(p.identifier, p.traits)
        : await flagsmith.getEnvironmentFlags();
      results.push(flags.isFeatureEnabled(flag));
    }
    return results;
  } finally {
    flagsmith.close();
  }
}

// Up to 6 names are listed; longer lists become a count, naming the exceptions if there are few.
const MAX_LISTED = 6;
export function listOf(labels: string[]): string {
  if (labels.length === 0) return "none";
  if (labels.length === PERSONAS.length) return `all ${labels.length}`;
  if (labels.length <= MAX_LISTED) return labels.join(", ");
  const shortId = (label: string) => label.split(" ")[0]; // "#07 pro JP" -> "#07"
  const except = PERSONAS.map((p) => p.label).filter((l) => !labels.includes(l));
  const counted = `${labels.length} of ${PERSONAS.length}`;
  return except.length <= MAX_LISTED ? `${counted} (all except ${except.map(shortId).join(", ")})` : counted;
}

// Labels of personas whose result differs between two evaluations, split by direction.
export function flips(before: boolean[], after: boolean[]) {
  const on = PERSONAS.filter((_, i) => !before[i] && after[i]).map((p) => p.label);
  const off = PERSONAS.filter((_, i) => before[i] && !after[i]).map((p) => p.label);
  return { on, off };
}
