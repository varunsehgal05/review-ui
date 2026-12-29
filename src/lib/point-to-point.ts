import type {
  AtoZElementCheck,
  AtoZAuditSummary,
  DesignNote,
  FunnelPathAudit,
  ReportData,
} from "@/types/review";

export type PinCategory = "all" | "buttons" | "layout" | "accessibility" | "performance";

export function classifyPinCategory(text: string): Exclude<PinCategory, "all"> {
  const low = (text || "").toLowerCase();
  if (/\b(axe|wcag|contrast|aria|focus|keyboard|alt|label|screen reader)\b/.test(low)) {
    return "accessibility";
  }
  if (/\b(cta|button|click|tab|hover|hitbox|tap target|dock|nav|link|no-op|menu)\b/.test(low)) {
    return "buttons";
  }
  if (/\b(lcp|cls|speed|load|slow|weight|render|raw html|og|llms|schema|seo)\b/.test(low)) {
    return "performance";
  }
  return "layout";
}

export function buildButtonSuggestedFix(params: {
  label: string;
  selector?: string;
  outcome: AtoZElementCheck["outcome"];
  hitboxPx?: { width: number; height: number };
  hoverFeedback?: boolean;
  focusVisible?: boolean;
  missingA11yLabel?: boolean;
}): string | undefined {
  const {
    label,
    selector = "button",
    outcome,
    hitboxPx,
    hoverFeedback,
    focusVisible,
    missingA11yLabel,
  } = params;
  const snippets: string[] = [];
  if (outcome === "no_op") {
    snippets.push(`/* Wire click handler or real route on "${label}" */\n${selector} { cursor: pointer; }`);
  }
  if (hitboxPx && (hitboxPx.width < 44 || hitboxPx.height < 44)) {
    snippets.push(
      `/* Expand touch hitbox from ${hitboxPx.width}×${hitboxPx.height}px to >= 44×44px */\n${selector} { min-width: 44px; min-height: 44px; }`
    );
  }
  if (hoverFeedback === false) {
    snippets.push(
      `/* Add clear hover state */\n${selector}:hover { transform: translateY(-1px); opacity: 0.92; transition: all 150ms ease; }`
    );
  }
  if (focusVisible === false) {
    snippets.push(
      `/* Add keyboard focus ring */\n${selector}:focus-visible { outline: 2px solid #394982; outline-offset: 2px; }`
    );
  }
  if (missingA11yLabel) {
    snippets.push(`<button aria-label="${label || "Action button"}">...</button>`);
  }
  return snippets.length > 0 ? snippets.join("\n\n") : undefined;
}

export function buildFunnelAuditSummary(params: {
  category: string;
  items: AtoZElementCheck[];
  subPagesCount: number;
  hasResumeOrCta: boolean;
  hasContactOrEmail: boolean;
}): FunnelPathAudit {
  const { category, items, subPagesCount, hasResumeOrCta, hasContactOrEmail } = params;
  const meaningfulOpened = items
    .filter(
      (i) =>
        i.responsive &&
        (i.kind === "app" || i.kind === "tab" || i.kind === "button") &&
        !/\b(dismiss|cookie|banner|accept all)\b/i.test(i.label)
    )
    .slice(0, 2);
  const routes = items.filter((i) => i.responsive && (i.kind === "route" || i.kind === "external")).slice(0, 2);
  const noOps = items.filter((i) => i.outcome === "no_op" || i.outcome === "error");

  const trail: string[] = ["1. Hero arrival"];
  if (meaningfulOpened[0]) trail.push(`2. Opened "${meaningfulOpened[0].label}"`);
  else if (routes[0]) trail.push(`2. Visited "${routes[0].label}"`);
  if (hasResumeOrCta) {
    trail.push(
      category === "portfolio"
        ? `${trail.length + 1}. Found Résumé / Work proof`
        : category === "other"
          ? `${trail.length + 1}. Found Primary Reference Link`
          : `${trail.length + 1}. Found Primary CTA / Pricing`
    );
  }
  if (hasContactOrEmail) trail.push(`${trail.length + 1}. Reached Contact / Action`);

  const deadEnds = noOps.length;
  const maxClicksToGoal = hasResumeOrCta || trail.length >= 2 ? Math.min(4, Math.max(2, trail.length)) : 5;
  const verdict: FunnelPathAudit["verdict"] =
    deadEnds <= 1 && trail.length >= 2
      ? "smooth"
      : deadEnds <= 4 && trail.length >= 2
        ? "moderate_friction"
        : "high_friction";

  const summary =
    verdict === "smooth"
      ? `Smooth ${trail.length}-step journey (${subPagesCount} sub-routes verified, ${deadEnds} dead end(s)). First-time visitors can convert in ${maxClicksToGoal} clicks.`
      : `Visitors hit ${deadEnds} dead-end or unresponsive button(s) while navigating key proof & CTA screens.`;

  return {
    goal:
      category === "portfolio"
        ? "Hero → Work / Project → Résumé → Contact"
        : category === "other"
          ? "Hero → Core Information → Reference Link"
          : "Hero → Value / Demo → Pricing → Sign Up / CTA",
    stepsCount: trail.length,
    deadEnds,
    maxClicksToGoal,
    verdict,
    trail,
    summary,
  };
}

export interface InteractiveFixChecklistItem {
  id: string;
  label: string;
  category: Exclude<PinCategory, "all">;
  estimatedPointGain: number;
  selectorOrTarget?: string;
  whereLabel: string;
  whatToDo: string;
  codeSnippet?: string;
  jumpSection?: "review" | "atoz" | "agents";
  jumpNoteIndex?: number;
  jumpMobilePins?: boolean;
}

