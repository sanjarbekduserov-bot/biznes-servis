// Belgi: sakkiz qirrali girih yulduzi (ikki kvadrat) — Registon koshinlaridan.
export function BrandMark({ size = 32 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <rect width="64" height="64" rx="16" fill="var(--lazurit)" />
      <g fill="none" stroke="#fff" strokeWidth="3.2" strokeLinejoin="round">
        <rect x="17" y="17" width="30" height="30" />
        <rect x="17" y="17" width="30" height="30" transform="rotate(45 32 32)" />
      </g>
      <circle cx="32" cy="32" r="5.5" fill="#2EC4B4" />
    </svg>
  );
}

// Kirish sahifasidagi yagona bezak: girih naqshi (8 qirrali yulduzlar va ular orasidagi xochlar)
export function GirihPattern() {
  return (
    <svg className="girih" aria-hidden="true">
      <defs>
        <pattern id="girih" width="96" height="96" patternUnits="userSpaceOnUse">
          <g fill="none" stroke="#fff" strokeWidth="1.4" strokeLinejoin="round">
            <rect x="30" y="30" width="36" height="36" />
            <rect x="30" y="30" width="36" height="36" transform="rotate(45 48 48)" />
            <circle cx="48" cy="48" r="9" />
            <path d="M0 48h22.5M73.5 48H96M48 0v22.5M48 73.5V96" />
            <path d="M0 0l12 12M96 0L84 12M0 96l12-12M96 96L84 84" />
          </g>
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill="url(#girih)" />
    </svg>
  );
}

// Bosh harflar: tirnoq va belgilar o'tkazib yuboriladi ('Kafe "Lazzat"' → "KL")
export const initials = (name: string) =>
  name.split(/\s+/).map((w) => w.match(/\p{L}|\p{N}/u)?.[0] ?? '').filter(Boolean).slice(0, 2).join('').toUpperCase() || '?';
