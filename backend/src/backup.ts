import { focusInput } from './focus.ts';
import { reconstructGoal } from './goals.ts';
import { planInput } from './planner.ts';
import { prune, type State } from './store.ts';
import { taskInput } from './tasks.ts';
import { date, InputError, object, timestamp, uuid } from './validation.ts';

function unique(values: string[], label: string): Set<string> {
  const set = new Set(values);
  if (set.size !== values.length) throw new InputError(`Backup has duplicate ${label}.`);
  return set;
}

export function backupInput(value: unknown): State {
  const body = object(value);
  if (body.version !== 1 || !Array.isArray(body.tasks) ||
      !Array.isArray(body.plans) || !Array.isArray(body.sessions)) {
    throw new InputError('Expected a version 1 Coach backup with tasks, plans, and sessions.');
  }
  if (body.goals !== undefined && !Array.isArray(body.goals)) {
    throw new InputError('Invalid goals.');
  }
  const goals = body.goals === undefined
    ? []
    : body.goals.map(reconstructGoal);
  unique(goals.map(goal => goal.id), 'goal IDs');
  const tasks = body.tasks.map(value => {
    const raw = object(value);
    const input = taskInput(raw);
    const id = uuid(raw.id, 'Task ID');
    const createdAt = timestamp(raw.createdAt, 'Task creation');
    const completedAt = input.status === 'completed' ? timestamp(raw.completedAt, 'Task completion') : null;
    if (Date.parse(createdAt) > Date.now() ||
      (completedAt !== null && (completedAt < createdAt || Date.parse(completedAt) > Date.now())) ||
      (completedAt === null && raw.completedAt != null)) {
      throw new InputError('Task timestamps are inconsistent with its status.');
    }
    return {
      ...input,
      id,
      createdAt,
      completedAt,
      category: input.category ?? 'other',
      goalId: input.goalId ?? null,
    };
  });
  const ids = unique(tasks.map(task => task.id), 'task IDs');
  const goalIds = new Set(goals.map(goal => goal.id));
  if (tasks.some(task => task.goalId && !goalIds.has(task.goalId))) {
    throw new InputError('A task references a goal that no longer exists.');
  }
  const plans = body.plans.map(value => {
    const raw = object(value);
    return planInput(date(raw.day, 'Plan date'), raw, ids);
  });
  unique(plans.map(plan => plan.day), 'plan dates');
  const sessions = body.sessions.map(focusInput);
  unique(sessions.map(session => session.id), 'session IDs');
  const state: State = { version: 1, tasks, plans, sessions, goals };
  prune(state);
  return state;
}
