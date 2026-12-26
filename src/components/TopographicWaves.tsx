import React from "react";

export function TopographicWaves() {
  const lines = Array.from({ length: 46 }, (_, i) => {
    const y = i * 11 - 20;
    const amp = 24 + Math.sin(i * 0.25) * 18;
    const shift = Math.cos(i * 0.18) * 35;
    return `M -20 ${y} C ${140 + shift} ${y - amp}, ${320 - shift} ${y + amp}, 580 ${y - 8}`;
  });

  return (
    <svg
      viewBox="0 0 560 440"
      preserveAspectRatio="none"
      className="absolute inset-0 w-full h-full pointer-events-none"
      aria-hidden="true"
    >
      {lines.map((d, idx) => (
        <path
          key={idx}
          d={d}
          fill="none"
          stroke="#394982"
          strokeWidth="1"
          opacity="0.32"
        />
      ))}
    </svg>
  );
}
