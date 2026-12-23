export function KhataLogo({ compact = false }: { compact?: boolean }) {
  const size = compact ? 36 : 48;
  return (
    <img
      src="/khata-logo.png"
      width={size}
      height={size}
      alt=""
      className={compact ? "shrink-0 rounded-lg" : "shrink-0 rounded-xl"}
    />
  );
}
