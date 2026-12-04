import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  appendCommentToMatchingTask,
  appendTaskComment,
  formatTaskStatusError,
  formatTaskStatusRule,
  TaskCommentItem,
} from "./task-collaboration";

it("explains the order when a task would skip a status", () => {
  assert.equal(
    formatTaskStatusRule("todo", "done"),
    "No se puede pasar la tarea de «Por hacer» a «Completada». " +
      "El orden es Por hacer → En progreso → En revisión → Completada, " +
      "y solo se puede avanzar o retroceder un paso.",
  );
});

describe("formatTaskStatusError", () => {
  it("translates invalid transitions between known statuses", () => {
    assert.equal(
      formatTaskStatusError("Cannot transition task from todo to in_review"),
      "No se puede pasar la tarea de «Por hacer» a «En revisión». " +
        "El orden es Por hacer → En progreso → En revisión → Completada, " +
        "y solo se puede avanzar o retroceder un paso.",
    );
  });

  it("preserves unrelated messages", () => {
    const message = "No se encontró la tarea";
    assert.equal(formatTaskStatusError(message), message);
  });

  it("preserves transitions with unknown statuses", () => {
    const message = "Cannot transition task from foo to bar";
    assert.equal(formatTaskStatusError(message), message);
  });
});

const comment = (
  id: number,
  createdAt: string,
  content = `Comentario ${id}`,
): TaskCommentItem => ({
  id,
  taskId: 10,
  authorId: 3,
  author: { id: 3, firstNames: 'Ana', lastNames: 'Torres' },
  content,
  createdAt,
});

describe('task collaboration helpers', () => {
  it('appends a created comment without mutating the server snapshot', () => {
    const current = [comment(1, '2026-08-03T12:00:00.000Z')];
    const result = appendTaskComment(
      current,
      comment(2, '2026-08-03T12:01:00.000Z'),
    );

    assert.deepEqual(result.map(({ id }) => id), [1, 2]);
    assert.deepEqual(current.map(({ id }) => id), [1]);
  });

  it('keeps comments in chronological order', () => {
    const result = appendTaskComment(
      [comment(2, '2026-08-03T12:01:00.000Z')],
      comment(1, '2026-08-03T12:00:00.000Z'),
    );

    assert.deepEqual(result.map(({ id }) => id), [1, 2]);
  });

  it('ignores a late response from a different task', () => {
    const currentTask = { id: 11, comments: [] };
    const lateComment = comment(2, '2026-08-03T12:01:00.000Z');

    const result = appendCommentToMatchingTask(currentTask, lateComment);

    assert.equal(result, currentTask);
    assert.deepEqual(currentTask.comments, []);
  });
});
