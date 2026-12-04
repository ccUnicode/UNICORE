import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import test, { afterEach, beforeEach, describe, it } from "node:test";
import { JSDOM } from "jsdom";
import { createElement } from "react";
import { ApiError } from "../lib/auth-client";
import {
  MEMBER_PROFILE_MESSAGES,
  loadMemberProfile,
  normalizeMemberProfile,
} from "./member-profile-client";
import type { ManagedMember } from "./people-management.types";
import {
  MemberPasswordForm,
  validateMemberPassword,
} from "./people-management/member-password-form";

type ResolveAuthClient = (
  specifier: string,
  context: object,
) => { url: string };

const { registerHooks } = nodeModule as typeof nodeModule & {
  registerHooks(hooks: {
    resolve: (
      specifier: string,
      context: object,
      nextResolve: ResolveAuthClient,
    ) => { url: string };
  }): { deregister: () => void };
};

const rawMember = {
  id: 7,
  firstNames: "Ada",
  lastNames: "Lovelace",
  institution: "UNI",
  studentCode: "20260007",
  major: "Ingeniería de Software",
  birthDate: "2004-12-10",
  cycle: 6,
  role: "miembro",
  activityStatus: "active",
  availabilityStatus: "available",
  createdAt: "2026-01-02T10:00:00.000Z",
  updatedAt: "2026-08-03T10:00:00.000Z",
  skills: [{ id: 2, name: " TypeScript " }, null, { name: "" }],
  memberships: [
    {
      id: 4,
      areaId: 3,
      role: "miembro",
      area: { id: 3, name: "Desarrollo", description: null },
    },
  ],
};

test("loads and normalizes a successful member profile", async () => {
  const result = await loadMemberProfile(
    7,
    "secret-token",
    "presidencia",
    async <T>(path: string) => {
      assert.equal(path, "/members");
      return [rawMember] as T;
    },
  );

  assert.equal(result.status, "ready");
  if (result.status !== "ready") return;
  assert.equal(result.member.firstNames, "Ada");
  assert.deepEqual(result.member.skills, [{ id: 2, name: "TypeScript" }]);
  assert.equal(result.member.memberships?.[0].area?.name, "Desarrollo");
  assert.equal(result.member.activityStatus, "active");
  assert.equal(result.member.createdAt, rawMember.createdAt);
});

test("returns a localized unauthorized state without making a request", async () => {
  let requested = false;
  const result = await loadMemberProfile(
    7,
    "secret-token",
    "miembro",
    async <T>() => {
      requested = true;
      return [] as T;
    },
  );

  assert.equal(requested, false);
  assert.deepEqual(result, {
    status: "unauthorized",
    ...MEMBER_PROFILE_MESSAGES.unauthorized,
  });
});

test("returns a localized not-found state for an absent profile", async () => {
  const result = await loadMemberProfile(
    99,
    "secret-token",
    "directiva_de_area",
    async <T>() => [rawMember] as T,
  );

  assert.deepEqual(result, {
    status: "not-found",
    ...MEMBER_PROFILE_MESSAGES.notFound,
  });
});

test("hides technical API errors behind a localized state", async () => {
  const technicalMessage =
    "GET http://localhost:3001/members failed: invalid bearer token";
  const result = await loadMemberProfile(
    7,
    "secret-token",
    "presidencia",
    async () => {
      throw new ApiError(technicalMessage, 500);
    },
  );

  assert.deepEqual(result, {
    status: "error",
    ...MEMBER_PROFILE_MESSAGES.error,
  });
  assert.equal(JSON.stringify(result).includes(technicalMessage), false);
  assert.equal(JSON.stringify(result).includes("/members"), false);
});

test("maps forbidden API responses to the localized unauthorized state", async () => {
  const result = await loadMemberProfile(
    7,
    "secret-token",
    "presidencia",
    async () => {
      throw new ApiError("ForbiddenException: /members", 403);
    },
  );

  assert.deepEqual(result, {
    status: "unauthorized",
    ...MEMBER_PROFILE_MESSAGES.unauthorized,
  });
});

