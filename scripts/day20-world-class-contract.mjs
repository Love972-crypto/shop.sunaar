export const worldClassQualityGate = Object.freeze({
  id: "browser-world-class-quality",
  files: Object.freeze([
    "tests/e2e/route-integrity.spec.ts",
    "tests/e2e/accessibility.spec.ts",
    "tests/e2e/world-class-commerce.spec.ts",
  ]),
  projects: Object.freeze([
    "chrome-1440x900",
    "webkit-390x844-touch",
  ]),
  expectedTests: 196,
  maxSkipped: 2,
});
