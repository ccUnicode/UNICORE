import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError, authorizedJson, postJson } from "./auth-client";

const payload = { ok: true };
type FetchInput = Parameters<typeof fetch>[0];
const clients = {
  authorizedJson: (timeoutMs?: number) =>
    authorizedJson<typeof payload>("/test", "token", {}, timeoutMs),
  postJson: (timeoutMs?: number) =>
    postJson<typeof payload>("/test", payload, timeoutMs),
};

for (const [name, request] of Object.entries(clients)) {
  test(`${name} reports a timeout and aborts fetch`, async (context) => {
    let signal: AbortSignal | null | undefined;
    context.mock.method(globalThis, "fetch", (_url: FetchInput, init?: RequestInit) => {
      signal = init?.signal;
      return new Promise<Response>(() => {});
    });

    await assert.rejects(request(5), (error) =>
      error instanceof ApiError && error.status === 0 && error.code === "TIMEOUT",
    );
    assert.equal(signal?.aborted, true);
  });

  test(`${name} reports a network failure`, async (context) => {
    context.mock.method(globalThis, "fetch", async () => {
      throw new TypeError("Failed to fetch");
    });

    await assert.rejects(request(), (error) =>
      error instanceof ApiError && error.status === 0 && error.code === "NETWORK",
    );
  });

  test(`${name} returns the JSON payload on success`, async (context) => {
    context.mock.method(globalThis, "fetch", async () => Response.json(payload));

    assert.deepEqual(await request(), payload);
  });

  test(`${name} preserves the HTTP status of a 401 response`, async (context) => {
    context.mock.method(globalThis, "fetch", async () =>
      Response.json({ message: "Sesión inválida" }, { status: 401 }),
    );

    await assert.rejects(request(), (error) =>
      error instanceof ApiError && error.status === 401,
    );
  });
}

test("authorizedJson honors cancellation by the caller", async (context) => {
  const controller = new AbortController();
  const reason = new Error("Cancelled by caller");
  context.mock.method(globalThis, "fetch", (_url: FetchInput, init?: RequestInit) => {
    assert.ok(init?.signal);
    return new Promise<Response>(() => {});
  });

  const request = authorizedJson("/test", "token", { signal: controller.signal });
  controller.abort(reason);

  await assert.rejects(request, (error) => error === reason);
});