test("normalization strips internal fields for roles without visibility", () => {
  const member = normalizeMemberProfile(rawMember, "miembro");

  assert.ok(member);
  assert.equal(member.institution, undefined);
  assert.equal(member.studentCode, undefined);
  assert.equal(member.birthDate, undefined);
  assert.equal(member.activityStatus, undefined);
  assert.equal(member.availabilityStatus, undefined);
  assert.deepEqual(member.skills, []);
});

test("normalization accepts a member response without internal fields", () => {
  const member = normalizeMemberProfile(
    {
      id: 7,
      firstNames: "Ana",
      lastNames: "Rojas",
      role: "miembro",
    },
    "miembro",
  );

  assert.ok(member);
  assert.equal(member.firstNames, "Ana");
  assert.equal(member.studentCode, undefined);
  assert.deepEqual(member.skills, []);
});

describe("validateMemberPassword", () => {
  it("enforces the inclusive length bounds", () => {
    assert.equal(
      validateMemberPassword("a".repeat(11), "a".repeat(11)),
      "La contraseña debe tener al menos 12 caracteres.",
    );
    assert.equal(validateMemberPassword("a".repeat(12), "a".repeat(12)), null);
    assert.equal(validateMemberPassword("a".repeat(128), "a".repeat(128)), null);
    assert.equal(
      validateMemberPassword("a".repeat(129), "a".repeat(129)),
      "La contraseña no puede superar los 128 caracteres.",
    );
  });

  it("counts code points for the minimum and UTF-16 units for the maximum", () => {
    const shortPassword = "🔑".repeat(11);
    const loginLimit = "🔑".repeat(64);
    const longPassword = "🔑".repeat(128);

    assert.equal(
      validateMemberPassword(shortPassword, shortPassword),
      "La contraseña debe tener al menos 12 caracteres.",
    );
    assert.equal(validateMemberPassword(loginLimit, loginLimit), null);
    assert.equal(
      validateMemberPassword(longPassword, longPassword),
      "La contraseña no puede superar los 128 caracteres.",
    );
  });

  it("compares passwords without trimming spaces", () => {
    const password = " clave segura ";

    assert.equal(validateMemberPassword(password, password), null);
    assert.equal(
      validateMemberPassword(password, password.trim()),
      "Las contraseñas no coinciden.",
    );
  });
});

