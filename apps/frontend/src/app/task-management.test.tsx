import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { JSDOM } from "jsdom";
import { REQUEST_TIMEOUT_MS } from "../lib/auth-client";
import type { Task } from "./task-management";
import { haveSameMemberIds } from "./task-management";

type FetchCall = {
  method: string;
  pathname: string;
  body?: unknown;
};

it("detects unchanged assignee sets regardless of order", () => {
  assert.equal(haveSameMemberIds([2, 1], [1, 2]), true);
  assert.equal(haveSameMemberIds([1], [1, 2]), false);
});

const jsonResponse = (payload: unknown, status = 200) =>
  new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });

describe("TaskManagement collaboration flow", () => {
  let dom: JSDOM;
  const originalFetch = globalThis.fetch;
  const member = {
    id: 1,
    firstNames: "Ana",
    lastNames: "Torres",
    major: "Ingeniería de Sistemas",
    role: "presidencia",
  };
  const project = {
    id: 1,
    name: "Portal de miembros",
    description: null,
    startDate: null,
    endDate: null,
    status: "active" as const,
    isArchived: false,
    phases: [],
    memberships: [
      { id: 1, memberId: member.id, role: "representative" as const, member },
    ],
  };
  const baseTask: Task = {
    id: 10,
    title: "Implementar colaboración",
    description: "Detalle de la tarea",
    status: "in_progress",
    priority: "high",
    dueDate: null,
    projectId: project.id,
    phaseId: null,
    assignees: [],
    createdAt: "2026-08-03T10:00:00.000Z",
  };
  const otherTask: Task = {
    ...baseTask,
    id: 11,
    title: "Actualizar el directorio",
    description: "Detalle de la segunda tarea",
  };

  beforeEach(() => {
    dom = new JSDOM("<!doctype html><html><body></body></html>", {
      url: "http://localhost",
    });
    Object.defineProperties(globalThis, {
      window: { configurable: true, value: dom.window },
      document: { configurable: true, value: dom.window.document },
      navigator: { configurable: true, value: dom.window.navigator },
      HTMLElement: { configurable: true, value: dom.window.HTMLElement },
      MutationObserver: {
        configurable: true,
        value: dom.window.MutationObserver,
      },
    });
    (
      globalThis as typeof globalThis & {
        IS_REACT_ACT_ENVIRONMENT: boolean;
      }
    ).IS_REACT_ACT_ENVIRONMENT = true;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    dom.window.close();
  });

  it("ignores a timeout from a superseded task filter", async (context) => {
    const { act, cleanup, fireEvent, render, waitFor } =
      await import("@testing-library/react");
    const { default: TaskManagement } = await import("./task-management");
    const realSetTimeout = globalThis.setTimeout;
    const deadlines: (() => void)[] = [];
    context.mock.method(globalThis, "setTimeout", (callback: () => void, delay?: number) => {
      if (delay === REQUEST_TIMEOUT_MS) deadlines.push(callback);
      return realSetTimeout(callback, delay);
    });
    let staleSignal: AbortSignal | null | undefined;
    globalThis.fetch = async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname !== "/tasks") return jsonResponse(project);
      if (!url.searchParams.has("status")) {
        staleSignal = init?.signal;
        return new Promise<Response>(() => {});
      }
      return jsonResponse({
        data: [baseTask],
        meta: { total: 1, page: 1, limit: 10, lastPage: 1 },
      });
    };

    const view = render(
      <TaskManagement
        projects={[project]}
        accessToken="mock-token"
        apiUrl="http://api.test"
        currentMember={member}
      />,
    );
    try {
      await waitFor(() => assert.ok(staleSignal));
      fireEvent.change(view.getByRole("option", { name: "Estado" }).parentElement!, {
        target: { value: "in_progress" },
      });
      await view.findByText(baseTask.title);
      await act(async () => deadlines[0]());
      assert.equal(staleSignal?.aborted, true);
      assert.ok(view.getByText(baseTask.title));
      assert.equal(view.queryByRole("button", { name: "Reintentar" }), null);
    } finally {
      cleanup();
    }
  });

  it("loads collaboration, posts a comment, and refreshes history after a status change", async () => {
    const [
      { act, cleanup, fireEvent, render, waitFor, within },
      { default: TaskManagement },
    ] = await Promise.all([
      import("@testing-library/react"),
      import("./task-management"),
    ]);
    const calls: FetchCall[] = [];
    let pendingTransition: Promise<Response> | undefined;
    let detail: Task = {
      ...baseTask,
      comments: [
        {
          id: 1,
          taskId: baseTask.id,
          authorId: member.id,
          author: member,
          content: "Primer comentario",
          createdAt: "2026-08-03T10:01:00.000Z",
        },
      ],
      statusHistory: [
        {
          id: 1,
          taskId: baseTask.id,
          previousStatus: "todo" as const,
          newStatus: "in_progress" as const,
          actorId: member.id,
          actor: member,
          createdAt: "2026-08-03T10:02:00.000Z",
        },
      ],
    };

    let offline = true;
    globalThis.fetch = async (input, init) => {
      const requestUrl = new URL(
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url,
      );
      const method = init?.method ?? "GET";
      const body =
        typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      calls.push({ method, pathname: requestUrl.pathname, body });

      if (requestUrl.pathname === "/projects/1") {
        return jsonResponse(project);
      }
      if (requestUrl.pathname === "/tasks" && method === "GET") {
        if (offline) throw new TypeError("Network unavailable");
        return jsonResponse({
          data: [{ ...baseTask, status: detail.status }, otherTask],
          meta: { total: 2, page: 1, limit: 10, lastPage: 1 },
        });
      }
      if (requestUrl.pathname === "/tasks/10/comments" && method === "POST") {
        return jsonResponse(
          {
            id: 2,
            taskId: baseTask.id,
            authorId: member.id,
            author: member,
            content: (body as { content: string }).content,
            createdAt: "2026-08-03T10:03:00.000Z",
          },
          201,
        );
      }
      if (requestUrl.pathname === "/tasks/10/status" && method === "PATCH") {
        if (pendingTransition) return pendingTransition;
        if (detail.status === "in_review") {
          return jsonResponse(
            { message: "Cannot transition task from todo to done" },
            400,
          );
        }
        detail = {
          ...detail,
          status: "in_review",
          statusHistory: [
            {
              id: 2,
              taskId: baseTask.id,
              previousStatus: "in_progress",
              newStatus: "in_review",
              actorId: member.id,
              actor: member,
              createdAt: "2026-08-03T10:04:00.000Z",
            },
            ...(detail.statusHistory ?? []),
          ],
        };
        return jsonResponse(detail);
      }
      if (requestUrl.pathname === "/tasks/10") {
        return jsonResponse(detail);
      }
      if (requestUrl.pathname === "/tasks/11") {
        return jsonResponse(otherTask);
      }

      return jsonResponse({ message: "Unexpected request" }, 500);
    };

    const view = render(
      <TaskManagement
        projects={[project]}
        accessToken="mock-token"
        apiUrl="http://api.test"
        currentMember={member}
      />,
    );

    try {
      const retry = await view.findByRole("button", { name: "Reintentar" });
      assert.match(view.getByRole("alert").textContent ?? "", /conectar con el servidor/);
      offline = false;
      fireEvent.click(retry);
      fireEvent.click(
        await view.findByRole("button", { name: "Implementar colaboración" }),
      );
      await view.findByText("Primer comentario");
      await waitFor(() =>
        assert.match(
          view.container.textContent ?? "",
          /cambió de Por hacer a En progreso/,
        ),
      );

      fireEvent.change(
        view.getByPlaceholderText("Escribe una actualización o pregunta..."),
        { target: { value: "Listo para revisar" } },
      );
      fireEvent.click(
        view.getByRole("button", { name: "Agregar comentario" }),
      );

      await view.findByText("Listo para revisar");
      assert.equal(
        calls.some(
          ({ method, pathname, body }) =>
            method === "POST" &&
            pathname === "/tasks/10/comments" &&
            (body as { content?: string })?.content === "Listo para revisar",
        ),
        true,
      );

      const statusCard = view.getByRole("heading", {
        name: "Estado",
      }).parentElement;
      assert.ok(statusCard);
      within(statusCard).getByText(
        "Orden: Por hacer → En progreso → En revisión → Completada. " +
          "Puedes avanzar o retroceder un paso. El estado se cambia aquí, " +
          "no desde «Editar».",
      );
      const blocked = view.getByRole("button", {
        name: "Completada",
      }) as HTMLButtonElement;
      assert.equal(blocked.disabled, true);
      assert.equal(
        blocked.title,
        "Solo se puede avanzar o retroceder un paso",
      );
      assert.equal(
        view.getByRole("button", { name: "En progreso" }).hasAttribute("title"),
        false,
      );

      fireEvent.click(view.getByRole("button", { name: "En revisión" }));
      await waitFor(() =>
        assert.match(
          view.container.textContent ?? "",
          /cambió de En progreso a En revisión/,
        ),
      );
      assert.equal(
        calls.some(
          ({ method, pathname }) =>
            method === "PATCH" && pathname === "/tasks/10/status",
        ),
        true,
      );
      const statusNotice =
        "Estado de «Implementar colaboración» cambiado a: En revisión";
      await view.findByText(statusNotice);
      fireEvent.click(view.getByRole("button", { name: /Volver a la lista/ }));
      assert.equal(view.queryByText(statusNotice), null);
      fireEvent.click(
        await view.findByRole("button", { name: "Implementar colaboración" }),
      );

      fireEvent.click(await view.findByRole("button", { name: "Completada" }));
      const transitionError =
        "No se puede pasar la tarea de «Por hacer» a «Completada». " +
        "El orden es Por hacer → En progreso → En revisión → Completada, " +
        "y solo se puede avanzar o retroceder un paso.";
      await view.findByText(transitionError);

      const { promise, resolve } = Promise.withResolvers<Response>();
      pendingTransition = promise;
      const patchCount = calls.filter(({ method }) => method === "PATCH").length;
      fireEvent.click(view.getByRole("button", { name: "Completada" }));
      assert.equal(
        calls.filter(({ method }) => method === "PATCH").length,
        patchCount + 1,
      );

      fireEvent.click(view.getByRole("button", { name: /Volver a la lista/ }));
      fireEvent.click(
        await view.findByRole("button", { name: otherTask.title }),
      );
      await view.findByText(otherTask.description ?? "");
      await act(async () => {
        resolve(
          jsonResponse(
            { message: "Cannot transition task from todo to done" },
            400,
          ),
        );
      });
      assert.equal(view.queryByText(transitionError), null);
    } finally {
      cleanup();
    }
  });

  it("removes a task from the filtered list when its pending status change resolves", async () => {
    const { act, cleanup, fireEvent, render } = await import(
      "@testing-library/react"
    );
    const { default: TaskManagement } = await import("./task-management");
    const { promise, resolve } = Promise.withResolvers<Response>();
    let savedTask = baseTask;
    let patchStarted = false;
    const queries: URLSearchParams[] = [];

    globalThis.fetch = async (input, init) => {
      const url = new URL(String(input));
      if (url.pathname === "/projects/1") return jsonResponse(project);
      if (url.pathname === "/tasks/10") return jsonResponse(savedTask);
      if (url.pathname === "/tasks/10/status" && init?.method === "PATCH") {
        patchStarted = true;
        return promise;
      }
      if (url.pathname === "/tasks") {
        queries.push(url.searchParams);
        const status = url.searchParams.get("status");
        const data = [savedTask, otherTask].filter(
          (task) => !status || task.status === status,
        );
        return jsonResponse({
          data,
          meta: { total: data.length, page: 1, limit: 10, lastPage: 1 },
        });
      }
      return jsonResponse({ message: "Unexpected request" }, 500);
    };

    const view = render(
      <TaskManagement
        projects={[project]}
        accessToken="mock-token"
        apiUrl="http://api.test"
        currentMember={member}
      />,
    );

    try {
      const statusFilter = view.getByRole("option", { name: "En progreso" })
        .parentElement;
      assert.ok(statusFilter);
      fireEvent.change(statusFilter, { target: { value: "in_progress" } });
      fireEvent.click(await view.findByRole("button", { name: baseTask.title }));
      fireEvent.click(await view.findByRole("button", { name: "En revisión" }));
      assert.equal(patchStarted, true);
      fireEvent.click(view.getByRole("button", { name: /Volver a la lista/ }));
      const priorityFilter = view.getByRole("option", { name: "Alta (3)" })
        .parentElement;
      assert.ok(priorityFilter);
      fireEvent.change(priorityFilter, { target: { value: "high" } });
      await view.findByRole("button", { name: baseTask.title });
      const queryCount = queries.length;

      await act(async () => {
        savedTask = { ...baseTask, status: "in_review" };
        resolve(jsonResponse(savedTask));
      });

      assert.equal(queries.length, queryCount + 1);
      assert.equal(queries.at(-1)?.get("status"), "in_progress");
      assert.equal(queries.at(-1)?.get("priority"), "high");
      assert.equal(view.queryByRole("button", { name: baseTask.title }), null);
      view.getByRole("button", { name: otherTask.title });
      assert.equal(
        view.queryByText(/Estado de «Implementar colaboración»/),
        null,
      );
    } finally {
      cleanup();
    }
  });

  it("retries status confirmation after a 503 while the list is still refreshing", async () => {
    const { act, cleanup, fireEvent, render } = await import(
      "@testing-library/react"
    );
    const { default: TaskManagement } = await import("./task-management");
    const { promise, resolve } = Promise.withResolvers<Response>();
    const list = Promise.withResolvers<Response>();
    const detail = Promise.withResolvers<Response>();
    let savedTask = baseTask;
    let patchCalls = 0;
    let listStarted = false;
    let confirmationCalls = 0;

    globalThis.fetch = async (input, init) => {
      const { pathname } = new URL(String(input));
      if (pathname === "/projects/1") return jsonResponse(project);
      if (pathname === "/tasks/10") {
        if (savedTask.status === "in_review") {
          confirmationCalls += 1;
          return confirmationCalls === 1
            ? detail.promise
            : jsonResponse(savedTask);
        }
        return jsonResponse(savedTask);
      }
      if (pathname === "/tasks/10/status" && init?.method === "PATCH") {
        patchCalls += 1;
        return patchCalls === 1
          ? promise
          : jsonResponse(
              { message: "Cannot transition task from in_review to in_review" },
              400,
            );
      }
      if (pathname === "/tasks") {
        if (savedTask.status === "in_review") {
          listStarted = true;
          return list.promise;
        }
        return jsonResponse({
          data: [savedTask],
          meta: { total: 1, page: 1, limit: 10, lastPage: 1 },
        });
      }
      return jsonResponse({ message: "Unexpected request" }, 500);
    };

    const view = render(
      <TaskManagement
        projects={[project]}
        accessToken="mock-token"
        apiUrl="http://api.test"
        currentMember={member}
      />,
    );

    try {
      fireEvent.click(await view.findByRole("button", { name: baseTask.title }));
      fireEvent.click(await view.findByRole("button", { name: "En revisión" }));
      assert.equal(patchCalls, 1);
      fireEvent.click(view.getByRole("button", { name: /Volver a la lista/ }));
      fireEvent.click(await view.findByRole("button", { name: baseTask.title }));
      const doneButton = (await view.findByRole("button", {
        name: "Completada",
      })) as HTMLButtonElement;
      assert.equal(doneButton.disabled, true);
      const reviewButton = view.getByRole("button", {
        name: "En revisión",
      }) as HTMLButtonElement;
      assert.equal(reviewButton.disabled, true);
      fireEvent.click(reviewButton);
      assert.equal(patchCalls, 1);

      await act(async () => {
        savedTask = { ...baseTask, status: "in_review" };
        resolve(jsonResponse(savedTask));
      });

      assert.equal(listStarted, true);
      assert.equal(confirmationCalls, 1);
      fireEvent.click(reviewButton);
      assert.equal(patchCalls, 1);
      assert.equal(doneButton.disabled, true);

      await act(async () => {
        detail.resolve(
          jsonResponse({ message: "Servicio no disponible" }, 503),
        );
      });
      view.getByText("Servicio no disponible");
      assert.equal(reviewButton.disabled, true);
      assert.equal(doneButton.disabled, true);

      await act(async () => {
        fireEvent.click(
          view.getByRole("button", {
            name: "Reintentar la confirmación del estado",
          }),
        );
      });

      assert.equal(confirmationCalls, 2);
      assert.equal(patchCalls, 1);
      assert.equal(view.queryByText("Servicio no disponible"), null);
      assert.equal(reviewButton.disabled, true);
      assert.equal(doneButton.disabled, false);
      assert.equal(
        view.queryByText(/Estado de «Implementar colaboración»/),
        null,
      );
      await act(async () => {
        list.resolve(
          jsonResponse({
            data: [savedTask],
            meta: { total: 1, page: 1, limit: 10, lastPage: 1 },
          }),
        );
      });
      assert.equal(view.queryByText(/Estado de «Implementar colaboración»/), null);
    } finally {
      cleanup();
    }
  });

  it("allows unavailable members and excludes disabled members when assigning tasks per FR-55", async () => {
    const [{ cleanup, fireEvent, render }, { default: TaskManagement }] =
      await Promise.all([
        import("@testing-library/react"),
        import("./task-management"),
      ]);
    const calls: FetchCall[] = [];
    const repMember = {
      id: 1,
      firstNames: "Ana",
      lastNames: "Torres",
      major: "Ingeniería de Sistemas",
      role: "presidencia",
      availabilityStatus: "available",
    };
    const unavailableMember = {
      id: 2,
      firstNames: "Luis",
      lastNames: "García",
      major: "Ingeniería de Software",
      role: "miembro",
      availabilityStatus: "not_available",
    };
    const disabledMember = {
      id: 3,
      firstNames: "Carlos",
      lastNames: "Mendoza",
      major: "Ciencias de la Computación",
      role: "miembro",
      availabilityStatus: "disabled",
    };
    const project = {
      id: 1,
      name: "Proyecto Feria",
      description: null,
      startDate: null,
      endDate: null,
      status: "active" as const,
      isArchived: false,
      phases: [],
      memberships: [
        {
          id: 1,
          memberId: repMember.id,
          role: "representative" as const,
          member: repMember,
        },
        {
          id: 2,
          memberId: unavailableMember.id,
          role: "member" as const,
          member: unavailableMember,
        },
        {
          id: 3,
          memberId: disabledMember.id,
          role: "member" as const,
          member: disabledMember,
        },
      ],
    };

    globalThis.fetch = async (input, init) => {
      const requestUrl = new URL(
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url,
      );
      const method = init?.method ?? "GET";
      const body =
        typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      calls.push({ method, pathname: requestUrl.pathname, body });

      if (requestUrl.pathname === "/projects/1") {
        return jsonResponse(project);
      }
      if (requestUrl.pathname === "/tasks" && method === "GET") {
        return jsonResponse({
          data: [],
          meta: { total: 0, page: 1, limit: 10, lastPage: 0 },
        });
      }

      return jsonResponse({ message: "Unexpected request" }, 500);
    };

    const view = render(
      <TaskManagement
        projects={[project]}
        accessToken="mock-token"
        apiUrl="http://api.test"
        currentMember={repMember}
      />,
    );

    try {
      fireEvent.click(
        await view.findByRole("button", { name: "+ Nueva Tarea" }),
      );
      await view.findByText("Crear Nueva Tarea");

      // Verify unavailable member (Luis) is present and visible as selectable option with badge
      assert.match(view.container.textContent ?? "", /Luis García/);
      assert.match(view.container.textContent ?? "", /No disponible/);

      // Verify disabled member (Carlos) is NOT present in the candidate assignees list
      assert.doesNotMatch(view.container.textContent ?? "", /Carlos Mendoza/);
    } finally {
      cleanup();
    }
  });

  it("keeps currently assigned disabled members visible when editing so they can be deselected", async () => {
    const [{ cleanup, fireEvent, render }, { default: TaskManagement }] =
      await Promise.all([
        import("@testing-library/react"),
        import("./task-management"),
      ]);
    const calls: FetchCall[] = [];
    const repMember = {
      id: 1,
      firstNames: "Ana",
      lastNames: "Torres",
      major: "Ingeniería de Sistemas",
      role: "presidencia",
      availabilityStatus: "available",
    };
    const disabledAssignee = {
      id: 2,
      firstNames: "Luis",
      lastNames: "García",
      major: "Ingeniería de Software",
      role: "miembro",
      availabilityStatus: "disabled",
    };
    const unassignedDisabledMember = {
      id: 3,
      firstNames: "Carlos",
      lastNames: "Mendoza",
      major: "Ciencias de la Computación",
      role: "miembro",
      availabilityStatus: "disabled",
    };
    const project = {
      id: 1,
      name: "Proyecto Feria",
      description: null,
      startDate: null,
      endDate: null,
      status: "active" as const,
      isArchived: false,
      phases: [],
      memberships: [
        {
          id: 1,
          memberId: repMember.id,
          role: "representative" as const,
          member: repMember,
        },
        {
          id: 2,
          memberId: disabledAssignee.id,
          role: "member" as const,
          member: disabledAssignee,
        },
        {
          id: 3,
          memberId: unassignedDisabledMember.id,
          role: "member" as const,
          member: unassignedDisabledMember,
        },
      ],
    };

    const taskWithDisabledAssignee: Task = {
      id: 10,
      title: "Tarea con asignado inhabilitado",
      description: "Detalle",
      status: "todo",
      priority: "medium",
      dueDate: null,
      projectId: 1,
      phaseId: null,
      assignees: [
        {
          id: 1,
          taskId: 10,
          memberId: disabledAssignee.id,
          member: disabledAssignee,
        },
      ],
      createdAt: "2026-08-03T10:00:00.000Z",
    };

    globalThis.fetch = async (input, init) => {
      const requestUrl = new URL(
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url,
      );
      const method = init?.method ?? "GET";
      const body =
        typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      calls.push({ method, pathname: requestUrl.pathname, body });

      if (requestUrl.pathname === "/projects/1") {
        return jsonResponse(project);
      }
      if (requestUrl.pathname === "/tasks" && method === "GET") {
        return jsonResponse({
          data: [taskWithDisabledAssignee],
          meta: { total: 1, page: 1, limit: 10, lastPage: 1 },
        });
      }
      if (requestUrl.pathname === "/tasks/10") {
        return jsonResponse(taskWithDisabledAssignee);
      }

      return jsonResponse({ message: "Unexpected request" }, 500);
    };

    const view = render(
      <TaskManagement
        projects={[project]}
        accessToken="mock-token"
        apiUrl="http://api.test"
        currentMember={repMember}
      />,
    );

    try {
      fireEvent.click(
        await view.findByRole("button", {
          name: "Tarea con asignado inhabilitado",
        }),
      );
      fireEvent.click(await view.findByRole("button", { name: "Editar" }));
      await view.findByText("Modificar Tarea");

      // Currently assigned disabled member Luis García is rendered with Inhabilitado label so user can uncheck him
      assert.match(view.container.textContent ?? "", /Luis García/);
      assert.match(view.container.textContent ?? "", /Inhabilitado/);

      // Unassigned disabled member Carlos Mendoza is NOT offered as a selectable assignee
      assert.doesNotMatch(view.container.textContent ?? "", /Carlos Mendoza/);
    } finally {
      cleanup();
    }
  });

  it("disables status transition buttons for regular member when task is assigned to someone else", async () => {
    const [{ cleanup, fireEvent, render }, { default: TaskManagement }] =
      await Promise.all([
        import("@testing-library/react"),
        import("./task-management"),
      ]);

    const regularMember = {
      id: 2,
      firstNames: "Luis",
      lastNames: "García",
      major: "Ingeniería de Software",
      role: "miembro",
    };
    const otherMember = {
      id: 99,
      firstNames: "Otro",
      lastNames: "Miembro",
      major: "Sistemas",
      role: "miembro",
    };
    const project = {
      id: 1,
      name: "Portal de miembros",
      description: null,
      startDate: null,
      endDate: null,
      status: "active" as const,
      isArchived: false,
      phases: [],
      memberships: [
        {
          id: 2,
          memberId: regularMember.id,
          role: "member" as const,
          member: regularMember,
        },
        {
          id: 99,
          memberId: otherMember.id,
          role: "member" as const,
          member: otherMember,
        },
      ],
    };
    const taskAssignedToOther = {
      id: 20,
      title: "Tarea de otra persona",
      description: "No asignada a Luis",
      status: "in_review" as const,
      priority: "medium" as const,
      dueDate: null,
      projectId: project.id,
      phaseId: null,
      assignees: [
        { id: 1, taskId: 20, memberId: otherMember.id, member: otherMember },
      ],
      createdAt: "2026-08-03T10:00:00.000Z",
    };

    globalThis.fetch = async (input) => {
      const requestUrl = new URL(
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url,
      );
      if (requestUrl.pathname === "/projects/1") {
        return jsonResponse(project);
      }
      if (requestUrl.pathname === "/tasks") {
        return jsonResponse({
          data: [taskAssignedToOther],
          meta: { total: 1, page: 1, limit: 10, lastPage: 1 },
        });
      }
      if (requestUrl.pathname === "/tasks/20") {
        return jsonResponse(taskAssignedToOther);
      }
      return jsonResponse({ message: "Unexpected request" }, 500);
    };

    const view = render(
      <TaskManagement
        projects={[project]}
        accessToken="mock-token"
        apiUrl="http://api.test"
        currentMember={regularMember}
      />,
    );

    try {
      fireEvent.click(
        await view.findByRole("button", { name: "Tarea de otra persona" }),
      );
      await view.findByText("No asignada a Luis");

      const completadaBtn = view.getByRole("button", {
        name: "Completada",
      }) as HTMLButtonElement;
      assert.equal(completadaBtn.disabled, true);

      const enProgresoBtn = view.getByRole("button", {
        name: "En progreso",
      }) as HTMLButtonElement;
      assert.equal(enProgresoBtn.disabled, true);
    } finally {
      cleanup();
    }
  });
});