export function extractFixChecklistItems(report: ReportData): InteractiveFixChecklistItem[] {
  const out: InteractiveFixChecklistItem[] = [];
  const notes: DesignNote[] = report.review?.notes || [];

  notes.slice(0, 5).forEach((note, idx) => {
    const firstPin = note.pins?.[0];
    const pinCoords =
      firstPin && typeof firstPin.x === "number" && typeof firstPin.y === "number"
        ? `at x:${Math.round(firstPin.x)}%, y:${Math.round(firstPin.y)}%`
        : "";
    const figLoc = note.figureLabel ? `${note.figureLabel}` : `Note ${note.index}`;
    const whereLabel = firstPin?.label
      ? `${figLoc} · ${firstPin.label}${pinCoords ? ` (${pinCoords})` : ""}`
      : `${figLoc} · ${note.title}`;

    out.push({
      id: `note-${note.index}`,
      label: `${note.index}. ${note.title}`,
      category: classifyPinCategory(`${note.title} ${note.recommendation}`),
      estimatedPointGain: idx < 2 ? 22 : 14,
      selectorOrTarget: firstPin?.label || note.figureLabel,
      whereLabel,
      whatToDo: note.recommendation || note.body,
      codeSnippet: note.codeFix || note.rewriteAfter,
      jumpSection: "review",
      jumpNoteIndex: idx,
    });
  });

  const aToZ: AtoZAuditSummary | undefined = report.diagnostics?.aToZAudit;
  if (aToZ) {
    const deadBtns = aToZ.items.filter((i) => !i.responsive || i.outcome === "no_op").slice(0, 3);
    deadBtns.forEach((btn, i) => {
      const boxCoords =
        btn.boundsPct && typeof btn.boundsPct.x === "number"
          ? ` at x:${Math.round(btn.boundsPct.x)}%, y:${Math.round(btn.boundsPct.y)}%`
          : "";
      out.push({
        id: `atoz-dead-${i}`,
        label: `Fix dead/unresponsive "${btn.label}" (${btn.kind})`,
        category: "buttons",
        estimatedPointGain: 15,
        selectorOrTarget: btn.selector || btn.label,
        whereLabel: `${btn.parentApp ? `Inside "${btn.parentApp}" → ` : "Main page → "}${btn.selector ? `${btn.selector}` : btn.kind}${boxCoords}`,
        whatToDo:
          btn.aiInsight ||
          btn.detail ||
          `Attach a working click handler, valid route, or accessible feedback state to "${btn.label}".`,
        codeSnippet: btn.suggestedFix,
        jumpSection: "atoz",
      });
    });

    const smallTapItems = aToZ.items.filter(
      (i) => i.hitboxPx && (i.hitboxPx.width < 44 || i.hitboxPx.height < 44)
    );
    const smallTapCount = aToZ.smallTouchTargetsCount ?? smallTapItems.length;
    if (smallTapCount > 0) {
      const sampleNames = smallTapItems
        .slice(0, 4)
        .map(
          (t) =>
            `"${t.label}" (${t.hitboxPx?.width ?? "?"}×${t.hitboxPx?.height ?? "?"}px${t.selector ? ` · ${t.selector}` : ""})`
        )
        .join(", ");
      const firstSmall = smallTapItems[0];
      out.push({
        id: "atoz-touch-targets",
        label: `Enlarge ${smallTapCount} button/link touch target(s) to >= 44×44px`,
        category: "buttons",
        estimatedPointGain: Math.min(28, smallTapCount * 7),
        selectorOrTarget: sampleNames || "Header / dock / inline buttons (<44px)",
        whereLabel: sampleNames
          ? `Interactive controls: ${sampleNames}${smallTapItems.length > 4 ? ` (+${smallTapItems.length - 4} more)` : ""}`
          : "Compact nav/icon controls inspected during A–Z crawl",
        whatToDo:
          "Increase padding or min-width/min-height to at least 44×44px so touch & mouse users can tap reliably without misclicks.",
        codeSnippet:
          firstSmall?.suggestedFix ||
          `${firstSmall?.selector || "button, a" } {\n  min-width: 44px;\n  min-height: 44px;\n}`,
        jumpSection: "atoz",
      });
    }

    const brokenForms = (aToZ.formChecks || []).filter((f) => f.verdict !== "good");
    if (brokenForms.length > 0) {
      out.push({
        id: "atoz-forms",
        label: `Add accessible labels & validation on "${brokenForms[0].label}" form`,
        category: "accessibility",
        estimatedPointGain: 18,
        selectorOrTarget: `Form "${brokenForms[0].label}" (${brokenForms[0].fieldCount} fields)`,
        whereLabel: `On-page <form> "${brokenForms[0].label}" (${brokenForms[0].fieldCount} input field(s))`,
        whatToDo:
          brokenForms[0].validationMessage ||
          "Add explicit <label for=...> or aria-label attributes and required validation feedback.",
        jumpSection: "atoz",
      });
    }

    const badMobilePins = (aToZ.mobilePins || []).filter((p) => p.severity !== "ok").slice(0, 2);
    badMobilePins.forEach((mp, idx) => {
      out.push({
        id: `mob-pin-${idx}`,
        label: `Mobile Pin #${mp.number}: ${mp.label}`,
        category: "layout",
        estimatedPointGain: 14,
        selectorOrTarget: mp.selector || `Mobile x:${Math.round(mp.x)}% y:${Math.round(mp.y)}%`,
        whereLabel: `Mobile 390×844 viewport · Pin #${mp.number} (${mp.selector || "control"} at x:${Math.round(mp.x)}%, y:${Math.round(mp.y)}%)`,
        whatToDo: `${mp.issue} — ${mp.fix}`,
        jumpSection: "review",
        jumpMobilePins: true,
      });
    });
  }

  return out;
}
