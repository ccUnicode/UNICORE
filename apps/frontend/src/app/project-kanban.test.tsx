import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { JSDOM } from "jsdom";
import type { Member, Project, ProjectPhase } from "./project-management";
import { REQUEST_TIMEOUT_MS } from "../lib/auth-client";
import ProjectManagement, { ProjectDetail } from "./project-management";
import type { KanbanTask } from "./project-kanban";
import {
  canMemberMoveTask,
  KANBAN_COLUMNS,
  KANBAN_TRANSITIONS,
  ProjectKanbanBoard,
} from "./project-kanban";

describe("ProjectKanban unit helpers and permissions", () => {
  const sampleProject: Project = {
    id: 10,
    name: "Sistema de Becas",
    description: "Proyecto activo con tablero",
    startDate: "2026-01-01",
    endDate: "2026-12-31",
    areaId: 2,
    status: "active",
    isArchived: false,
    memberships: [
      { id: 1, memberId: 101, role: "representative" },
      { id: 2, memberId: 102, role: "subrepresentative" },
      { id: 3, memberId: 103, role: "member" },
      { id: 4, memberId: 104, role: "member" },
    ],
    phases: [
      { id: 1, name: "Planificación", orderIndex: 0 },
      { id: 2, name: "Desarrollo", orderIndex: 1 },
    ],
  };

  const taskAssignedTo103: KanbanTask = {
    id: 1,
    title: "Diseñar wireframes",
    status: "todo",
    projectId: 10,
    phaseId: 1,
    assignees: [
      {
        id: 1,
        taskId: 1,
        memberId: 103,
        member: { id: 103, firstNames: "Carlos", lastNames: "Mendoza" },
      },
    ],
  };

  const taskAssignedTo104: KanbanTask = {
    id: 2,
    title: "Implementar backend API",
    status: "in_progress",
    projectId: 10,
    phaseId: 2,
    assignees: [
      {
        id: 2,
        taskId: 2,
        memberId: 104,
        member: { id: 104, firstNames: "Daniela", lastNames: "Ríos" },
      },
    ],
  };

  it("defines the 4 required Kanban columns in correct order", () => {
    assert.deepEqual(
      KANBAN_COLUMNS.map((c) => c.id),
      ["todo", "in_progress", "in_review", "done"],
    );
  });

  it("defines valid status transitions according to workflow", () => {
    assert.deepEqual(KANBAN_TRANSITIONS.todo, ["in_progress"]);
    assert.deepEqual(KANBAN_TRANSITIONS.in_progress, ["todo", "in_review"]);
    assert.deepEqual(KANBAN_TRANSITIONS.in_review, ["in_progress", "done"]);
    assert.deepEqual(KANBAN_TRANSITIONS.done, ["in_review"]);
  });

  it("permits Presidencia to move any task", () => {
    const presidenciaMember: Member = {
      id: 999,
      firstNames: "Admin",
      lastNames: "Presidencia",
      major: "Sistemas",
      role: "presidencia",
    };

    assert.equal(
      canMemberMoveTask(taskAssignedTo103, sampleProject, presidenciaMember),
      true,
    );
    assert.equal(
      canMemberMoveTask(taskAssignedTo104, sampleProject, presidenciaMember),
      true,
    );
  });

  it("permits Directiva de área to move any task within their area", () => {
    const directivaMember: Member = {
      id: 888,
      firstNames: "Directora",
      lastNames: "Área 2",
      major: "Sistemas",
      role: "directiva_de_area",
      areaId: 2,
    };
    const directivaOtherArea: Member = {
      id: 889,
      firstNames: "Director",
      lastNames: "Área 99",
      major: "Industrial",
      role: "directiva_de_area",
      areaId: 99,
    };

    assert.equal(
      canMemberMoveTask(taskAssignedTo103, sampleProject, directivaMember),
      true,
    );
    assert.equal(
      canMemberMoveTask(taskAssignedTo103, sampleProject, directivaOtherArea),
      false,
    );
  });

  it("permits Project Representative and Subrepresentative to move any task in the project", () => {
    const repMember: Member = {
      id: 101,
      firstNames: "Líder",
      lastNames: "Proyecto",
      major: "Sistemas",
      role: "miembro",
    };
    const subrepMember: Member = {
      id: 102,
      firstNames: "Sublíder",
      lastNames: "Proyecto",
      major: "Sistemas",
      role: "miembro",
    };

    assert.equal(
      canMemberMoveTask(taskAssignedTo103, sampleProject, repMember),
      true,
    );
    assert.equal(
      canMemberMoveTask(taskAssignedTo104, sampleProject, subrepMember),
      true,
    );
  });

  it("allows regular Member to move only their assigned tasks and blocks moving tareas ajenas", () => {
    const regularMember103: Member = {
      id: 103,
      firstNames: "Carlos",
      lastNames: "Mendoza",
      major: "Sistemas",
      role: "miembro",
    };

    // Member 103 can move task 1 (assigned to them)
    assert.equal(
      canMemberMoveTask(taskAssignedTo103, sampleProject, regularMember103),
      true,
    );
    // Member 103 CANNOT move task 2 (assigned to Daniela 104)
    assert.equal(
      canMemberMoveTask(taskAssignedTo104, sampleProject, regularMember103),
      false,
    );
  });

  it("blocks any move if project is archived", () => {
    const archivedProject: Project = {
      ...sampleProject,
      isArchived: true,
    };
    const presidenciaMember: Member = {
      id: 999,
      firstNames: "Admin",
      lastNames: "Presidencia",
      major: "Sistemas",
      role: "presidencia",
    };

    assert.equal(
      canMemberMoveTask(taskAssignedTo103, archivedProject, presidenciaMember),
      false,
    );
  });

  it("blocks moving any task if user has readOnly session", () => {
    const readOnlyMember: Member = {
      id: 101,
      firstNames: "Líder",
      lastNames: "Inhabilitado",
      major: "Sistemas",
      role: "presidencia",
      readOnly: true,
    };

    assert.equal(
      canMemberMoveTask(taskAssignedTo103, sampleProject, readOnlyMember),
      false,
    );
    assert.equal(
      canMemberMoveTask(
        taskAssignedTo103,
        sampleProject,
        sampleProject.memberships?.[0].member,
        true,
      ),
      false,
    );
  });
});

