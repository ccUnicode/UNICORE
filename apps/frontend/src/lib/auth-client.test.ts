import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { JSDOM } from "jsdom";
import { createElement } from "react";
import {
  AppRouterContext,
  type AppRouterInstance,
} from "next/dist/shared/lib/app-router-context.shared-runtime";
import {
  PathParamsContext,
  SearchParamsContext,
} from "next/dist/shared/lib/hooks-client-context.shared-runtime";
import type { Member, PaginatedProjects } from "../app/dashboard/dashboard.types";
import {
  ApiError,
  AUTH_TOKEN_STORAGE_KEY,
  REQUEST_TIMEOUT_MS,
  authorizedJson,
  postJson,
} from "./auth-client";

type FetchInput = Parameters<typeof fetch>[0];
type Payload = { ok: boolean };

const timeoutMessage =
  "El servidor no respondió a tiempo. Revisa tu conexión e inténtalo de nuevo.";
const networkMessage = "No se pudo conectar con el servidor. Inténtalo de nuevo.";

function interruptedBody(status = 200): Response {
  return new Response(
    new ReadableStream({
      pull(controller) {
        controller.error(new TypeError("Connection closed"));
      },
    }),
    { status },
  );
}

function stalledBody(status = 200): Response {
  return new Response(new ReadableStream(), { status });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

describe("auth-client", () => {
  const payload: Payload = { ok: true };
  const clients = {
    authorizedJson: (timeoutMs?: number) =>
      authorizedJson<Payload>("/test", "token", {}, timeoutMs),
    postJson: (timeoutMs?: number) => postJson<Payload>("/test", payload, timeoutMs),
  };

  describe("authorizedJson without a response body", () => {
    for (const status of [200, 204]) {
      it(`returns undefined for a PUT with an empty ${status} response`, async (context) => {
        context.mock.method(
          globalThis,
          "fetch",
          async (_url: FetchInput, init?: RequestInit) => {
            assert.equal(init?.method, "PUT");
            return new Response(status === 200 ? "" : null, { status });
          },
        );

        const result = await authorizedJson<void>("/test", "token", {
          method: "PUT",
        });
        assert.equal(result, undefined);
      });
    }
  });

  for (const [name, request] of Object.entries(clients)) {
    describe(name, () => {
      it("reports a timeout and aborts fetch", async (context) => {
        let signal: AbortSignal | null | undefined;
        context.mock.method(
          globalThis,
          "fetch",
          (_url: FetchInput, init?: RequestInit) => {
            signal = init?.signal;
            return new Promise<Response>(() => {});
          },
        );

        await assert.rejects(request(5), (error) =>
          error instanceof ApiError && error.status === 0 && error.code === "TIMEOUT",
        );
        assert.equal(signal?.aborted, true);
      });

      it("reports a network failure", async (context) => {
        context.mock.method(globalThis, "fetch", async () => {
          throw new TypeError("Failed to fetch");
        });

        await assert.rejects(request(), (error) =>
          error instanceof ApiError && error.status === 0 && error.code === "NETWORK",
        );
      });

      it("returns JSON on success", async (context) => {
        context.mock.method(
          globalThis,
          "fetch",
          async () => Response.json(payload),
        );

        assert.deepEqual(await request(), payload);
      });

      it("preserves the status and message of a 401 response", async (context) => {
        context.mock.method(
          globalThis,
          "fetch",
          async () => Response.json({ message: "Sesión inválida" }, { status: 401 }),
        );

        await assert.rejects(request(), (error) =>
          error instanceof ApiError &&
          error.status === 401 &&
          error.message === "Sesión inválida",
        );
      });

      it("preserves a 401 when reading the body fails", async (context) => {
        context.mock.method(globalThis, "fetch", async () => interruptedBody(401));

        await assert.rejects(request(), (error) =>
          error instanceof ApiError && error.status === 401,
        );
      });

      it("preserves a 401 when reading the body times out", async (context) => {
        context.mock.method(globalThis, "fetch", async () => stalledBody(401));

        await assert.rejects(request(5), (error) =>
          error instanceof ApiError && error.status === 401,
        );
      });

      it("reports NETWORK when a 200 body is interrupted", async (context) => {
        context.mock.method(globalThis, "fetch", async () => interruptedBody());

        await assert.rejects(request(), (error) =>
          error instanceof ApiError && error.status === 0 && error.code === "NETWORK",
        );
      });

      it("reports TIMEOUT when a 200 body stalls", async (context) => {
        context.mock.method(globalThis, "fetch", async () => stalledBody());

        await assert.rejects(request(5), (error) =>
          error instanceof ApiError && error.status === 0 && error.code === "TIMEOUT",
        );
      });

      it("preserves the syntax error from malformed JSON", async (context) => {
        context.mock.method(globalThis, "fetch", async () => new Response("{"));

        await assert.rejects(request(), SyntaxError);
      });
    });
  }

  for (const status of [200, 401]) {
    it(`honors caller cancellation after receiving ${status} headers`, async (context) => {
      const controller = new AbortController();
      const reason = new Error("Cancelled by caller");
      const reading = deferred<void>();
      context.mock.method(
        globalThis,
        "fetch",
        (_url: FetchInput, init?: RequestInit) => {
          assert.ok(init?.signal);
          const response = stalledBody(status);
          context.mock.method(response, status === 401 ? "json" : "text", () => {
            reading.resolve();
            return new Promise<string>(() => {});
          });
          return Promise.resolve(response);
        },
      );

      const request = authorizedJson("/test", "token", { signal: controller.signal });
      await reading.promise;
      controller.abort(reason);

      await assert.rejects(request, (error) => error === reason);
    });
  }
});

const defaultRouter: AppRouterInstance = {
  back() {},
  forward() {},
  refresh() {},
  push() {},
  replace() {},
  prefetch() {},
};

function withRouter(component: React.ReactElement, router = defaultRouter) {
  return createElement(
    AppRouterContext.Provider,
    { value: router },
    createElement(
      PathParamsContext.Provider,
      { value: {} },
      createElement(
        SearchParamsContext.Provider,
        { value: new URLSearchParams() },
        component,
      ),
    ),
  );
}

describe("API connection notices", () => {
  const member: Member = {
    id: 1,
    firstNames: "Ana",
    lastNames: "Rojas",
    major: "Ingeniería",
    role: "presidencia",
  };
  const firstProjectPage: PaginatedProjects = {
    data: [],
    meta: { total: 101, page: 1, limit: 100, lastPage: 2 },
  };

  let dom: JSDOM;

  beforeEach(() => {
    dom = new JSDOM("<!doctype html><html><body></body></html>", {
      url: "http://localhost",
    });
    Object.defineProperties(globalThis, {
      window: { configurable: true, value: dom.window },
      self: { configurable: true, value: dom.window },
      document: { configurable: true, value: dom.window.document },
      navigator: { configurable: true, value: dom.window.navigator },
      HTMLElement: { configurable: true, value: dom.window.HTMLElement },
      MutationObserver: { configurable: true, value: dom.window.MutationObserver },
    });
  });

  afterEach(async () => {
    const { cleanup } = await import("@testing-library/react");
    cleanup();
    dom.window.close();
  });

  it("retries an audit timeout with the current filters", async (context) => {
    const { fireEvent, render, waitFor } = await import("@testing-library/react");
    const { default: AuditManagement } = await import("../app/audit-management");
    const realSetTimeout = globalThis.setTimeout;
    context.mock.method(globalThis, "setTimeout", (callback: () => void, delay?: number) =>
      realSetTimeout(callback, delay === REQUEST_TIMEOUT_MS ? 30 : delay),
    );
    const filteredRequests: string[] = [];
    context.mock.method(globalThis, "fetch", async (input: FetchInput) => {
      const url = new URL(String(input));
      assert.equal(url.pathname, "/audit");
      if (url.searchParams.has("entityType")) {
        filteredRequests.push(url.search);
        if (filteredRequests.length === 1) return new Promise<Response>(() => {});
      }
      return Response.json({
        data: [],
        meta: { total: 0, page: 1, limit: 10, lastPage: 1 },
      });
    });

    const view = render(createElement(AuditManagement, { accessToken: "token" }));
    fireEvent.change(
      view.getByRole("option", { name: "Todas las entidades" }).parentElement!,
      { target: { value: "Project" } },
    );
    assert.equal((await view.findByRole("alert")).textContent, timeoutMessage);
    fireEvent.click(view.getByRole("button", { name: "Reintentar" }));
    await waitFor(() => assert.equal(filteredRequests.length, 2));
    assert.deepEqual(filteredRequests, [
      "?page=1&limit=10&entityType=Project",
      "?page=1&limit=10&entityType=Project",
    ]);
    assert.equal(view.queryByRole("button", { name: "Reintentar" }), null);
  });

  it("renders the session loading state and replaces it with a retry notice", async (context) => {
    const { fireEvent, render } = await import("@testing-library/react");
    const { SessionLoadingView } = await import("../app/dashboard/dashboard.components");
    const onRetry = context.mock.fn();
    const view = render(createElement(SessionLoadingView));
    assert.ok(view.getByText("Validando sesión…"));
    assert.equal(view.queryByRole("alert"), null);
    assert.equal(view.queryByRole("button", { name: "Reintentar" }), null);

    view.rerender(
      createElement<NonNullable<Parameters<typeof SessionLoadingView>[0]>>(
        SessionLoadingView,
        { error: networkMessage, onRetry },
      ),
    );
    assert.equal(view.getByRole("alert").textContent, networkMessage);
    assert.equal(view.queryByText("Validando sesión…"), null);
    fireEvent.click(view.getByRole("button", { name: "Reintentar" }));
    assert.equal(onRetry.mock.callCount(), 1);
  });

  it("retries session restoration using the stored token", async (context) => {
    const { fireEvent, render } = await import("@testing-library/react");
    const { default: Dashboard } = await import("../app/dashboard/page");
    window.sessionStorage.setItem(AUTH_TOKEN_STORAGE_KEY, "token");
    let sessionRequests = 0;
    context.mock.method(
      globalThis,
      "fetch",
      async (url: FetchInput, init?: RequestInit) => {
        if (String(url).endsWith("/auth/me")) {
          assert.equal(
            new Headers(init?.headers).get("Authorization"),
            "Bearer token",
          );
          sessionRequests++;
          if (sessionRequests === 1) throw new TypeError("Connection closed");
          return Response.json(member);
        }
        return Response.json([]);
      },
    );

    const view = render(withRouter(createElement(Dashboard)));
    assert.equal((await view.findByRole("alert")).textContent, networkMessage);
    assert.equal(window.sessionStorage.getItem(AUTH_TOKEN_STORAGE_KEY), "token");
    fireEvent.click(view.getByRole("button", { name: "Reintentar" }));
    await view.findByText("Ana Rojas");
    assert.equal(sessionRequests, 2);
  });

  it("retries initial data loading without restoring the session again", async (context) => {
    const { fireEvent, render, waitFor } = await import("@testing-library/react");
    const { default: Dashboard } = await import("../app/dashboard/page");
    window.sessionStorage.setItem(AUTH_TOKEN_STORAGE_KEY, "token");
    let sessionRequests = 0;
    let projectRequests = 0;
    context.mock.method(globalThis, "fetch", async (url: FetchInput) => {
      if (String(url).endsWith("/auth/me")) {
        sessionRequests++;
        return Response.json(member);
      }
      if (String(url).includes("/projects?") && ++projectRequests === 1) {
        return interruptedBody();
      }
      return Response.json([]);
    });

    const view = render(withRouter(createElement(Dashboard)));
    assert.equal((await view.findByRole("alert")).textContent, networkMessage);
    fireEvent.click(view.getByRole("button", { name: "Reintentar" }));
    await waitFor(() => assert.equal(projectRequests, 2));
    assert.equal(sessionRequests, 1);
    assert.equal(view.queryByText(networkMessage), null);
  });

  it("times out a stalled second project page on the initial load deadline", async (context) => {
    const { render } = await import("@testing-library/react");
    const { default: Dashboard } = await import("../app/dashboard/page");
    window.sessionStorage.setItem(AUTH_TOKEN_STORAGE_KEY, "token");
    const realSetTimeout = globalThis.setTimeout;
    let deadlines = 0;
    context.mock.method(
      globalThis,
      "setTimeout",
      (callback: () => void, delay?: number) => {
        if (delay !== REQUEST_TIMEOUT_MS) return realSetTimeout(callback, delay);
        deadlines++;
        return realSetTimeout(callback, 120);
      },
    );
    const signals = new Map<string, AbortSignal | null | undefined>();
    context.mock.method(
      globalThis,
      "fetch",
      async (url: FetchInput, init?: RequestInit) => {
        const { pathname, searchParams } = new URL(String(url));
        if (pathname === "/auth/me") return Response.json(member);

        const page = searchParams.get("page");
        signals.set(page ? `${pathname}/${page}` : pathname, init?.signal);
        if (page === "1") return Response.json(firstProjectPage);
        if (page === "2") return new Promise<Response>(() => {});
        return Response.json([]);
      },
    );

    const view = render(withRouter(createElement(Dashboard)));
    assert.equal((await view.findByRole("alert")).textContent, timeoutMessage);
    assert.ok(view.getByRole("button", { name: "Reintentar" }));
    assert.deepEqual(
      [...signals.keys()].sort(),
      ["/areas", "/members", "/projects/1", "/projects/2"],
    );
    const signal = signals.get("/projects/2");
    assert.equal(signal?.aborted, true);
    assert.ok([...signals.values()].every((value) => value === signal));
    assert.equal(deadlines, 2); // Session restoration and initial load.
  });

  const unauthorizedCases = [
    { label: "prioritizes a late 401 over an earlier parallel network error" },
    { label: "closes the session on 401 while another request is pending", pending: true },
    { label: "ignores an old 401 after a new token is stored", replaceSession: true },
  ];
  for (const { label, pending, replaceSession } of unauthorizedCases) {
    it(
      label,
      async (context) => {
        const { act, render, waitFor } = await import("@testing-library/react");
        const { default: Dashboard } = await import("../app/dashboard/page");
        window.sessionStorage.setItem(AUTH_TOKEN_STORAGE_KEY, "token");
        const membersResponse = deferred<Response>();
        const projectsResponse = deferred<Response>();
        const loadProjects = context.mock.fn(() =>
          pending ? projectsResponse.promise : Promise.resolve(Response.json([])),
        );
        const failNetwork = context.mock.fn(() => {
          throw new TypeError("Connection closed");
        });
        const replace = context.mock.fn();
        context.mock.method(
          globalThis,
          "fetch",
          async (url: FetchInput) => {
            if (String(url).endsWith("/auth/me")) return Response.json(member);
            if (String(url).endsWith("/members")) return membersResponse.promise;
            if (String(url).includes("/areas?")) return failNetwork();
            return loadProjects();
          },
        );

        const view = render(withRouter(createElement(Dashboard), {
          ...defaultRouter,
          replace,
        }));
        await waitFor(() => assert.equal(failNetwork.mock.callCount(), 1));
        assert.equal(loadProjects.mock.callCount(), 1);
        assert.equal(view.queryByText(networkMessage), null);
        if (replaceSession) {
          window.sessionStorage.setItem(AUTH_TOKEN_STORAGE_KEY, "new-token");
        }
        await act(async () => {
          membersResponse.resolve(Response.json({}, { status: 401 }));
        });

        assert.equal(view.queryByText(networkMessage), null);
        assert.equal(
          window.sessionStorage.getItem(AUTH_TOKEN_STORAGE_KEY),
          replaceSession ? "new-token" : null,
        );
        assert.deepEqual(
          replace.mock.calls.map((call) => call.arguments),
          replaceSession ? [] : [["/login"]],
        );
        if (pending) {
          await act(async () => {
            projectsResponse.resolve(Response.json([]));
          });
          assert.equal(replace.mock.callCount(), 1);
        }
      },
    );
  }

  const credentialEdits = [
    { field: "student code", label: "Código de estudiante", value: "20260002B" },
    { field: "password", label: /^Contraseña$/, value: "anotherPassword123" },
  ];
  for (const { field, label, value } of credentialEdits) {
    it(`shows Ingresar when the ${field} changes before a network failure`, async (context) => {
      const { fireEvent, render } = await import("@testing-library/react");
      const { default: Login } = await import("../app/login/login");
      const response = deferred<Response>();
      const fetchLogin = context.mock.method(globalThis, "fetch", () =>
        response.promise,
      );

      const view = render(withRouter(createElement(Login)));
      fireEvent.change(view.getByLabelText("Código de estudiante"), {
        target: { value: "20260001A" },
      });
      fireEvent.change(view.getByLabelText(/^Contraseña$/), {
        target: { value: "password123456" },
      });
      fireEvent.click(view.getByRole("button", { name: "Ingresar" }));
      assert.equal(fetchLogin.mock.callCount(), 1);
      assert.ok(view.getByRole("button", { name: "Ingresando…" }));

      fireEvent.change(view.getByLabelText(label), { target: { value } });
      response.resolve(interruptedBody());

      await view.findByText(networkMessage);
      const submit = view.getByRole("button", { name: "Ingresar" });
      assert.equal(submit.hasAttribute("disabled"), false);
      assert.equal(view.queryByRole("button", { name: "Reintentar" }), null);
    });
  }

  for (const code of ["TIMEOUT", "NETWORK"] as const) {
    it(`shows the ${code} message and resubmits login on retry`, async (context) => {
      const { fireEvent, render } = await import("@testing-library/react");
      const { default: Login } = await import("../app/login/login");
      const response = deferred<Response>();
      if (code === "TIMEOUT") {
        const realSetTimeout = globalThis.setTimeout;
        context.mock.method(
          globalThis,
          "setTimeout",
          (callback: (...args: unknown[]) => void, delay?: number, ...args: unknown[]) =>
            realSetTimeout(callback, delay === REQUEST_TIMEOUT_MS ? 10 : delay, ...args),
        );
      }
      let attempts = 0;
      const fetchLogin = context.mock.method(
        globalThis,
        "fetch",
        (url: FetchInput, init?: RequestInit) => {
          assert.equal(new URL(String(url)).pathname, "/auth/login");
          assert.equal(init?.method, "POST");
          attempts++;
          return attempts === 1
            ? response.promise
            : Promise.resolve(Response.json({}, { status: 401 }));
        },
      );

      const view = render(withRouter(createElement(Login)));
      fireEvent.change(view.getByLabelText("Código de estudiante"), {
        target: { value: "20260001A" },
      });
      fireEvent.change(view.getByLabelText(/^Contraseña$/), {
        target: { value: "password123456" },
      });
      fireEvent.click(view.getByRole("button", { name: "Ingresar" }));
      const submitting = view.getByRole("button", { name: "Ingresando…" });
      assert.ok(submitting.hasAttribute("disabled"));
      if (code === "NETWORK") response.resolve(interruptedBody());

      const alert = await view.findByRole("alert");
      assert.ok(alert.textContent?.includes(code === "TIMEOUT" ? timeoutMessage : networkMessage));
      const retry = view.getByRole("button", { name: "Reintentar" });
      assert.equal(retry.hasAttribute("disabled"), false);
      fireEvent.click(retry);
      await view.findByText("El código de estudiante o la contraseña no son correctos.");
      assert.equal(fetchLogin.mock.callCount(), 2);
      const [first, second] = fetchLogin.mock.calls;
      assert.equal(second.arguments[0], first.arguments[0]);
      assert.equal(second.arguments[1]?.body, first.arguments[1]?.body);
      assert.ok(view.getByRole("button", { name: "Ingresar" }));
    });
  }
});
