type SunaarBrandProps = {
  className?: string;
  alt?: string;
};

export function SunaarBrand({
  className = "",
  alt = "Sunaar The Jeweller, A STJ Venture",
}: SunaarBrandProps) {
  return (
    <span className={["sunaar-brand-lockup", className].filter(Boolean).join(" ")}>
      <img
        className="sunaar-brand-artwork"
        src="/images/sunaar/sunaar-brand-lockup.png"
        width={324}
        height={249}
        alt={alt}
        decoding="async"
      />
    </span>
  );
}