describe("Password assignment in the member profile", () => {
  const member: ManagedMember = {
    id: 7,
    firstNames: "Daniela",
    lastNames: "Ríos",
    major: "Ingeniería de Software",
    role: "miembro",
  };
  const password = " clave segura ";
  const accessToken = "test-token";
  let dom: JSDOM;
  let testing: typeof import("@testing-library/react");

  beforeEach(async () => {
    dom = new JSDOM("<!doctype html><html><body></body></html>", {
      url: "http://localhost",
    });
    Object.defineProperties(globalThis, {
      window: { configurable: true, value: dom.window },
      document: { configurable: true, value: dom.window.document },
      navigator: { configurable: true, value: dom.window.navigator },
    });
    testing = await import("@testing-library/react");
  });

  afterEach(() => {
    testing?.cleanup();
    dom.window.close();
  });

  function fillForm(view: ReturnType<typeof testing.render>, confirmation: string) {
    testing.fireEvent.change(view.getByLabelText("Nueva contraseña"), {
      target: { value: password },
    });
    testing.fireEvent.change(view.getByLabelText("Confirmar contraseña"), {
      target: { value: confirmation },
    });
    testing.fireEvent.click(view.getByRole("button", { name: "Guardar" }));
  }

  it("shows a mismatch and sends no request", (t) => {
    const fetch = t.mock.method(globalThis, "fetch", async () => new Response());
    const view = testing.render(
      createElement(MemberPasswordForm, {
        member,
        accessToken,
        onClose: t.mock.fn(),
        onSaved: t.mock.fn(),
      }),
    );

    fillForm(view, "otra contraseña");

    assert.equal(fetch.mock.callCount(), 0);
    assert.equal(view.getByRole("alert").textContent, "Las contraseñas no coinciden.");
  });

  it("sends the original password once and clears both fields after saving", async (t) => {
    const { promise, resolve } = Promise.withResolvers<Response>();
    const fetch = t.mock.method(globalThis, "fetch", () => promise);
    const onSaved = t.mock.fn();
    const view = testing.render(
      createElement(MemberPasswordForm, {
        member,
        accessToken,
        onClose: t.mock.fn(),
        onSaved,
      }),
    );
    assert.ok(view.getByRole("dialog", { name: "Asignar contraseña a Daniela Ríos" }));
    assert.ok(view.getByText("Entre 12 y 128 caracteres."));
    const fields = [
      view.getByLabelText("Nueva contraseña") as HTMLInputElement,
      view.getByLabelText("Confirmar contraseña") as HTMLInputElement,
    ];
    for (const field of fields) {
      assert.equal(field.type, "password");
      assert.equal(field.autocomplete, "new-password");
    }

    fillForm(view, password);

    const savingButton = view.getByRole("button", {
      name: "Guardando…",
    }) as HTMLButtonElement;
    assert.equal(savingButton.disabled, true);
    assert.equal(onSaved.mock.callCount(), 0);
    assert.equal(fetch.mock.callCount(), 1);
    const [url, init] = fetch.mock.calls[0].arguments;
    assert.equal(new URL(String(url)).pathname, "/auth/members/7/password");
    assert.equal(init?.method, "PUT");
    assert.equal(init?.body, JSON.stringify({ password }));

    await testing.act(async () => resolve(new Response(null, { status: 204 })));

    assert.equal(onSaved.mock.callCount(), 1);
    assert.deepEqual(fields.map((field) => field.value), ["", ""]);
  });

  it("keeps the form open and reports a rejected request", async (t) => {
    t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 400 }));
    const onSaved = t.mock.fn();
    const onClose = t.mock.fn();
    const view = testing.render(
      createElement(MemberPasswordForm, { member, accessToken, onClose, onSaved }),
    );

    fillForm(view, password);

    const error = await view.findByRole("alert");
    assert.equal(error.textContent, "Revisa los datos ingresados e inténtalo nuevamente.");
    assert.ok(view.getByRole("dialog"));
    assert.equal(onSaved.mock.callCount(), 0);
    assert.equal(onClose.mock.callCount(), 0);
  });

  for (const currentRole of ["presidencia", "directiva_de_area", "miembro"]) {
    it(`shows the password action only to Presidencia when the role is ${currentRole}`, async (t) => {
      // The CommonJS tests run outside Next.js and need its auth-client alias.
      const hooks = registerHooks({
        resolve(specifier, context, nextResolve) {
          return nextResolve(
            specifier === "@/lib/auth-client"
              ? require.resolve("../lib/auth-client")
              : specifier,
            context,
          );
        },
      });
      const { MemberProfileManagementView } = await import("./people-management/profile")
        .finally(() => hooks.deregister());
      const onChanged = t.mock.fn(async () => {});
      const view = testing.render(
        createElement(MemberProfileManagementView, {
          member,
          areas: [],
          projects: [],
          accessToken,
          currentRole,
          onBack: t.mock.fn(),
          onChanged,
        }),
      );

      const action = view.queryByRole("button", { name: "Asignar contraseña" });
      if (currentRole !== "presidencia") {
        assert.equal(action, null);
        return;
      }

      assert.ok(action);
      t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 204 }));
      testing.fireEvent.click(action);
      fillForm(view, password);

      const notice = await view.findByRole("status");
      assert.equal(notice.textContent, "Contraseña asignada a Daniela Ríos.");
      assert.equal(view.queryByRole("dialog"), null);
      assert.equal(onChanged.mock.callCount(), 0);
    });
  }
});
