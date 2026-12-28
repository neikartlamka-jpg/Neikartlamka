/** Vertical selvedge: the woven edge of a puan, running down the side of a panel. Brand detail only. */
export function SelvedgeBand({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" focusable="false" className={className} width="8" height="100%" preserveAspectRatio="none">
      <defs>
        <pattern id="tb-selvedge-v" width="8" height="24" patternUnits="userSpaceOnUse">
          <rect width="8" height="24" className="fill-ink" />
          <rect x="2.67" width="2.67" height="24" className="fill-navy" />
          <path d="M4 0 L2.67 6 L4 12 L2.67 18 L4 24" className="stroke-thread" strokeWidth="1" fill="none" />
          <rect x="2.67" y="11" width="2.67" height="2" className="fill-canvas" opacity="0.5" />
        </pattern>
      </defs>
      <rect width="8" height="100%" fill="url(#tb-selvedge-v)" />
    </svg>
  );
}
