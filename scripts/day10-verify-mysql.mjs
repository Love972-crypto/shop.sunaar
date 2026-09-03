import { spawn } from "node:child_process";

const npmCli = process.env.npm_execpath;
if (!npmCli) throw new Error("npm_execpath is unavailable; invoke through npm");

const runNpm = (args) =>
  new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [npmCli, ...args], {
      env: process.env,
      stdio: "inherit",
      windowsHide: true,
    });
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`npm ${args.join(" ")} failed (${signal ?? `exit ${code}`})`));
    });
  });

await runNpm(["run", "mysql:prepare"]);
await runNpm(["run", "test:mysql"]);
await runNpm(["run", "mysql:backup-restore"]);
process.stdout.write("Day 3 real-MySQL closure passed.\n");
