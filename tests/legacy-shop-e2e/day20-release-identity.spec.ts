import { expect, test } from "@playwright/test";

const storefrontUrl = process.env.PLAYWRIGHT_STOREFRONT_URL ?? "http://127.0.0.1:3200";
const adminUrl = process.env.PLAYWRIGHT_ADMIN_URL ?? "http://127.0.0.1:3201";
const apiUrl = process.env.PLAYWRIGHT_API_URL ?? "http://127.0.0.1:4200";

test("production services expose the immutable Day 20 commit and build identity", async ({ request }) => {
  const expectedCommit = process.env.RELEASE_COMMIT;
  const expectedBuildId = process.env.SUNAAR_BUILD_ID;
  expect(expectedCommit, "verifier must bind the release commit before building").toMatch(/^[0-9a-f]{40}$/u);
  expect(expectedBuildId, "verifier must bind one deterministic build id").toBe(
    `day20-${expectedCommit?.slice(0, 12)}`,
  );

  for (const [service, url] of [
    ["storefront", `${storefrontUrl}/favicon.ico`],
    ["admin", `${adminUrl}/favicon.ico`],
  ] as const) {
    const response = await request.get(url);
    expect(response.ok(), `${service} identity route`).toBe(true);
    expect(response.headers()["x-sunaar-release-commit"], `${service} release commit`).toBe(expectedCommit);
    expect(response.headers()["x-sunaar-build-id"], `${service} build id`).toBe(expectedBuildId);
  }

  const ready = await request.get(`${apiUrl}/v1/ready`);
  expect(ready.ok(), "API readiness identity route").toBe(true);
  const payload = await ready.json();
  expect(payload.data.releaseCommit).toBe(expectedCommit);
  expect(payload.data.buildId).toBe(expectedBuildId);
});
