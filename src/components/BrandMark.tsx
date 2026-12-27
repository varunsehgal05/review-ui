import React from "react";

export function BrandMark({
  className = "",
  compact = false,
}: {
  className?: string;
  compact?: boolean;
}) {
  const size = compact ? 32 : 40;
  return (
    <span className={`inline-flex items-center gap-2.5 brand-link ${className}`}>
      <svg
        width={size}
        height={size}
        viewBox="0 0 40 40"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="brand-mark-svg shrink-0"
        aria-hidden="true"
      >
        <rect x="2" y="2" width="36" height="36" rx="11" fill="#141b33" />
        {/* Viewfinder corner brackets */}
        <path
          d="M10 15V11C10 10.4477 10.4477 10 11 10H15M25 10H29C29.5523 10 30 10.4477 30 11V15M30 25V29C30 29.5523 29.5523 30 29 30H25M15 30H11C10.4477 30 10 29.5523 10 29V25"
          stroke="#e8ecf5"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
        {/* Dual-lens aperture */}
        <g className="brand-mark-iris">
          <circle cx="20" cy="20" r="6.2" stroke="#f5d565" strokeWidth="2" />
          <circle cx="20" cy="20" r="2.2" fill="#f5d565" />
        </g>
        <circle cx="31" cy="9" r="2.8" fill="#e36d43" />
      </svg>
      <span
        data-no-translate="true"
        className={`${
          compact ? "text-[21px]" : "text-[25px]"
        } font-semibold text-[#141b33] leading-none`}
        style={{ letterSpacing: "-1.2px" }}
      >
        SiteScope
      </span>
    </span>
  );
}

export function LensIllustration() {
  const rings = Array.from({ length: 14 }, (_, i) => i);
  return (
    <svg
      viewBox="0 0 600 540"
      className="w-full h-auto max-w-[300px] sm:max-w-[440px] lg:max-w-[600px]"
      role="img"
      aria-label="Geometric SiteScope viewfinder and dual-lens orbital diagram"
    >
      <defs>
        <radialGradient id="scopeGlow" cx="50%" cy="50%" r="55%">
          <stop offset="0%" stopColor="#f5d565" stopOpacity="0.55" />
          <stop offset="55%" stopColor="#c2cbe0" stopOpacity="0.38" />
          <stop offset="100%" stopColor="#faf9f4" stopOpacity="0" />
        </radialGradient>
      </defs>

      <rect width="600" height="540" rx="28" fill="#eef1f8" />
      <circle cx="300" cy="270" r="230" fill="url(#scopeGlow)" />

      {/* Precision viewfinder grid */}
      <rect
        x="76"
        y="78"
        width="448"
        height="384"
        rx="24"
        fill="none"
        stroke="#c2cbe0"
        strokeWidth="1.2"
        strokeDasharray="6 6"
      />
      <line x1="300" y1="60" x2="300" y2="480" stroke="#c2cbe0" strokeWidth="1" />
      <line x1="60" y1="270" x2="540" y2="270" stroke="#c2cbe0" strokeWidth="1" />

      <g className="animate-orbit-slow">
        {rings.map((i) => {
          const r = 205 - i * 11;
          const stroke =
            i % 4 === 0 ? "#f5d565" : i % 2 === 0 ? "#394982" : "#7e8cb5";
          return (
            <circle
              key={i}
              cx="300"
              cy="270"
              r={Math.max(r, 24)}
              fill="none"
              stroke={stroke}
              strokeWidth={i === 0 ? 2.2 : 1.2}
              opacity={0.8 - i * 0.03}
              strokeDasharray={i % 3 === 0 ? "18 8" : undefined}
            />
          );
        })}
      </g>

      {/* Overlapping dual-lens arcs */}
      <circle
        cx="265"
        cy="270"
        r="110"
        fill="none"
        stroke="#141b33"
        strokeWidth="2"
        opacity="0.75"
      />
      <circle
        cx="335"
        cy="270"
        r="110"
        fill="none"
        stroke="#394982"
        strokeWidth="2"
        opacity="0.75"
      />

      {/* Core aperture */}
      <circle cx="300" cy="270" r="54" fill="#141b33" />
      <circle cx="300" cy="270" r="27" fill="#f5d565" />
      <circle cx="300" cy="270" r="9" fill="#141b33" />

      {/* Calibration pins */}
      <circle cx="155" cy="186" r="6" fill="#e36d43" />
      <circle cx="445" cy="354" r="6" fill="#e36d43" />
      <circle cx="398" cy="158" r="4.5" fill="#394982" />
      <circle cx="198" cy="382" r="4.5" fill="#f5d565" stroke="#141b33" strokeWidth="1.4" />

      <text
        x="28"
        y="36"
        fontFamily="Menlo, monospace"
        fontSize="11"
        letterSpacing="1.4"
        fill="#4a5572"
      >
        LENS 01 · HUMAN UX
      </text>
      <text
        x="572"
        y="514"
        textAnchor="end"
        fontFamily="Menlo, monospace"
        fontSize="11"
        letterSpacing="1.4"
        fill="#4a5572"
      >
        LENS 02 · AI READABILITY
      </text>
    </svg>
  );
}
