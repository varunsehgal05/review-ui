import Link from "next/link";
import { BrandMark, LensIllustration } from "@/components/BrandMark";
import { QuickAuditForm } from "@/components/QuickAuditForm";

export function LandingPage() {
  return (
    <div id="top" className="min-h-screen flex flex-col bg-[#faf9f4] text-[#141b33]">
      {/* Header */}
      <header className="wrap-landing py-3.5 sm:py-4 border-b border-[#cbd0de] flex flex-wrap items-center justify-between gap-3 sm:gap-4">
        <Link href="/" className="no-underline shrink-0">
          <BrandMark />
        </Link>

        <nav
          aria-label="Primary"
          className="order-3 lg:order-2 w-full lg:w-auto flex flex-wrap items-center gap-x-4 gap-y-2 sm:gap-6 lg:gap-7 text-[13px] sm:text-[14px] text-[#141b33] pt-1 lg:pt-0"
        >
          <a href="#inside" className="hover:underline underline-offset-4 whitespace-nowrap">
            Inside a review
          </a>
          <Link href="/explore" className="hover:underline underline-offset-4 whitespace-nowrap">
            Explore gallery
          </Link>
          <Link href="/leaderboard" className="hover:underline underline-offset-4 whitespace-nowrap font-medium text-[#394982]">
            Leaderboard 🏆
          </Link>
          <Link href="/fleet" className="hover:underline underline-offset-4 whitespace-nowrap">
            Fleet &amp; Recipes
          </Link>
          <Link href="/compare" className="hover:underline underline-offset-4 whitespace-nowrap">
            Compare ⇄
          </Link>
          <Link href="/submit" className="hover:underline underline-offset-4 whitespace-nowrap">
            Request a review ↗
          </Link>
          <Link
            href="/r/portfolio-review-varun-sehgal#review"
            className="hover:underline underline-offset-4 whitespace-nowrap"
          >
            Sample report
          </Link>
        </nav>

        <Link
          href="/submit"
          className="order-2 lg:order-3 inline-flex items-center gap-1.5 rounded-[30px] border border-[#9aa4bf] px-4 py-1.5 text-[13px] font-medium text-[#141b33] hover:bg-[#eef1f8] transition-colors shrink-0"
        >
          Open desk ↗
        </Link>
      </header>

      {/* Hero */}
      <main className="flex-1">
        <section className="wrap-landing py-10 sm:py-14 lg:py-20 grid grid-cols-1 lg:grid-cols-2 gap-10 lg:gap-12 items-center">
          <div className="space-y-6 sm:space-y-7 animate-fade-rise min-w-0">
            <div className="inline-flex items-center gap-2.5 font-eyebrow text-[#394982]">
              <span
                className="inline-block w-[9px] h-[9px] rounded-full bg-[#e36d43]"
                aria-hidden="true"
              />
              <span>PILOT OPEN FOR REQUESTS</span>
            </div>

            <h1
              className="editorial-h1 text-[#141b33]"
              style={{ fontSize: "clamp(42px, 9.2vw, 96px)" }}
            >
              Your site,
              <br />
              through <em className="italic text-[#394982]">two lenses.</em>
            </h1>

            <p className="text-[16px] sm:text-[18px] leading-[1.6] text-[#4a5572] max-w-[475px]">
              We open your link in a real browser to review how people find
              their way through your work and what AI readers can pick up along
              the way.
            </p>

            <QuickAuditForm />

            <div className="flex flex-wrap items-center gap-6 pt-1 text-[14px]">
              <a
                href="#inside"
                className="font-medium text-[#141b33] underline underline-offset-4 decoration-[#9aa4bf] hover:decoration-[#141b33]"
              >
                See a sample ↓
              </a>
              <Link
                href="/explore"
                className="text-[#4a5572] hover:text-[#141b33] underline underline-offset-4"
              >
                Browse public reviews ↗
              </Link>
              <Link
                href="/compare"
                className="text-[#4a5572] hover:text-[#141b33] underline underline-offset-4"
              >
                Compare two sites ⇄
              </Link>
            </div>
          </div>

          <div className="flex justify-center lg:justify-end animate-fade-rise-delay-1">
            <LensIllustration />
          </div>
        </section>

        {/* Hero 4-Lens Capability Strip */}
        <section
          aria-label="What SiteScope inspects"
          className="wrap-landing pb-14 lg:pb-16"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            {[
              {
                eyebrow: "01 · TWO VIEWPORTS",
                title: "Desktop & Mobile Frames",
                desc: "Captures real 1440×900 desktop & 390×844 mobile frames at 1s, 3s, 10s, and settled states.",
              },
              {
                eyebrow: "02 · A–Z INTERACTION",
                title: "Every App, Tab & Button",
                desc: "Clicks through dock windows, nav dropdowns, tabs, and modals to verify live state changes.",
              },
              {
                eyebrow: "03 · VITALS & A11Y",
                title: "LCP, CLS & Axe Checks",
                desc: "Measures load timing, layout shift, keyboard focus traps, tap target sizing, and broken links.",
              },
              {
                eyebrow: "04 · AI DISCOVERY",
                title: "4-Depth Crawl & /llms.txt",
                desc: "Compares raw HTML against rendered JS output and generates ready-to-paste JSON-LD & AI fixes.",
              },
            ].map((item) => (
              <div
                key={item.eyebrow}
                className="card-lift rounded-[14px] border border-[#cbd0de] bg-[#fffefa] p-4 space-y-1.5"
              >
                <div className="font-eyebrow text-[10px] text-[#394982]">
                  {item.eyebrow}
                </div>
                <div className="font-editorial text-[19px] leading-snug text-[#141b33]">
                  {item.title}
                </div>
                <p className="text-[13px] leading-[1.5] text-[#4a5572]">
                  {item.desc}
                </p>
              </div>
            ))}
          </div>
        </section>

        {/* Section 01 / Inside a review */}
        <section
          id="inside"
          className="w-full bg-[#141b33] text-[#faf9f4] py-20 lg:py-24"
        >
          <div className="wrap-landing space-y-12">
            <div className="space-y-4 max-w-[660px]">
              <p className="font-eyebrow text-[#f5d565]">
                01 / INSIDE A REVIEW
              </p>
              <h2 className="editorial-h2 text-[44px] sm:text-[56px] text-[#faf9f4]">
                What comes through?
              </h2>
              <p className="text-[17px] leading-[1.6] text-[#cad2e6]">
                We look for a clear story, a decision you made, and what
                changed. Here’s how one site reads from two perspectives.
              </p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
              {/* Left Cool Mist Mockup Window */}
              <div className="lg:col-span-6 bg-[#c2cbe0] p-[7%] sm:p-[9%] rounded-[14px]">
                <div className="bg-[#faf9f4] text-[#141b33] rounded-[12px] shadow-xl border border-[#a1adc9] overflow-hidden">
                  <div className="px-4 py-3 border-b border-[#d4d8e4] flex items-center justify-between text-[12px] font-mono-meta text-[#4a5572]">
                    <div className="flex items-center gap-1.5" aria-hidden="true">
                      <span className="w-2.5 h-2.5 rounded-full bg-[#e36d43]" />
                      <span className="w-2.5 h-2.5 rounded-full bg-[#f5d565]" />
                      <span className="w-2.5 h-2.5 rounded-full bg-[#394982]" />
                    </div>
                    <span>Selected work</span>
                  </div>

                  <div className="p-6 sm:p-8 space-y-5">
                    <div className="font-eyebrow text-[#394982]">
                      PRODUCT DESIGN / 01
                    </div>

                    <h3 className="font-editorial text-[26px] leading-[1.15] text-[#141b33]">
                      Making train tickets easier to change
                    </h3>

                    {/* Tilted coral ticket card */}
                    <div className="-rotate-2 my-4 rounded-[10px] bg-[#ffb090] text-[#141b33] p-4 border border-[#d67a58] shadow-sm flex items-center justify-between gap-4">
                      <div>
                        <div className="font-eyebrow text-[10px] opacity-80">
                          RAIL PASS · FLEX
                        </div>
                        <div className="font-editorial text-[20px]">
                          London → York
                        </div>
                      </div>
                      <div
                        className="h-10 w-12 opacity-75"
                        aria-hidden="true"
                        style={{
                          backgroundImage:
                            "repeating-linear-gradient(90deg, #141b33 0px, #141b33 2px, transparent 2px, transparent 5px)",
                        }}
                      />
                    </div>

                    <span className="inline-flex items-center gap-1.5 text-[14px] font-medium text-[#141b33] border-b border-[#141b33] pb-0.5">
                      View project ↗
                    </span>
                  </div>
                </div>
              </div>

              {/* Right Illustrative Example */}
              <div className="lg:col-span-6 space-y-8">
                <div className="font-eyebrow text-[#f5d565]">
                  ILLUSTRATIVE EXAMPLE
                </div>

                <div className="space-y-2 border-l-2 border-[#f5d565] pl-5">
                  <h3 className="font-editorial text-[26px] text-[#faf9f4]">
                    Human review
                  </h3>
                  <p className="text-[16px] leading-[1.65] text-[#d5dcf0]">
                    “The title tells me which problem you tackled. I’d add one
                    sentence about the part you owned so I can see your
                    contribution before I open the project.”
                  </p>
                </div>

                <div className="space-y-2 border-l-2 border-[#e36d43] pl-5">
                  <h3 className="font-editorial text-[26px] text-[#faf9f4]">
                    AI readability
                  </h3>
                  <p className="text-[16px] leading-[1.65] text-[#d5dcf0]">
                    “Imagine the project opens only through a scripted button. A
                    reader following links could miss the case study. Try giving
                    it a direct URL and a short summary in the page HTML.”
                  </p>
                </div>

                <div className="pt-2">
                  <Link
                    href="/r/portfolio-review-varun-sehgal#review"
                    className="inline-flex items-center gap-2 rounded-full border border-[#f5d565] px-5 py-2.5 text-[14px] font-medium text-[#f5d565] hover:bg-[#f5d565] hover:text-[#141b33] transition-colors"
                  >
                    <span>Explore full sample report</span>
                    <span aria-hidden="true">↗</span>
                  </Link>
                </div>
              </div>
            </div>

            <div className="pt-8 border-t border-[#29345c] grid grid-cols-1 md:grid-cols-12 gap-4 items-baseline">
              <div className="md:col-span-4 font-eyebrow text-[#f5d565]">
                In your private report
              </div>
              <p className="md:col-span-8 text-[16px] text-[#d5dcf0]">
                Explore annotated screenshots, compare desktop and mobile, test
                four AI crawl depths, and try three prioritised changes. If you
                use a coding assistant, there’s a prompt tailored to your
                review.
              </p>
            </div>
          </div>
        </section>

        {/* Section 02 / What's next */}
        <section id="next" className="wrap-landing py-20 lg:py-24 space-y-12">
          <div className="space-y-3">
            <p className="font-eyebrow text-[#394982]">02 / WHAT’S NEXT</p>
            <h2 className="editorial-h2 text-[42px] sm:text-[54px] text-[#141b33]">
              From first look to <em className="italic text-[#394982]">second look.</em>
            </h2>
          </div>

          <div className="divide-y divide-[#d4d8e4] border-t border-b border-[#d4d8e4]">
            <div className="py-7 grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
              <div className="md:col-span-5 font-editorial text-[24px] text-[#141b33]">
                Already reviewed?
              </div>
              <p className="md:col-span-7 text-[16px] text-[#4a5572]">
                Sign in at{" "}
                <Link
                  href="/submit"
                  className="text-[#141b33] underline underline-offset-4"
                >
                  your review desk
                </Link>{" "}
                to open past private reports or inspect the{" "}
                <Link
                  href="/r/portfolio-review-varun-sehgal#review"
                  className="text-[#141b33] underline underline-offset-4"
                >
                  live sample report
                </Link>
                .
              </p>
            </div>

            <div className="py-7 grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
              <div className="md:col-span-5 flex items-center gap-3">
                <span className="font-editorial text-[24px] text-[#141b33]">
                  Open submissions
                </span>
                <span className="rounded-full bg-[#e8ecf5] px-2.5 py-0.5 font-mono-meta text-[10px] tracking-wider uppercase text-[#394982]">
                  LIVE
                </span>
              </div>
              <p className="md:col-span-7 text-[16px] text-[#4a5572]">
                <Link
                  href="/submit"
                  className="text-[#141b33] underline underline-offset-4"
                >
                  Submit any website URL ↗
                </Link>{" "}
                — portfolio, SaaS, landing page, or web app. Headless Chromium
                captures desktop & mobile frames and produces a complete
                dual-lens report automatically.
              </p>
            </div>

            <div className="py-7 grid grid-cols-1 md:grid-cols-12 gap-4 items-start">
              <div className="md:col-span-5 flex items-center gap-3">
                <span className="font-editorial text-[24px] text-[#141b33]">
                  Follow-up reviews
                </span>
                <span className="rounded-full bg-[#e8ecf5] px-2.5 py-0.5 font-mono-meta text-[10px] tracking-wider uppercase text-[#394982]">
                  LIVE
                </span>
              </div>
              <p className="md:col-span-7 text-[16px] text-[#4a5572]">
                Trigger a re-review directly from your report after shipping
                fixes to get a versioned comparison and updated accessibility
                scores.
              </p>
            </div>
          </div>
        </section>
      </main>

      {/* Footer */}
      <footer className="wrap-landing pt-8 pb-20 sm:pb-12 border-t border-[#cbd0de] flex flex-wrap items-center justify-between gap-4 text-[14px] text-[#4a5572]">
        <div className="flex items-center gap-4">
          <a href="#top" className="no-underline shrink-0">
            <BrandMark compact />
          </a>
          <span className="text-[13px] text-[#4a5572]">
            Dual-lens UX &amp; AI readability audits
          </span>
        </div>
        <nav
          aria-label="Footer navigation"
          className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[13px]"
        >
          <Link href="/submit" className="hover:text-[#141b33] underline underline-offset-4">
            Submit URL
          </Link>
          <Link href="/explore" className="hover:text-[#141b33] underline underline-offset-4">
            Explore
          </Link>
          <Link href="/leaderboard" className="hover:text-[#141b33] underline underline-offset-4">
            Leaderboard
          </Link>
          <Link href="/compare" className="hover:text-[#141b33] underline underline-offset-4">
            Compare
          </Link>
          <Link
            href="/r/portfolio-review-varun-sehgal#review"
            className="hover:text-[#141b33] underline underline-offset-4"
          >
            Sample report
          </Link>
          <Link href="/admin" className="hover:text-[#141b33] underline underline-offset-4">
            Admin desk
          </Link>
        </nav>
      </footer>
    </div>
  );
}
