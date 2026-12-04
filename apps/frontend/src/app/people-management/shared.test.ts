import assert from "node:assert/strict";
import test from "node:test";
import { ApiError } from "../../lib/auth-client";
import { memberInitials, messageFrom } from "./shared";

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