describe("ProjectKanban UI and ProjectDetail Tab integration", () => {
  const representativeMember: Member = {
    id: 100,
    firstNames: "Líder",
    lastNames: "UNICORE",
    major: "Sistemas",
    role: "miembro",
  };
  let dom: JSDOM;
  const originalFetch = globalThis.fetch;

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

  const samplePhases: ProjectPhase[] = [
    {
      id: 10,
      name: "Fase 1: Diseño",
      orderIndex: 0,
      totalTasks: 2,
      completedTasks: 1,
      progress: 50,
      hasTasks: true,
    },
    {
      id: 20,
      name: "Fase 2: Construcción",
      orderIndex: 1,
      totalTasks: 2,
      completedTasks: 0,
      progress: 0,
      hasTasks: true,
    },
  ];

  const sampleProject: Project = {
    id: 50,
    name: "Plataforma UNICORE",
    description: "Detalle con Kanban",
    startDate: "2026-01-01",
    endDate: "2026-12-31",
    status: "active",
    isArchived: false,
    areaId: 1,
    phases: samplePhases,
    hasTasks: true,
    totalTasks: 4,
    completedTasks: 1,
    progress: 25,
    memberships: [
      { id: 1, memberId: 100, role: "representative" },
      { id: 2, memberId: 200, role: "member" },
      { id: 3, memberId: 300, role: "member" },
    ],
  };

  const sampleTasks: KanbanTask[] = [
    {
      id: 1,
      title: "Diseño de base de datos",
      status: "todo",
      projectId: 50,
      phaseId: 10,
      assignees: [
        {
          id: 1,
          taskId: 1,
          memberId: 200,
          member: { id: 200, firstNames: "Mario", lastNames: "Pérez" },
        },
      ],
    },
    {
      id: 2,
      title: "Construcción de componentes",
      status: "in_progress",
      projectId: 50,
      phaseId: 20,
      assignees: [
        {
          id: 2,
          taskId: 2,
          memberId: 300,
          member: { id: 300, firstNames: "Lucía", lastNames: "Gómez" },
        },
      ],
    },
    {
      id: 3,
      title: "Pruebas de integración",
      status: "in_review",
      projectId: 50,
      phaseId: 10,
      assignees: [
        {
          id: 3,
          taskId: 3,
          memberId: 200,
          member: { id: 200, firstNames: "Mario", lastNames: "Pérez" },
        },
      ],
    },
    {
      id: 4,
      title: "Setup inicial de entorno",
      status: "done",
      projectId: 50,
      phaseId: 10,
      assignees: [],
    },
  ];

  it("switches from «General» to «Tablero» tab and renders the 4 Kanban columns", async () => {
    const { render, fireEvent } = await import("@testing-library/react");

    const { getByTestId, queryByTestId } = render(
      <ProjectDetail
        project={sampleProject}
        portfolioProjects={[]}
        members={[]}
        canManage={true}
        loading={false}
        apiUrl="http://localhost:3000/api"
        accessToken="dummy-token"
        onEdit={() => {}}
        onArchive={async () => {}}
        onError={() => {}}
        onRefresh={async () => {}}
        initialTasks={sampleTasks}
      />,
    );

    // Initial tab is General (Tablero is not mounted yet)
    const tabGeneralContent = getByTestId("tab-content-general");
    assert.ok(tabGeneralContent.className.includes("block"));
    assert.equal(queryByTestId("tab-content-kanban"), null);

    const tabKanban = getByTestId("project-tab-kanban");
    assert.ok(tabKanban);

    // Click Tablero tab
    fireEvent.click(tabKanban);

    const tabKanbanContent = getByTestId("tab-content-kanban");
    assert.ok(tabGeneralContent.className.includes("hidden"));
    assert.ok(tabKanbanContent.className.includes("block"));

    // Kanban board and 4 columns are rendered
    assert.ok(getByTestId("project-kanban-board"));
    assert.ok(getByTestId("kanban-column-todo"));
    assert.ok(getByTestId("kanban-column-in_progress"));
    assert.ok(getByTestId("kanban-column-in_review"));
    assert.ok(getByTestId("kanban-column-done"));

    // Check counts
    assert.equal(getByTestId("kanban-count-todo").textContent?.trim(), "1");
    assert.equal(
      getByTestId("kanban-count-in_progress").textContent?.trim(),
      "1",
    );
    assert.equal(
      getByTestId("kanban-count-in_review").textContent?.trim(),
      "1",
    );
    assert.equal(getByTestId("kanban-count-done").textContent?.trim(), "1");
  });

  it("displays task title, assigned members, and phase name on each card", async () => {
    const { render } = await import("@testing-library/react");

    const { getByTestId } = render(
      <ProjectKanbanBoard
        project={sampleProject}
        apiUrl="http://localhost:3000/api"
        accessToken="dummy-token"
        onRefresh={async () => {}}
        initialTasks={sampleTasks}
      />,
    );

    // Check card 1: assigned to Mario Pérez in Fase 1: Diseño
    assert.equal(
      getByTestId("kanban-task-title-1").textContent?.trim(),
      "Diseño de base de datos",
    );
    assert.equal(
      getByTestId("kanban-task-phase-1").textContent?.trim(),
      "Fase 1: Diseño",
    );
    assert.ok(
      getByTestId("kanban-task-assignees-1").textContent?.includes(
        "Mario Pérez",
      ),
    );

    // Check card 4: unassigned task in Fase 1
    assert.equal(
      getByTestId("kanban-task-title-4").textContent?.trim(),
      "Setup inicial de entorno",
    );
    assert.ok(
      getByTestId("kanban-task-assignees-4").textContent?.includes(
        "Sin asignar",
      ),
    );
  });

  it("includes horizontal scroll container with min-w-[960px] for mobile responsiveness", async () => {
    const { render } = await import("@testing-library/react");

    const { getByTestId } = render(
      <ProjectKanbanBoard
        project={sampleProject}
        apiUrl="http://localhost:3000/api"
        accessToken="dummy-token"
        onRefresh={async () => {}}
        initialTasks={sampleTasks}
      />,
    );

    const scrollContainer = getByTestId("kanban-scroll-container");
    assert.ok(scrollContainer);
    assert.ok(
      scrollContainer.className.includes("overflow-x-auto"),
      "Container must have overflow-x-auto for mobile scrolling",
    );

    const grid = scrollContainer.firstElementChild as HTMLElement;
    assert.ok(grid);
    assert.ok(
      grid.className.includes("min-w-[960px]"),
      "Grid must enforce min-w-[960px] to preserve columns layout",
    );
  });

  it("moving a task to «Hecho» triggers PATCH /tasks/:id/status and onRefresh updating progress", async () => {
    const { render, fireEvent, waitFor } = await import(
      "@testing-library/react"
    );

    const representativeMember: Member = {
      id: 100,
      firstNames: "Líder",
      lastNames: "UNICORE",
      major: "Sistemas",
      role: "miembro",
    };

    let patchCalledWith: { id: number; status: string } | null = null;
    let refreshCalled = false;

    globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/tasks/3/status") && init?.method === "PATCH") {
        const body = JSON.parse(String(init.body)) as { status: string };
        patchCalledWith = { id: 3, status: body.status };
        return new Response(JSON.stringify({ id: 3, status: "done" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("Not found", { status: 404 });
    };

    const { getByTestId } = render(
      <ProjectKanbanBoard
        project={sampleProject}
        currentMember={representativeMember}
        apiUrl="http://localhost:3000/api"
        accessToken="token-123"
        onRefresh={async () => {
          refreshCalled = true;
        }}
        initialTasks={sampleTasks}
      />,
    );

    // Task 3 is in 'in_review'; allowed next is 'done' or 'in_progress'
    const moveDoneBtn = getByTestId("kanban-move-btn-3-done");
    assert.ok(moveDoneBtn);

    fireEvent.click(moveDoneBtn);

    await waitFor(() => {
      assert.deepEqual(patchCalledWith, { id: 3, status: "done" });
      assert.equal(refreshCalled, true);
    });
  });

  it("blocks a regular Member from moving tareas ajenas and shows disabled status", async () => {
    const { render } = await import("@testing-library/react");

    const regularMember200: Member = {
      id: 200,
      firstNames: "Mario",
      lastNames: "Pérez",
      major: "Sistemas",
      role: "miembro",
    };

    const { getByTestId, queryByTestId } = render(
      <ProjectKanbanBoard
        project={sampleProject}
        currentMember={regularMember200}
        apiUrl="http://localhost:3000/api"
        accessToken="dummy-token"
        onRefresh={async () => {}}
        initialTasks={sampleTasks}
      />,
    );

    // Task 1 is assigned to Mario (member 200) -> can move to 'in_progress'
    assert.ok(getByTestId("kanban-move-btn-1-in_progress"));

    // Task 2 is assigned to Lucía (member 300) -> Mario CANNOT move it
    assert.equal(queryByTestId("kanban-move-btn-2-todo"), null);
    assert.equal(queryByTestId("kanban-move-btn-2-in_review"), null);
    assert.ok(getByTestId("kanban-move-disabled-2"));
  });

  it("disables drag and move buttons from the start when session is readOnly", async () => {
    const { render } = await import("@testing-library/react");

    const readOnlyLeader: Member = {
      id: 100,
      firstNames: "Líder",
      lastNames: "Inhabilitado",
      major: "Sistemas",
      role: "presidencia",
      readOnly: true,
    };

    const { getByTestId, queryByTestId } = render(
      <ProjectKanbanBoard
        project={sampleProject}
        currentMember={readOnlyLeader}
        apiUrl="http://localhost:3000/api"
        accessToken="dummy-token"
        onRefresh={async () => {}}
        initialTasks={sampleTasks}
      />,
    );

    // No move buttons should be present
    assert.equal(queryByTestId("kanban-move-btn-1-in_progress"), null);
    assert.equal(queryByTestId("kanban-move-btn-3-done"), null);

    // Cards should show read-only disabled indicator
    assert.ok(getByTestId("kanban-move-disabled-1"));
    assert.equal(
      getByTestId("kanban-move-disabled-1").textContent?.trim(),
      "Modo solo lectura",
    );

    // Cards should not be draggable
    const card1 = getByTestId("kanban-card-1");
    assert.equal(card1.getAttribute("draggable"), "false");
  });

  it("loads remaining pages when more than 100 tasks exist so all tasks and counters match", async () => {
    const { render, waitFor } = await import("@testing-library/react");

    const page1Tasks: KanbanTask[] = Array.from({ length: 100 }, (_, i) => ({
      id: i + 1,
      title: `Tarea #${i + 1}`,
      status: "todo",
      projectId: 50,
      phaseId: 10,
      assignees: [],
    }));

    const page2Tasks: KanbanTask[] = [
      {
        id: 101,
        title: "Tarea #101",
        status: "in_progress",
        projectId: 50,
        phaseId: 10,
        assignees: [],
      },
    ];

    globalThis.fetch = async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("page=1")) {
        return new Response(
          JSON.stringify({
            data: page1Tasks,
            meta: { total: 101, page: 1, limit: 100, lastPage: 2 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("page=2")) {
        return new Response(
          JSON.stringify({
            data: page2Tasks,
            meta: { total: 101, page: 2, limit: 100, lastPage: 2 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("Not found", { status: 404 });
    };

    const { getByTestId } = render(
      <ProjectKanbanBoard
        project={sampleProject}
        apiUrl="http://localhost:3000/api"
        accessToken="dummy-token"
        onRefresh={async () => {}}
      />,
    );

    await waitFor(() => {
      // All 101 tasks should be loaded across columns
      assert.equal(getByTestId("kanban-count-todo").textContent?.trim(), "100");
      assert.equal(
        getByTestId("kanban-count-in_progress").textContent?.trim(),
        "1",
      );
      assert.ok(getByTestId("kanban-card-101"));
    });
  });

  for (const code of ["TIMEOUT", "NETWORK"] as const) {
    it(`retries the current project detail after ${code} and ignores an older timeout`, async (context) => {
      const { act, cleanup, fireEvent, render, waitFor } =
        await import("@testing-library/react");
      const otherProject: Project = {
        ...sampleProject,
        id: 51,
        name: "Sistema de Becas",
      };
      const realSetTimeout = globalThis.setTimeout;
      const deadlines = new Map<string, () => void>();
      let expireRequest: (() => void) | undefined;
      context.mock.method(
        globalThis,
        "setTimeout",
        (callback: () => void, delay?: number) => {
          if (delay === REQUEST_TIMEOUT_MS) expireRequest = callback;
          return realSetTimeout(callback, delay);
        },
      );
      const paths: string[] = [];
      globalThis.fetch = async (input) => {
        const { pathname } = new URL(String(input));
        if (pathname === "/projects") {
          return Response.json({ data: [], meta: { lastPage: 1 } });
        }
        paths.push(pathname);
        if (expireRequest) deadlines.set(pathname, expireRequest);
        if (paths.length === 3) {
          return Response.json({ ...otherProject, name: "Detalle de Becas" });
        }
        if (paths.length === 2 && code === "NETWORK") {
          throw new TypeError("Network unavailable");
        }
        return new Promise<Response>(() => {});
      };

      const view = render(
        <ProjectManagement
          projects={[sampleProject, otherProject]}
          areas={[]}
          members={[]}
          currentRole="presidencia"
          apiUrl="http://api.test"
          accessToken="token"
          onProjectsChanged={async () => {}}
        />,
      );
      try {
        fireEvent.click(
          view.getByRole("button", { name: `Ver detalle de ${sampleProject.name}` }),
        );
        await waitFor(() => assert.ok(deadlines.has("/projects/50")));
        fireEvent.click(view.getByRole("button", { name: /Volver a proyectos/ }));
        fireEvent.click(
          view.getByRole("button", { name: `Ver detalle de ${otherProject.name}` }),
        );
        await waitFor(() => assert.ok(deadlines.has("/projects/51")));
        if (code === "TIMEOUT") {
          await act(async () => deadlines.get("/projects/51")?.());
        }

        const alert = await view.findByRole("alert");
        assert.match(
          alert.textContent ?? "",
          code === "TIMEOUT" ? /no respondió a tiempo/ : /No se pudo conectar/,
        );
        assert.equal(view.queryByText("Cargando…"), null);
        fireEvent.click(view.getByRole("button", { name: "Reintentar" }));
        await view.findByText("Detalle de Becas");
        assert.deepEqual(paths, ["/projects/50", "/projects/51", "/projects/51"]);

        await act(async () => deadlines.get("/projects/50")?.());
        assert.ok(view.getByText("Detalle de Becas"));
        assert.equal(view.queryByRole("alert"), null);
        assert.equal(view.queryByRole("button", { name: "Reintentar" }), null);
      } finally {
        cleanup();
      }
    });
  }

  it("retries archived projects from the detail before enabling experience filtering", async () => {
    const { act, cleanup, fireEvent, render } =
      await import("@testing-library/react");
    const archivedProject: Project = {
      ...sampleProject,
      id: 51,
      isArchived: true,
      labels: [{ name: "Becas" }],
    };
    let rejectArchived: ((error: Error) => void) | undefined;
    let archivedRequests = 0;
    globalThis.fetch = async (input) => {
      const url = new URL(String(input));
      if (url.pathname === `/projects/${sampleProject.id}`) {
        return Response.json(sampleProject);
      }
      assert.equal(url.searchParams.get("archived"), "true");
      archivedRequests++;
      if (archivedRequests === 1) {
        return new Promise<Response>((_, reject) => {
          rejectArchived = reject;
        });
      }
      return Response.json({ data: [archivedProject], meta: { lastPage: 1 } });
    };

    const view = render(
      <ProjectManagement
        projects={[{ ...sampleProject, labels: [{ name: "Sistemas" }] }]}
        areas={[]}
        members={[]}
        currentRole="presidencia"
        apiUrl="http://api.test"
        accessToken="token"
        onProjectsChanged={async () => {}}
      />,
    );
    try {
      fireEvent.click(view.getByRole("button", { name: /Ver detalle/ }));
      fireEvent.click(await view.findByRole("button", { name: "+ Agregar" }));
      const filter = view.getByRole("combobox", {
        name: "Filtrar por etiqueta del proyecto",
      });
      assert.ok(filter.hasAttribute("disabled"));
      const failArchived = rejectArchived;
      assert.ok(failArchived);
      await act(async () => failArchived(new TypeError("Network unavailable")));
      assert.match(view.getByRole("alert").textContent ?? "", /No se pudo conectar/);
      assert.ok(filter.hasAttribute("disabled"));
      assert.equal(view.queryByRole("option", { name: "Proyecto previo: Sistemas" }), null);

      fireEvent.click(view.getByRole("button", { name: "Reintentar" }));
      await view.findByRole("option", { name: "Proyecto previo: Becas" });
      assert.equal(filter.hasAttribute("disabled"), false);
      assert.equal(archivedRequests, 2);
      assert.equal(view.queryByRole("alert"), null);
    } finally {
      cleanup();
    }
  });

  for (const list of ["archived projects", "board"] as const) {
    it(`retries the ${list} after the shared deadline expires`, async (context) => {
      const { cleanup, fireEvent, render, waitFor } =
        await import("@testing-library/react");
      const realSetTimeout = globalThis.setTimeout;
      context.mock.method(
        globalThis,
        "setTimeout",
        (callback: () => void, delay?: number) =>
          realSetTimeout(callback, delay === REQUEST_TIMEOUT_MS ? 30 : delay),
      );
      const response = {
        data: list === "board" ? sampleTasks : [sampleProject],
        meta: { total: 1, page: 1, limit: 100, lastPage: 1 },
      };
      const requests: string[] = [];
      globalThis.fetch = async (input) => {
        const url = new URL(String(input));
        requests.push(url.pathname + url.search);
        const timeoutRequest = list === "board" ? 1 : 2;
        if (requests.length === timeoutRequest) {
          return new Promise<Response>(() => {});
        }
        return Response.json(response);
      };

      const view = render(
        list === "board" ? (
          <ProjectKanbanBoard
            project={sampleProject}
            apiUrl="http://api.test"
            accessToken="token"
            onRefresh={async () => {}}
          />
        ) : (
          <ProjectManagement
            projects={[]}
            areas={[]}
            members={[]}
            currentRole="presidencia"
            apiUrl="http://api.test"
            accessToken="token"
            onProjectsChanged={async () => {}}
          />
        ),
      );
      try {
        if (list === "archived projects") {
          await waitFor(() => assert.equal(requests.length, 1));
          fireEvent.click(view.getByRole("button", { name: "Ver archivados" }));
        }
        const alert = await view.findByRole("alert");
        assert.match(alert.textContent ?? "", /El servidor no respondió a tiempo/);
        fireEvent.click(view.getByRole("button", { name: "Reintentar" }));
        const title = list === "board" ? sampleTasks[0].title : sampleProject.name;
        assert.ok(await view.findByText(title));
        const expected = list === "board"
          ? `/tasks?projectId=${sampleProject.id}&page=1&limit=100`
          : "/projects?page=1&limit=100&archived=true";
        assert.deepEqual(requests, Array(list === "board" ? 2 : 3).fill(expected));
        assert.equal(view.queryByRole("button", { name: "Reintentar" }), null);
      } finally {
        cleanup();
      }
    });
  }

  it("synchronizes the board when moving task to Hecho while switching tabs and updates phase and project progress through ProjectManagement", async () => {
    const { render, fireEvent, waitFor } = await import(
      "@testing-library/react"
    );

    const leaderMember: Member = {
      id: 100,
      firstNames: "Líder",
      lastNames: "UNICORE",
      major: "Sistemas",
      role: "presidencia",
    };

    let serverProject = { ...sampleProject };

    globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";

      if (url.includes("/projects/50") && method === "GET") {
        return new Response(JSON.stringify(serverProject), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }

      if (url.includes("/tasks?") && method === "GET") {
        return new Response(
          JSON.stringify({
            data: sampleTasks,
            meta: { total: 4, page: 1, limit: 100, lastPage: 1 },
          }),
          {
            status: 200,
            headers: { "Content-Type": "application/json" },
          },
        );
      }

      if (url.includes("/tasks/3/status") && method === "PATCH") {
        serverProject = {
          ...serverProject,
          completedTasks: 2,
          progress: 50,
          phases: [
            {
              id: 10,
              name: "Fase 1: Diseño",
              orderIndex: 0,
              totalTasks: 2,
              completedTasks: 2,
              progress: 100,
              hasTasks: true,
            },
            samplePhases[1],
          ],
        };
        return new Response(JSON.stringify({ id: 3, status: "done" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }

      return new Response("Not found", { status: 404 });
    };

    const { getByTestId, getByRole } = render(
      <ProjectManagement
        projects={[sampleProject]}
        areas={[{ id: 1, name: "Área 1" }]}
        members={[leaderMember]}
        accessToken="dummy-token"
        apiUrl="http://localhost:3000/api"
        currentRole="presidencia"
        currentMember={leaderMember}
        onProjectsChanged={async () => {}}
      />,
    );

    // 1. Open project detail
    fireEvent.click(getByRole("button", { name: /Ver detalle/ }));
    await waitFor(() => {
      assert.ok(getByTestId("tab-content-general"));
    });

    // 2. Open Tablero tab
    fireEvent.click(getByTestId("project-tab-kanban"));
    await waitFor(() => {
      assert.ok(getByTestId("kanban-move-btn-3-done"));
    });

    // 3. Move task 3 to done
    fireEvent.click(getByTestId("kanban-move-btn-3-done"));

    // 4. Switch to General while saving
    fireEvent.click(getByTestId("project-tab-general"));
    assert.ok(getByTestId("tab-content-general").className.includes("block"));

    // 5. Switch back to Tablero
    fireEvent.click(getByTestId("project-tab-kanban"));
    assert.ok(getByTestId("tab-content-kanban").className.includes("block"));

    // 6. Verify task remains in Hecho column
    await waitFor(() => {
      const doneColumn = getByTestId("kanban-column-done");
      assert.ok(doneColumn.querySelector('[data-testid="kanban-card-3"]'));
    });

    // 7. Verify project progress updated to 50 % without manual rerender
    await waitFor(() => {
      assert.equal(
        getByTestId("project-progress-card").textContent?.includes("50 %"),
        true,
      );
    });

    // 8. Switch to General tab and verify phase 1 is 100 %
    fireEvent.click(getByTestId("project-tab-general"));
    const phase1Progress = getByTestId("phase-progress-10");
    assert.equal(phase1Progress.textContent?.trim(), "100 %");
  });

  it("does not overwrite active project view if user opened another project while task was saving", async () => {
    const { render, fireEvent, waitFor } = await import(
      "@testing-library/react"
    );

    const leaderMember: Member = {
      id: 100,
      firstNames: "Líder",
      lastNames: "UNICORE",
      major: "Sistemas",
      role: "presidencia",
    };

    const projectA = { ...sampleProject, id: 50, name: "Proyecto A" };
    const projectB = { ...sampleProject, id: 60, name: "Proyecto B" };

    let resolvePatchStatus: ((val: Response) => void) | null = null;
    const patchPromise = new Promise<Response>((resolve) => {
      resolvePatchStatus = resolve;
    });

    globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";

      if (url.includes("/projects/50") && method === "GET") {
        return new Response(JSON.stringify(projectA), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/projects/60") && method === "GET") {
        return new Response(JSON.stringify(projectB), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("/tasks?projectId=50") && method === "GET") {
        return new Response(
          JSON.stringify({
            data: sampleTasks,
            meta: { total: 4, page: 1, limit: 100, lastPage: 1 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/tasks?projectId=60") && method === "GET") {
        return new Response(
          JSON.stringify({
            data: [],
            meta: { total: 0, page: 1, limit: 100, lastPage: 1 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/tasks/3/status") && method === "PATCH") {
        return patchPromise;
      }

      return new Response("Not found", { status: 404 });
    };

    const { getByTestId, getAllByRole, getByRole, findByText } = render(
      <ProjectManagement
        projects={[projectA, projectB]}
        areas={[{ id: 1, name: "Área 1" }]}
        members={[leaderMember]}
        accessToken="dummy-token"
        apiUrl="http://localhost:3000/api"
        currentRole="presidencia"
        currentMember={leaderMember}
        onProjectsChanged={async () => {}}
      />,
    );

    // Open Project A
    const detailButtons = getAllByRole("button", { name: /Ver detalle/ });
    fireEvent.click(detailButtons[0]);
    await findByText("Proyecto A");

    // Open Tablero and start moving task 3
    fireEvent.click(getByTestId("project-tab-kanban"));
    await waitFor(() => assert.ok(getByTestId("kanban-move-btn-3-done")));
    fireEvent.click(getByTestId("kanban-move-btn-3-done"));

    // While save is in-flight, go back to list and open Project B
    fireEvent.click(getByRole("button", { name: /Volver a proyectos/ }));
    await waitFor(() => {
      assert.equal(getAllByRole("button", { name: /Ver detalle/ }).length, 2);
    });

    const updatedDetailButtons = getAllByRole("button", { name: /Ver detalle/ });
    fireEvent.click(updatedDetailButtons[1]);
    await findByText("Proyecto B");

    // Resolve the in-flight patch and refresh for Project A
    resolvePatchStatus!(
      new Response(JSON.stringify({ id: 3, status: "done" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    // Give time to ensure any background promise settles
    await new Promise((r) => setTimeout(r, 60));

    // View should remain on Proyecto B and not jump back to Proyecto A
    assert.ok(document.querySelector("h1")?.textContent?.includes("Proyecto B"));
  });

  it("defers loading tasks until Tablero tab is opened, keeping General free of task errors", async () => {
    const { render, fireEvent } = await import(
      "@testing-library/react"
    );

    let tasksRequested = false;
    let errorReported = "";

    globalThis.fetch = async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/tasks?")) {
        tasksRequested = true;
        return new Response("Database error", { status: 500 });
      }
      return new Response("Not found", { status: 404 });
    };

    const { queryByTestId, getByTestId } = render(
      <ProjectDetail
        project={sampleProject}
        portfolioProjects={[]}
        members={[]}
        canManage={true}
        loading={false}
        apiUrl="http://localhost:3000/api"
        accessToken="dummy-token"
        onError={(err) => {
          errorReported = err;
        }}
        onRefresh={async () => {}}
        onEdit={() => {}}
        onArchive={async () => {}}
      />,
    );

    // In General tab initially: Kanban board is NOT mounted, no tasks requested, no error reported
    assert.equal(tasksRequested, false);
    assert.equal(errorReported, "");
    assert.equal(queryByTestId("project-kanban-board"), null);

    // Click Tablero tab: now it mounts and loads tasks
    fireEvent.click(getByTestId("project-tab-kanban"));

    // Tasks requested and failed, reporting error
    await (await import("@testing-library/react")).waitFor(() => {
      assert.equal(tasksRequested, true);
      assert.match(errorReported, /Error 500/);
    });

    // Switching back to General keeps Tablero mounted (hidden)
    fireEvent.click(getByTestId("project-tab-general"));
    assert.ok(getByTestId("tab-content-kanban").className.includes("hidden"));
  });

  it("rolls back card and displays clear error banner when status update fails", async () => {
    const { render, fireEvent, waitFor } = await import(
      "@testing-library/react"
    );

    globalThis.fetch = async () => {
      return new Response(
        JSON.stringify({ message: "No se pudo conectar con el servidor" }),
        {
          status: 500,
          headers: { "Content-Type": "application/json" },
        },
      );
    };

    const { getByTestId } = render(
      <ProjectKanbanBoard
        project={sampleProject}
        currentMember={representativeMember}
        apiUrl="http://localhost:3000/api"
        accessToken="dummy-token"
        onRefresh={async () => {}}
        initialTasks={sampleTasks}
      />,
    );

    // Move task 1 from 'todo' to 'in_progress'
    const moveBtn = getByTestId("kanban-move-btn-1-in_progress");
    fireEvent.click(moveBtn);

    await waitFor(() => {
      // Error banner must be rendered with error message
      const errorBanner = getByTestId("kanban-error-banner");
      assert.ok(errorBanner);
      assert.ok(
        errorBanner.textContent?.includes(
          "No se pudo conectar con el servidor",
        ),
      );

      // Card 1 must be rolled back to column 'todo'
      const todoColumn = getByTestId("kanban-column-todo");
      assert.ok(todoColumn.querySelector('[data-testid="kanban-card-1"]'));
    });
  });

  it("explains a rejected status transition in Spanish", async () => {
    const { render, fireEvent } = await import("@testing-library/react");

    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({ message: "Cannot transition task from todo to done" }),
        { status: 400, headers: { "Content-Type": "application/json" } },
      );

    const view = render(
      <ProjectKanbanBoard
        project={sampleProject}
        currentMember={representativeMember}
        apiUrl="http://localhost:3000/api"
        accessToken="dummy-token"
        onRefresh={async () => {}}
        initialTasks={sampleTasks}
      />,
    );

    fireEvent.click(view.getByTestId("kanban-move-btn-1-in_progress"));
    await view.findByText(
      "No se puede pasar la tarea de «Por hacer» a «Completada». " +
        "El orden es Por hacer → En progreso → En revisión → Completada, " +
        "y solo se puede avanzar o retroceder un paso.",
    );
  });

  it("explains an invalid drop without requesting a status change", async () => {
    const { render, fireEvent } = await import("@testing-library/react");
    let fetchCalls = 0;
    globalThis.fetch = async () => {
      fetchCalls += 1;
      return new Response(null, { status: 500 });
    };

    const view = render(
      <ProjectKanbanBoard
        project={sampleProject}
        currentMember={representativeMember}
        apiUrl="http://localhost:3000/api"
        accessToken="dummy-token"
        onRefresh={async () => {}}
        initialTasks={sampleTasks}
      />,
    );

    fireEvent.drop(view.getByTestId("kanban-column-done"), {
      dataTransfer: { getData: () => "1" },
    });
    view.getByText(
      "No se puede pasar la tarea de «Por hacer» a «Completada». " +
        "El orden es Por hacer → En progreso → En revisión → Completada, " +
        "y solo se puede avanzar o retroceder un paso.",
    );
    assert.equal(fetchCalls, 0);
  });
});
