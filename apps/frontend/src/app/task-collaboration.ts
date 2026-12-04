import type { TaskStatus } from "./project-kanban";

export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  todo: "Por hacer",
  in_progress: "En progreso",
  in_review: "En revisión",
  done: "Completada",
};

export function formatTaskStatusError(message: string): string {
  const match = /^Cannot transition task from (\w+) to (\w+)$/.exec(message);
  if (!match) return message;

  const [, from, to] = match;
  if (
    !Object.hasOwn(TASK_STATUS_LABELS, from) ||
    !Object.hasOwn(TASK_STATUS_LABELS, to)
  ) {
    return message;
  }

  return formatTaskStatusRule(from as TaskStatus, to as TaskStatus);
}

export function formatTaskStatusRule(from: TaskStatus, to: TaskStatus): string {
  const origin = TASK_STATUS_LABELS[from];
  const destination = TASK_STATUS_LABELS[to];
  return (
    `No se puede pasar la tarea de «${origin}» a «${destination}». ` +
    "El orden es Por hacer → En progreso → En revisión → Completada, " +
    "y solo se puede avanzar o retroceder un paso."
  );
}

export type CollaborationMember = {
  id: number;
  firstNames: string;
  lastNames: string;
};

export type TaskCommentItem = {
  id: number;
  taskId: number;
  authorId: number;
  author: CollaborationMember;
  content: string;
  createdAt: string;
};

export function appendTaskComment(
  comments: TaskCommentItem[],
  comment: TaskCommentItem,
): TaskCommentItem[] {
  return [...comments, comment].sort((left, right) => {
    const timestampDifference =
      Date.parse(left.createdAt) - Date.parse(right.createdAt);
    return timestampDifference || left.id - right.id;
  });
}

export function appendCommentToMatchingTask<
  T extends { id: number; comments?: TaskCommentItem[] },
>(task: T | null, comment: TaskCommentItem): T | null {
  if (!task || task.id !== comment.taskId) {
    return task;
  }

  return {
    ...task,
    comments: appendTaskComment(task.comments ?? [], comment),
  };
}

export function formatCollaborationTimestamp(value: string): string {
  return new Intl.DateTimeFormat('es-PE', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value));
}
