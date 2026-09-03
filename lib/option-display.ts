export function formatOptionValues(optionValues: Record<string, string>): string {
  return Object.entries(optionValues)
    .map(([key, value]) => {
      const label = key
        .split("_")
        .map((part) => `${part.slice(0, 1).toUpperCase()}${part.slice(1)}`)
        .join(" ");
      return `${label} ${value}`;
    })
    .join(" · ");
}
