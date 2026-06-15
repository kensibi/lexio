export function LexioLogo({ size = "md" }: { size?: "sm" | "md" | "lg" }) {
  const sizes = { sm: 20, md: 28, lg: 36 };
  const px = sizes[size];
  const id = `lg-${size}`;
  return (
    <div className="flex items-center gap-2.5">
      <svg width={px} height={px} viewBox="0 0 28 28" fill="none">
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#7c3aed" />
            <stop offset="100%" stopColor="#a855f7" />
          </linearGradient>
        </defs>
        <rect width="28" height="28" rx="7" fill={`url(#${id})`} />
        <path
          d="M7 8h4v12H7V8zM13 8h8v4h-8V8zM13 14h6v4h-6v-4z"
          fill="white"
        />
      </svg>
      {size !== "sm" && (
        <span
          className="font-bold tracking-tight text-white"
          style={{ fontSize: size === "lg" ? 22 : 18 }}
        >
          Lexio
        </span>
      )}
    </div>
  );
}
