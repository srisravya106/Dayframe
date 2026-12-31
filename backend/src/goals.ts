import { randomUUID } from 'node:crypto';
import { date, InputError, object, text, timestamp, uuid } from './validation.ts';

export interface Goal {
  id: string;
  title: string;
  description: string;
  targetDate: string | null;
  createdAt: string;
}

export interface GoalInput {
  title: string;
  description: string;
  targetDate: string | null;
}

export function goalIndex(goals: Goal[], id: string): number {
  const index = goals.findIndex(goal => goal.id === id);
  if (index < 0) throw new InputError('Goal not found.', 404);
  return index;
}

export function goalInput(value: unknown): GoalInput {
  const data = object(value);
  return {
    title: text(data.title, 'Title', 100),
    description: text(data.description ?? '', 'Description', 2000, true),
    targetDate: data.targetDate == null || data.targetDate === ''
      ? null
      : date(data.targetDate, 'Goal target date'),
  };
}

export function saveGoal(input: GoalInput, previous?: Goal, now = new Date().toISOString()): Goal {
  return {
    ...input,
    id: previous?.id ?? randomUUID(),
    createdAt: previous?.createdAt ?? now,
  };
}

export function reconstructGoal(value: unknown): Goal {
  const raw = object(value);
  const input = goalInput(raw);
  const id = uuid(raw.id, 'Goal ID');
  const createdAt = timestamp(raw.createdAt, 'Goal creation');
  if (Date.parse(createdAt) > Date.now()) {
    throw new InputError('Goal creation cannot be in the future.');
  }
  return { ...input, id, createdAt };
}
