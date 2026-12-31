import { randomUUID } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Task, TaskCategory } from './tasks.ts';
import { categories } from './tasks.ts';
import type { Plan } from './planner.ts';
import type { FocusSession } from './focus.ts';
import type { Goal } from './goals.ts';
import { reconstructGoal } from './goals.ts';
import { choice, integer, InputError, uuid } from './validation.ts';

export interface State {
  version: 1;
  tasks: Task[];
  plans: Plan[];
  sessions: FocusSession[];
  goals: Goal[];
}

export const emptyState = (): State => ({ version: 1, tasks: [], plans: [], sessions: [], goals: [] });
export const retentionMs = 30 * 24 * 60 * 60 * 1000;

export function prune(state: State, now = Date.now()): boolean {
  const count = state.tasks.length;
  const sessionCount = state.sessions.length;
  state.tasks = state.tasks.filter(task =>
    task.status !== 'completed' || !task.completedAt || Date.parse(task.completedAt) > now - retentionMs);
  state.sessions = state.sessions.filter(session => Date.parse(session.completedAt) > now - retentionMs);
  if (count !== state.tasks.length) removeMissingBlocks(state);
  return count !== state.tasks.length || sessionCount !== state.sessions.length;
}

export function removeMissingBlocks(state: State): void {
  const ids = new Set(state.tasks.map(task => task.id));
  for (const plan of state.plans) plan.blocks = plan.blocks.filter(block => ids.has(block.taskId));
}

export function createStore(path = process.env['COACH_DATA_FILE'] ?? fileURLToPath(new URL('../data/coach.json', import.meta.url))) {
  const file = resolve(path);

  function write(state: State): void {
    mkdirSync(dirname(file), { recursive: true });
    const temp = `${file}.${randomUUID()}.tmp`;
    const fd = openSync(temp, 'wx', 0o600);
    try {
      try {
        writeFileSync(fd, JSON.stringify(state, null, 2) + '\n');
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      renameSync(temp, file);
    } finally {
      if (existsSync(temp)) unlinkSync(temp);
    }
  }

  function read(): { state: State; normalized: boolean } {
    if (!existsSync(file)) return { state: emptyState(), normalized: false };
    const state = JSON.parse(readFileSync(file, 'utf8')) as State;
    if (state?.version !== 1 || !Array.isArray(state.tasks)) throw new Error('Invalid coach data file.');
    let normalized = false;
    if (state.plans === undefined) { state.plans = []; normalized = true; }
    if (!Array.isArray(state.plans)) throw new Error('Invalid daily plans.');
    if (state.sessions === undefined) { state.sessions = []; normalized = true; }
    if (!Array.isArray(state.sessions)) throw new Error('Invalid focus sessions.');
    if (state.goals === undefined) { state.goals = []; normalized = true; }
    if (!Array.isArray(state.goals)) throw new Error('Invalid goals.');

    const goals = state.goals.map(goal => reconstructGoal(goal));
    if (new Set(goals.map(goal => goal.id)).size !== goals.length) {
      throw new InputError('Backup has duplicate goal IDs.');
    }
    if (JSON.stringify(goals) !== JSON.stringify(state.goals)) normalized = true;
    state.goals = goals;

    for (const task of state.tasks) {
      const rawTask = task as unknown as Record<string, unknown>;
      const rawCategory = rawTask.category;
      task.category = rawCategory == null || rawCategory === ''
        ? 'other'
        : choice(rawCategory as string, categories, 'Category') as TaskCategory;
      if (task.category !== rawCategory) normalized = true;

      const rawGoalId = rawTask.goalId;
      task.goalId = rawGoalId == null || rawGoalId === '' ? null : uuid(rawGoalId, 'Goal ID');
      if (task.goalId !== rawGoalId) normalized = true;
      if (task.goalId && !goals.some(goal => goal.id === task.goalId)) {
        throw new InputError('A task references a goal that no longer exists.');
      }
    }

    for (const session of state.sessions) {
      const rawSession = session as unknown as Record<string, unknown>;
      const rawDuration = rawSession.durationMinutes;
      session.durationMinutes = rawDuration == null
        ? 25
        : integer(rawDuration, 'Focus duration minutes', 1, 1440);
      if (session.durationMinutes !== rawDuration) normalized = true;
    }
    return { state, normalized };
  }

  return {
    read(): State {
      const { state, normalized } = read();
      if (prune(state) || normalized) write(state);
      return state;
    },
    update<T>(change: (state: State) => T): T {
      const state = read().state;
      prune(state);
      const result = change(state);
      write(state);
      return result;
    },
  };
}

export type Store = ReturnType<typeof createStore>;
