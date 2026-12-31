import { InputError, integer, object, text, timestamp, uuid } from './validation.ts';
import type { Task } from './tasks.ts';

export const focusMinutes = 25;

export interface FocusSession {
  id: string;
  taskId: string | null;
  taskTitle: string | null;
  completedAt: string;
  durationMinutes: number;
}

export function focusInput(value: unknown): FocusSession {
  const body = object(value);
  const completedAt = timestamp(body.completedAt, 'Session completion');
  if (+new Date(completedAt) > Date.now() + 60_000) throw new InputError('Session completion cannot be in the future.');
  return {
    id: uuid(body.id, 'Session ID'),
    completedAt,
    taskId: body.taskId == null ? null : uuid(body.taskId, 'Task ID'),
    taskTitle: body.taskTitle == null ? null : text(body.taskTitle, 'Task title', 100),
    durationMinutes: body.durationMinutes == null
      ? 25
      : integer(body.durationMinutes, 'Focus duration minutes', 1, 1440),
  };
}

export function associateSession(session: FocusSession, tasks: Task[]): FocusSession {
  return {
    ...session,
    taskTitle: session.taskId ? tasks.find(task => task.id === session.taskId)?.title ?? session.taskTitle : null,
  };
}
