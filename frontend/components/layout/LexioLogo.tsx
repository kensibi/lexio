export function LexioLogo({ size = "md" }: { size?: "sm" | "md" | "lg" }) {
  const sizes = { sm: 20, md: 28, lg: 36 };
  const px = sizes[size];
  return (
    <div className="flex items-center gap-2.5">
      <svg width={px} height={px} viewBox="0 0 28 28" fill="none">
        <rect width="28" height="28" rx="7" fill="#00d4a8" />
        <path
          d="M7 9.5h14M7 14h10M7 18.5h14"
          stroke="#0b0e14"
          strokeWidth="2.25"
          strokeLinecap="round"
        />
      </svg>
      {size !== "sm" && (
        <span
          className="font-bold tracking-tight text-foreground"
          style={{ fontSize: size === "lg" ? 22 : 18 }}
        >
          Lexio
        </span>
      )}
    </div>
  );
}
