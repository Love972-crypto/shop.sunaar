import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

const root = path.resolve(import.meta.dirname, "..");
const guardPath = path.join(root, "scripts", "day10-native-process-guard.ps1");

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function runPowerShell(environment) {
  const command = [
    ". $env:DAY10_GUARD_PATH",
    "$tracked = Get-Process -Id ([int]$env:DAY10_TARGET_PID)",
    "Write-TrackedProcess $tracked $env:DAY10_KIND $env:DAY10_METADATA_PATH",
    "if ($env:DAY10_STALE_FIELD -eq 'time') {",
    "  $metadata = Get-Content -LiteralPath $env:DAY10_METADATA_PATH -Raw | ConvertFrom-Json",
    "  $metadata.startTimeUtcTicks = '0'",
    "  $metadata | ConvertTo-Json -Compress | Set-Content -LiteralPath $env:DAY10_METADATA_PATH -Encoding utf8",
    "}",
    "if ($env:DAY10_STALE_FIELD -eq 'path') {",
    "  $metadata = Get-Content -LiteralPath $env:DAY10_METADATA_PATH -Raw | ConvertFrom-Json",
    "  $metadata.executablePath = $metadata.executablePath + '.mismatch'",
    "  $metadata | ConvertTo-Json -Compress | Set-Content -LiteralPath $env:DAY10_METADATA_PATH -Encoding utf8",
    "}",
    "Stop-TrackedProcess $env:DAY10_METADATA_PATH",
  ].join("\n");
  return new Promise((resolve, reject) => {
    const output = [];
    const child = spawn("powershell.exe", ["-NoProfile", "-Command", command], {
      cwd: root,
      env: { ...process.env, DAY10_GUARD_PATH: guardPath, ...environment },
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout.on("data", (chunk) => output.push(chunk.toString()));
    child.stderr.on("data", (chunk) => output.push(chunk.toString()));
    child.once("error", reject);
    child.once("exit", (code) => {
      if (code === 0) resolve(output.join(""));
      else reject(new Error(`PowerShell guard probe exited ${code}: ${output.join("")}`));
    });
  });
}

function dummyProcess() {
  return spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
    windowsHide: true,
    stdio: "ignore",
  });
}

test(
  "tracked process guard stops only the exact executable/start-time identity",
  { skip: process.platform !== "win32" },
  async (context) => {
    const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), "sunaar-process-guard-"));
    const owned = dummyProcess();
    const stale = dummyProcess();
    context.after(async () => {
      if (owned.exitCode === null) owned.kill();
      if (stale.exitCode === null) stale.kill();
      await rm(temporaryRoot, { recursive: true, force: true });
    });

    await wait(150);
    await runPowerShell({
      DAY10_TARGET_PID: String(owned.pid),
      DAY10_METADATA_PATH: path.join(temporaryRoot, "owned.json"),
      DAY10_STALE_FIELD: "none",
      DAY10_KIND: "node-mailpit-api-compatible",
    });
    const ownedDeadline = Date.now() + 3_000;
    while (owned.exitCode === null && Date.now() < ownedDeadline) await wait(25);
    assert.notEqual(owned.exitCode, null, "the exact tracked helper process should stop");

    const warning = await runPowerShell({
      DAY10_TARGET_PID: String(stale.pid),
      DAY10_METADATA_PATH: path.join(temporaryRoot, "stale.json"),
      DAY10_STALE_FIELD: "path",
      DAY10_KIND: "node-mailpit-api-compatible",
    });
    await wait(100);
    assert.equal(stale.exitCode, null, "a mismatched executable path must not be stopped");
    assert.match(warning, /Refusing to stop PID/u);

    const staleTimeWarning = await runPowerShell({
      DAY10_TARGET_PID: String(stale.pid),
      DAY10_METADATA_PATH: path.join(temporaryRoot, "stale-time.json"),
      DAY10_STALE_FIELD: "time",
      DAY10_KIND: "node-mailpit-api-compatible",
    });
    await wait(100);
    assert.equal(stale.exitCode, null, "a stale/reused PID start time must not be stopped");
    assert.match(staleTimeWarning, /Refusing to stop PID/u);
  },
);

test("mail-only lifecycle action cannot stop MySQL", async () => {
  const servicePath = path.join(root, "scripts", "day10-native-services.ps1");
  const source = await readFile(servicePath, "utf8");
  const start = source.indexOf('if ($Action -eq "StopMailCapture")');
  const end = source.indexOf("\nforeach ($required", start);
  assert.ok(start > 0 && end > start, "StopMailCapture must be a dedicated pre-bootstrap action");
  const action = source.slice(start, end);
  assert.match(action, /Stop-MailCapture/u);
  assert.doesNotMatch(action, /mysqlAdmin|\bshutdown\b/u);
});
