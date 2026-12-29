import type { CustomTestScenarioInput, CustomTestStepInput } from "@/types/review";

export const SCENARIO_PRESETS: Array<{
  id: string;
  label: string;
  scenario: CustomTestScenarioInput;
}> = [
  {
    id: "cta_verify",
    label: "Verify primary CTA & navigation",
    scenario: {
      name: "Primary Navigation & CTA Check",
      steps: [
        { action: "click", target: "a, button" },
        { action: "verify_text", target: "Contact" },
      ],
    },
  },
  {
    id: "pricing_flow",
    label: "Open Pricing & verify tier labels",
    scenario: {
      name: "Pricing Flow Check",
      steps: [
        { action: "click", target: "Pricing" },
        { action: "verify_text", target: "month" },
      ],
    },
  },
];

const VALID_STEP_ACTIONS = new Set<CustomTestStepInput["action"]>([
  "click",
  "fill",
  "verify_text",
  "navigate",
]);

/**
 * Validate and clamp user-supplied custom test scenarios to at most 2 scenarios
 * of 5 steps, ensuring `navigate` stays strictly same-origin.
 */
export function sanitizeCustomScenarios(
  raw: unknown,
  targetOriginUrl: string
): CustomTestScenarioInput[] {
  if (!Array.isArray(raw)) return [];
  let baseOrigin: string | null = null;
  try {
    baseOrigin = new URL(targetOriginUrl).origin;
  } catch {
    baseOrigin = null;
  }

  const out: CustomTestScenarioInput[] = [];
  for (const item of raw.slice(0, 2)) {
    if (!item || typeof item !== "object") continue;
    const obj = item as { name?: unknown; steps?: unknown };
    const name = String(obj.name || "")
      .trim()
      .slice(0, 80);
    if (!name || !Array.isArray(obj.steps)) continue;

    const cleanSteps: CustomTestStepInput[] = [];
    for (const s of obj.steps.slice(0, 5)) {
      if (!s || typeof s !== "object") continue;
      const stepObj = s as { action?: unknown; target?: unknown; value?: unknown };
      const action = String(stepObj.action || "").trim() as CustomTestStepInput["action"];
      if (!VALID_STEP_ACTIONS.has(action)) continue;

      let target = String(stepObj.target || "").trim().slice(0, 160);
      if (!target) continue;

      if (action === "navigate") {
        if (/^javascript:/i.test(target) || /^data:/i.test(target)) continue;
        if (baseOrigin) {
          try {
            const resolved = new URL(target, baseOrigin);
            if (resolved.origin !== baseOrigin) continue;
            target = resolved.pathname + resolved.search + resolved.hash;
          } catch {
            continue;
          }
        }
      }

      const value =
        stepObj.value !== undefined
          ? String(stepObj.value).trim().slice(0, 200)
          : undefined;
      cleanSteps.push({
        action,
        target,
        ...(value ? { value } : {}),
      });
    }

    if (cleanSteps.length > 0) {
      out.push({ name, steps: cleanSteps });
    }
  }
  return out;
}
