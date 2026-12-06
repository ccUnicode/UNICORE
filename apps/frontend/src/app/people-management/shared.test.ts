import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { join, resolve } from "node:path";
import { describe, it, test } from "node:test";
import { pathToFileURL } from "node:url";
import { JSDOM } from "jsdom";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ApiError } from "../../lib/auth-client";
import type { AreaMetric } from "../people-management.types";
import { MemberInitialsAvatar, memberInitials, messageFrom } from "./shared";

describe("AreasManagementView", () => {
  const sampleArea: AreaMetric = {
    area: {
      id: 1,
      name: "Bienestar Estudiantil",
      description: "Acompañamiento a estudiantes.",
    },
    memberCount: 0,
    projectCount: 0,
    members: [],
    projects: [],
  };

  it("renders area cards without an empty image placeholder", async () => {
    // The CommonJS test build preserves the Next.js import alias.
    const { registerHooks } = nodeModule as typeof nodeModule & {
      registerHooks(hooks: {
        resolve(
          specifier: string,
          context: nodeModule.ResolveHookContext,
          nextResolve: (
            specifier: string,
            context: nodeModule.ResolveHookContext,
          ) => nodeModule.ResolveFnOutput,
        ): nodeModule.ResolveFnOutput;
      }): { deregister(): void };
    };
    const hook = registerHooks({
      resolve(specifier, context, nextResolve) {
        if (specifier === "@/lib/auth-client") {
          return {
            url: pathToFileURL(require.resolve("../../lib/auth-client")).href,
            shortCircuit: true,
          };
        }
        return nextResolve(specifier, context);
      },
    });
    const { AreasManagementView } = await import("./areas").finally(() =>
      hook.deregister(),
    );
    const markup = renderToStaticMarkup(
      createElement(AreasManagementView, {
        metrics: [sampleArea],
        accessToken: "test-token",
        currentRole: "presidencia",
        onSelectArea: () => {},
        onChanged: async () => {},
      }),
    );
    const { window } = new JSDOM(markup);
    try {
      const cards = window.document.querySelectorAll("article");
      assert.equal(cards.length, 1);
      assert.equal(
        cards[0].querySelector("h2")?.textContent,
        sampleArea.area.name,
      );
      assert.equal(
        window.document.querySelector('article [class~="bg-[#d9d9d9]"]'),
        null,
      );
    } finally {
      window.close();
    }
  });
});

test("uses the first letter of the given names and surnames", () => {
  assert.equal(memberInitials("Ana María", "García López"), "AG");
});

test("handles whitespace and a missing name", () => {
  assert.equal(memberInitials("  ana ", "\t garcía "), "AG");
  assert.equal(memberInitials(" ", "garcía"), "G");
  assert.equal(memberInitials("ana", ""), "A");
});

test("uppercases accented letters and ñ", () => {
  assert.equal(memberInitials("álvaro", "ñahui"), "ÁÑ");
  assert.equal(memberInitials("a\u0301lvaro", "n\u0303ahui"), "ÁÑ");
});

test("returns a question mark if neither name contains letters", () => {
  assert.equal(memberInitials("", ""), "?");
  assert.equal(memberInitials(" \t ", " 123- "), "?");
});

describe("MemberInitialsAvatar", () => {
  const sizes = [
    ["sm", "size-12"],
    ["md", "size-[50px]"],
    ["lg", "size-44"],
  ] as const;

  for (const [size, sizeClass] of sizes) {
    it(`renders initials in the ${size} avatar and hides them from assistive technology`, () => {
      const html = renderToStaticMarkup(
        createElement(MemberInitialsAvatar, {
          firstNames: "álvaro",
          lastNames: "ñahui",
          size,
        }),
      );

      assert.match(html, /aria-hidden="true"/);
      assert.match(html, />ÁÑ<\/span>$/);
      assert.ok(html.match(/class="([^"]+)"/)?.[1].split(/\s+/).includes(sizeClass));
    });
  }
});

describe("Member avatars in people management", () => {
  const frontendRoot = resolve(__dirname, "../../..");
  const sourceRoot = join(frontendRoot, "src");
  const peopleRoot = join(sourceRoot, "app", "people-management");
  const views = [
    ["members.tsx", "member", "sm"],
    ["areas.tsx", "leader", "md"],
    ["profile.tsx", "member", "lg"],
  ] as const;

  for (const [file, person, size] of views) {
    it(`uses the ${size} initials avatar in ${file}`, () => {
      const source = readFileSync(join(peopleRoot, file), "utf8");
      const avatar = source.match(/<MemberInitialsAvatar\b[^>]*\/>/)?.[0];

      assert.ok(avatar, `Missing initials avatar in ${file}`);
      assert.ok(avatar.includes(`firstNames={${person}.firstNames}`));
      assert.ok(avatar.includes(`lastNames={${person}.lastNames}`));
      assert.ok(avatar.includes(`size="${size}"`));
    });
  }

  it("removes the fixed avatar asset and references from the frontend", () => {
    const retiredAvatar = ["member", "avatar"].join("-");
    assert.equal(existsSync(join(frontendRoot, "public", "unicore", `${retiredAvatar}.png`)), false);

    const sourceFiles = readdirSync(sourceRoot, { recursive: true, withFileTypes: true });
    for (const file of sourceFiles) {
      if (!file.isFile() || !/\.(?:[jt]sx?|css|json)$/.test(file.name)) continue;

      const path = join(file.parentPath, file.name);
      assert.ok(!readFileSync(path, "utf8").includes(retiredAvatar), path);
    }
  });
});

test("explains how to remove an area membership used by active projects", () => {
  const error = new ApiError(
    "Remove the member from active project teams in this area",
    400,
    "AREA_MEMBERSHIP_HAS_ACTIVE_PROJECTS",
  );

  assert.equal(
    messageFrom(error),
    "Primero retira al miembro de los proyectos activos de esta área y luego vuelve a intentar cambiar o quitar su pertenencia.",
  );
  assert.equal(messageFrom(error).includes("Remove the member"), false);
});
