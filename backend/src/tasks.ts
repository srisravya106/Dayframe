import { randomUUID } from 'node:crypto';
import { choice, date, InputError, integer, object, text, uuid } from './validation.ts';

export const priorities = ['high', 'medium', 'low'] as const;
export const statuses = ['pending', 'in-progress', 'completed'] as const;
export const categories = ['work', 'personal', 'learning', 'projects', 'other'] as const;

export type TaskCategory = typeof categories[number];

export interface TaskInput {
  title: string;
  description: string;
  deadline: string | null;
  duration: number;
  priority: typeof priorities[number];
  status: typeof statuses[number];
  category?: TaskCategory;
  goalId?: string | null;
}

export interface Task extends TaskInput {
  id: string;
  createdAt: string;
  completedAt: string | null;
  category: TaskCategory;
  goalId: string | null;
}

export function taskIndex(tasks: Task[], id: string): number {
  const index = tasks.findIndex(task => task.id === id);
  if (index < 0) throw new InputError('Task not found.', 404);
  return index;
}

export function taskInput(value: unknown): TaskInput {
  const data = object(value);
  return {
    title: text(data.title, 'Title', 100),
    description: text(data.description ?? '', 'Description', 2000, true),
    deadline: data.deadline == null || data.deadline === '' ? null : date(data.deadline, 'Deadline'),
    duration: integer(data.duration ?? 30, 'Estimated minutes', 1, 1440),
    priority: choice(data.priority ?? 'medium', priorities, 'Priority'),
    status: choice(data.status ?? 'pending', statuses, 'Status'),
    category: data.category == null || data.category === '' ? undefined : choice(data.category, categories, 'Category'),
    goalId: data.goalId === undefined
      ? undefined
      : data.goalId == null || data.goalId === '' ? null : uuid(data.goalId, 'Goal ID'),
  };
}

export function saveTask(input: TaskInput, previous?: Task, now = new Date().toISOString()): Task {
  return {
    ...input,
    category: input.category ?? previous?.category ?? 'other',
    goalId: input.goalId === undefined ? previous?.goalId ?? null : input.goalId,
    id: previous?.id ?? randomUUID(),
    createdAt: previous?.createdAt ?? now,
    completedAt: input.status === 'completed' ? previous?.completedAt ?? now : null,
  };
}
