import type { AnimationSuggestion, ReportData } from "@/types/review";

export function buildAnimationSuggestions(report: ReportData): AnimationSuggestion[] {
  const existing = report.diagnostics.animationSuggestions;
  if (existing && existing.length > 0) return existing;

  const isPortfolio = report.siteCategory === "portfolio";
  const hasLoader = Boolean(report.diagnostics.loadingScreenReview?.detected);
  const cls = report.diagnostics.webVitals?.cls ?? 0;
  const projectsCount = report.diagnostics.projectReview?.projects.length ?? 0;

  return [
    {
      id: "anim-hero",
      where: "Hero Headline, Subtitle & Primary CTA",
      animationType: "Staggered Fade + 12px Slide-Up (GPU Transform)",
      trigger: "Immediately on first paint (0ms -> 280ms, no blocking delay)",
      durationAndEasing: "280ms · cubic-bezier(0.22, 1, 0.36, 1)",
      howItWorks:
        "Animates only GPU-composited `opacity` (0 -> 1) and `transform: translateY(12px -> 0)` across headline, 1-line pitch, and main buttons spaced 60ms apart. Because layout dimensions stay fixed, Core Web Vitals CLS remains 0.00.",
      whyItHelps:
        cls > 0.1
          ? `Eliminates layout jump (your current CLS is ${cls}) while leading the visitor's eye straight to your headline and CTA.`
          : "Creates an intentional editorial entrance on load without delaying Largest Contentful Paint (LCP).",
      previewEffect: "fade_rise",
      codeSnippet: `.hero-stagger {
  animation: ssFadeRise 280ms cubic-bezier(0.22, 1, 0.36, 1) both;
}
@keyframes ssFadeRise {
  from { opacity: 0; transform: translateY(12px); }
  to   { opacity: 1; transform: translateY(0); }
}
@media (prefers-reduced-motion: reduce) {
  .hero-stagger { animation: none; }
}`,
    },
    {
      id: "anim-projects",
      where:
        projectsCount > 0
          ? `Project Cards & Case Study Grid (${projectsCount} detected)`
          : isPortfolio
            ? "Portfolio Case Study Cards & Interactive Folder Tiles"
            : "Feature & Product Showcase Cards",
      animationType: "Elevation Hover Lift + Image Scale (1.03×) + Scroll Reveal",
      trigger: "On pointer hover, keyboard :focus-visible, and first scroll-into-view",
      durationAndEasing: "220ms · cubic-bezier(0.2, 0.8, 0.2, 1)",
      howItWorks:
        "Applies `translateY(-4px)` with a subtle box-shadow expansion on the card container while scaling the inner preview image `scale(1.03)` inside `overflow: hidden`. Scroll reveal triggers once via `IntersectionObserver` (`threshold: 0.15`).",
      whyItHelps:
        "Visually signals which project cards or folders are clickable before a recruiter hovers away — turning static previews into inviting interactive targets.",
      previewEffect: "card_lift",
      codeSnippet: `.project-card {
  transition: transform 220ms cubic-bezier(0.2, 0.8, 0.2, 1), box-shadow 220ms ease;
}
.project-card:hover,
.project-card:focus-visible {
  transform: translateY(-4px);
  box-shadow: 0 14px 30px -12px rgba(20, 27, 51, 0.18);
}`,
    },
    {
      id: "anim-dock",
      where: "Navigation Links, App Dock Icons & Filter Tabs",
      animationType: "Spring Hover Scale + Shared Sliding Active Indicator",
      trigger: "On hover, tab switch, or keyboard focus",
      durationAndEasing: "180ms · spring / cubic-bezier(0.34, 1.56, 0.64, 1)",
      howItWorks:
        "Active tab indicator slides horizontally using `transform` (or Framer Motion `layoutId='active-pill'`) while hovered dock icons pop `scale(1.12)` with an instant floating label tooltip (`opacity` + `translateY`).",
      whyItHelps:
        "Makes OS-style docks and section switchers feel crisp and responsive so visitors immediately know which view or window is active.",
      previewEffect: "dock_spring",
      codeSnippet: `.dock-icon {
  transition: transform 180ms cubic-bezier(0.34, 1.56, 0.64, 1);
  will-change: transform;
}
.dock-icon:hover {
  transform: translateY(-4px) scale(1.12);
}`,
    },
    {
      id: "anim-loader",
      where: hasLoader
        ? "Loading / Boot Splash Handoff to Main View"
        : "Page / Modal Open & Route Transition",
      animationType: "Fast Crossfade Exit + Background Prefetch",
      trigger: hasLoader
        ? "Auto-exit after <= 1.2s (or immediately on click / Esc / reduced motion)"
        : "When opening project drawers, modals, or route transitions",
      durationAndEasing: "240ms · ease-out fade (`pointer-events: none` on exit)",
      howItWorks:
        "Never block the DOM on a timer loop: keep the real main hero pre-rendered underneath (`opacity: 1`), crossfade the overlay out (`opacity: 1 -> 0` + slight `scale(0.985)`), and immediately remove pointer-blocking with `visibility: hidden` after 240ms. Honor `prefers-reduced-motion` by skipping the splash completely.",
      whyItHelps:
        hasLoader
          ? `Reduces perceived wait time (your loader held for ${Math.round((report.diagnostics.loadingScreenReview?.durationMs ?? 1500) / 100) / 10}s) so visitors never assume the site is stuck.`
          : "Gives windows and dialogs a tactile physical feel while keeping the page navigable immediately.",
      previewEffect: "crossfade",
      codeSnippet: `.overlay-exit {
  opacity: 0;
  transform: scale(0.985);
  pointer-events: none;
  transition: opacity 240ms ease-out, transform 240ms ease-out;
}`,
    },
    {
      id: "anim-buttons",
      where: "Buttons, Contact CTAs, Forms & Loading States",
      animationType: "Tactile Press Scale (`0.97×`) + Inline Button Spinner Morph",
      trigger: "On `:active` click/tap and async form submission",
      durationAndEasing: "120ms press · 180ms color/spinner fade",
      howItWorks:
        "Adds `active:scale-[0.97]` so every button press registers physically on desktop and touchscreens, then smoothly swaps label state to an inline spinner (`disabled`) during network actions so users never double-click.",
      whyItHelps:
        "Eliminates 'did my click register?' uncertainty on submit buttons, contact links, and download triggers.",
      previewEffect: "tactile_press",
      codeSnippet: `.btn-tactile {
  transition: transform 120ms ease, background-color 180ms ease;
}
.btn-tactile:active {
  transform: scale(0.97);
}`,
    },
  ];
}
