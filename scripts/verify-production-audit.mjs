import { spawnSync } from "node:child_process";
import path from "node:path";
import process from "node:process";

const root = path.resolve(import.meta.dirname, "..");
const npmCli = process.env.npm_execpath;
if (!npmCli) throw new Error("npm_execpath is required for the production dependency audit");

function runNode(script, args = []) {
  const result = spawnSync(process.execPath, [script, ...args], {
    cwd: root,
    encoding: "utf8",
    windowsHide: true,
  });
  if (result.status !== 0) {
    throw new Error(
      `${path.basename(script)} failed: ${result.stderr || result.stdout || `exit ${result.status}`}`,
    );
  }
  return result.stdout.trim();
}

const patchProof = JSON.parse(
  runNode(path.join(root, "scripts", "patch-image-size-dos.mjs"), ["--check"]),
);
if (
  patchProof.version !== "2.0.2" ||
  patchProof.boxGuards !== 18 ||
  patchProof.icnsGuards !== 12 ||
  patchProof.sha256 !== "196f2a633a89c14358ca876e5201b905946816844dc8e771872f0faecf7cd78c"
) {
  throw new Error(`image-size mitigation proof drifted: ${JSON.stringify(patchProof)}`);
}

const auditResult = spawnSync(
  process.execPath,
  [npmCli, "audit", "--omit=dev", "--json"],
  { cwd: root, encoding: "utf8", windowsHide: true },
);
if (!auditResult.stdout.trim()) {
  throw new Error(`npm audit returned no JSON: ${auditResult.stderr || `exit ${auditResult.status}`}`);
}
const audit = JSON.parse(auditResult.stdout);
const vulnerabilities = audit.vulnerabilities ?? {};
const allowedAdvisories = new Set([
  "https://github.com/advisories/GHSA-w3rx-r6r6-pgpr",
  "https://github.com/advisories/GHSA-5p2g-fcmc-qvqq",
]);
const mitigated = [];
const unmitigated = [];

for (const [name, vulnerability] of Object.entries(vulnerabilities)) {
  if (!new Set(["high", "critical"]).has(vulnerability.severity)) continue;
  if (name === "image-size") {
    const advisoryUrls = vulnerability.via
      .filter((entry) => typeof entry === "object" && entry !== null)
      .map((entry) => entry.url);
    const dependencyNames = vulnerability.via.filter((entry) => typeof entry === "string");
    const exactKnownAdvisories =
      dependencyNames.length === 0 &&
      advisoryUrls.length === allowedAdvisories.size &&
      advisoryUrls.every((url) => allowedAdvisories.has(url));
    if (exactKnownAdvisories) {
      mitigated.push({ package: name, advisories: advisoryUrls, control: patchProof });
      continue;
    }
  }
  if (
    name === "vinext" &&
    vulnerability.via.length === 1 &&
    vulnerability.via[0] === "image-size"
  ) {
    mitigated.push({ package: name, advisories: ["transitive:image-size"], control: patchProof });
    continue;
  }
  unmitigated.push({ name, severity: vulnerability.severity, via: vulnerability.via });
}

if (unmitigated.length > 0) {
  throw new Error(`npm audit found unmitigated production vulnerabilities: ${JSON.stringify(unmitigated)}`);
}
process.stdout.write(
  `${JSON.stringify({ ok: true, unmitigatedHighOrCritical: 0, mitigated, audit: audit.metadata?.vulnerabilities ?? null })}\n`,
);
