export type Priority = 'high' | 'medium' | 'low';
export type TaskStatus = 'pending' | 'in-progress' | 'completed';

export interface TaskInput {
  title: string;
  description?: string;
  priority?: Priority;
  deadline?: string | null;
  duration?: number;
  status?: TaskStatus;
}

export interface TaskUpdateInput extends TaskInput {
  description: string;
  status: TaskStatus;
}

export interface Task {
  id: string;
  title: string;
  description: string;
  deadline: string | null;
  duration: number;
  priority: Priority;
  status: TaskStatus;
  createdAt: string;
  completedAt: string | null;
}

export interface PlanBlock { taskId: string; start: number; end: number }
export interface Plan { day: string; start: number; end: number; blocks: PlanBlock[] }

export interface FocusSession {
  id: string;
  taskId: string | null;
  taskTitle: string | null;
  completedAt: string;
  durationMinutes: number;
}

export interface DashboardData {
  day: string;
  total: number;
  completed: number;
  pending: number;
  focusMinutes: number;
  overdue: Task[];
  today: Task[];
  completedSessions: number;
  estimatedMinutes: number;
  actualMinutes: number;
  observations: string[];
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

interface DataState {
  version: 1;
  tasks: Task[];
  plans: Plan[];
  sessions: FocusSession[];
}

export class LocalDataError extends Error {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export const localStoreStorageKey = 'dayframe-data-v1';
const retentionMs = 30 * 24 * 60 * 60 * 1000;
const maxBackupBytes = 2 * 1024 * 1024;
const priorities: readonly Priority[] = ['high', 'medium', 'low'];
const statuses: readonly TaskStatus[] = ['pending', 'in-progress', 'completed'];
const priorityRank: Record<Priority, number> = { high: 0, medium: 1, low: 2 };
const farFuture = '9999-12-31';

function record(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new LocalDataError(`${label} must be a JSON object.`);
  }
  return value as Record<string, unknown>;
}

function text(value: unknown, label: string, maxLength: number, optional = false): string {
  if (typeof value !== 'string' || value.length > maxLength || (!optional && !value.trim())) {
    throw new LocalDataError(`${label} must ${optional ? 'be text' : 'not be blank'} and have at most ${maxLength} characters.`);
  }
  return value.trim();
}

function integer(value: unknown, label: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new LocalDataError(`${label} must be a whole number from ${min} to ${max}.`);
  }
  return value;
}

function validDate(value: unknown, label: string): string {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const parsed = new Date(`${value}T00:00:00.000Z`);
    if (Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value) return value;
  }
  throw new LocalDataError(`${label} must be a valid YYYY-MM-DD date.`);
}

function timestamp(value: unknown, label: string): string {
  if (typeof value === 'string') {
    const parsed = new Date(value);
    if (Number.isFinite(parsed.getTime()) && parsed.toISOString() === value) return value;
  }
  throw new LocalDataError(`${label} must be an ISO timestamp.`);
}

function uuid(value: unknown, label: string): string {
  if (typeof value === 'string' && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(value)) return value;
  throw new LocalDataError(`${label} must be a UUID.`);
}

function unique(values: string[], label: string): Set<string> {
  const result = new Set(values);
  if (result.size !== values.length) throw new LocalDataError(`Data contains duplicate ${label}.`);
  return result;
}

function normalizeTask(value: unknown): Task {
  const input = record(value, 'Task');
  const id = uuid(input['id'], 'Task ID');
  const title = text(input['title'], 'Title', 100);
  const description = text(input['description'] ?? '', 'Description', 2000, true);
  const deadline = input['deadline'] == null || input['deadline'] === ''
    ? null
    : validDate(input['deadline'], 'Deadline');
  const duration = integer(input['duration'] ?? 30, 'Estimated minutes', 1, 1440);
  const priority = input['priority'] ?? 'medium';
  const status = input['status'] ?? 'pending';
  if (!priorities.includes(priority as Priority)) throw new LocalDataError('Priority is invalid.');
  if (!statuses.includes(status as TaskStatus)) throw new LocalDataError('Task status is invalid.');
  const createdAt = timestamp(input['createdAt'], 'Task creation');
  const completedAt = status === 'completed'
    ? timestamp(input['completedAt'], 'Task completion')
    : null;
  if (Date.parse(createdAt) > Date.now() ||
      (completedAt !== null && (completedAt < createdAt || Date.parse(completedAt) > Date.now())) ||
      (completedAt === null && input['completedAt'] != null)) {
    throw new LocalDataError('Task timestamps are inconsistent with its status.');
  }
  return {
    id, title, description, deadline, duration, priority: priority as Priority,
    status: status as TaskStatus, createdAt, completedAt,
  };
}

function normalizePlan(value: unknown, taskIds: Set<string>): Plan {
  const input = record(value, 'Plan');
  const day = validDate(input['day'], 'Plan date');
  const start = integer(input['start'], 'Day start', 0, 1438);
  const end = integer(input['end'], 'Day end', 1, 1439);
  if (end <= start) throw new LocalDataError('Day end must be after the start.');
  if (!Array.isArray(input['blocks']) || input['blocks'].length > 1439) {
    throw new LocalDataError('Expected a list of time blocks.');
  }
  const blocks = input['blocks'].map(value => {
    const block = record(value, 'Time block');
    const taskId = uuid(block['taskId'], 'Task ID');
    if (!taskIds.has(taskId)) throw new LocalDataError('A scheduled task no longer exists.');
    const blockStart = integer(block['start'], 'Block start', start, end - 1);
    const blockEnd = integer(block['end'], 'Block end', blockStart + 1, end);
    return { taskId, start: blockStart, end: blockEnd };
  }).sort((a, b) => a.start - b.start);
  if (blocks.some((block, index) => index > 0 && blocks[index - 1].end > block.start)) {
    throw new LocalDataError('Time blocks cannot overlap.');
  }
  return { day, start, end, blocks };
}

function normalizeSession(value: unknown): FocusSession {
  const input = record(value, 'Focus session');
  const completedAt = timestamp(input['completedAt'], 'Session completion');
  if (Date.parse(completedAt) > Date.now() + 60_000) {
    throw new LocalDataError('Session completion cannot be in the future.');
  }
  return {
    id: uuid(input['id'], 'Session ID'),
    completedAt,
    taskId: input['taskId'] == null ? null : uuid(input['taskId'], 'Task ID'),
    taskTitle: input['taskTitle'] == null ? null : text(input['taskTitle'], 'Task title', 100),
    durationMinutes: integer(input['durationMinutes'] ?? 25, 'Focus duration minutes', 1, 1440),
  };
}

function normalizeState(value: unknown): DataState {
  const input = record(value, 'Saved data');
  if (input['version'] !== 1 || !Array.isArray(input['tasks']) ||
      !Array.isArray(input['plans']) || !Array.isArray(input['sessions'])) {
    throw new LocalDataError('Expected a version 1 Dayframe backup with tasks, plans, and sessions.');
  }
  const tasks = input['tasks'].map(normalizeTask);
  const taskIds = unique(tasks.map(task => task.id), 'task IDs');
  const plans = input['plans'].map(plan => normalizePlan(plan, taskIds));
  unique(plans.map(plan => plan.day), 'plan dates');
  const sessions = input['sessions'].map(normalizeSession);
  unique(sessions.map(session => session.id), 'session IDs');
  return { version: 1, tasks, plans, sessions };
}

function emptyState(): DataState {
  return { version: 1, tasks: [], plans: [], sessions: [] };
}

function removeMissingBlocks(state: DataState): void {
  const taskIds = new Set(state.tasks.map(task => task.id));
  for (const plan of state.plans) plan.blocks = plan.blocks.filter(block => taskIds.has(block.taskId));
}

function prune(state: DataState, now = Date.now()): boolean {
  const previousTaskCount = state.tasks.length;
  const previousSessionCount = state.sessions.length;
  state.tasks = state.tasks.filter(task =>
    task.status !== 'completed' || !task.completedAt || Date.parse(task.completedAt) > now - retentionMs);
  state.sessions = state.sessions.filter(session => Date.parse(session.completedAt) > now - retentionMs);
  if (state.tasks.length !== previousTaskCount) removeMissingBlocks(state);
  return state.tasks.length !== previousTaskCount || state.sessions.length !== previousSessionCount;
}

function generatePlan(tasks: Task[], day: string, start: number, end: number): Plan {
  if (end <= start) throw new LocalDataError('Day end must be after the start.');
  const ordered = tasks.filter(task => task.status !== 'completed').sort((a, b) =>
    Number(b.deadline !== null && b.deadline <= day) - Number(a.deadline !== null && a.deadline <= day) ||
    priorityRank[a.priority] - priorityRank[b.priority] ||
    (a.deadline ?? farFuture).localeCompare(b.deadline ?? farFuture) ||
    a.duration - b.duration || a.createdAt.localeCompare(b.createdAt));
  const blocks: PlanBlock[] = [];
  let cursor = start;
  for (const task of ordered) {
    if (cursor + task.duration > end) continue;
    blocks.push({ taskId: task.id, start: cursor, end: cursor + task.duration });
    cursor += task.duration;
  }
  return { day, start, end, blocks };
}

function dashboardData(state: DataState, day: string): DashboardData {
  const active = state.tasks.filter(task => task.status !== 'completed');
  const completed = state.tasks.length - active.length;
  const overdue = active.filter(task => task.deadline !== null && task.deadline < day);
  const sessions = state.sessions;
  const estimatedMinutes = state.tasks.reduce((total, task) => total + task.duration, 0);
  const actualMinutes = sessions.reduce((total, session) =>
    total + (session.taskId ? session.durationMinutes : 0), 0);
  const observations: string[] = [];
  if (overdue.length) observations.push('Review overdue tasks and choose one to tackle or reschedule.');
  else if (active.length) observations.push('No tasks are overdue. Pick one pending task for your next focus block.');
  else if (completed) observations.push('All retained tasks are complete. Add your next task when ready.');
  else observations.push('Add a task to start tracking your progress.');
  observations.push(sessions.length
    ? 'Use your focus history to see which tasks benefit from dedicated time.'
    : 'Try a focus session to start tracking focused time.');
  return {
    day, total: state.tasks.length, completed, pending: active.length,
    focusMinutes: sessions.reduce((total, session) => total + session.durationMinutes, 0),
    overdue, today: state.tasks.filter(task => task.deadline === day),
    completedSessions: sessions.length, estimatedMinutes, actualMinutes, observations,
  };
}

export class BrowserStore {
  private readonly storage: StorageLike;

  constructor(storage: StorageLike) {
    this.storage = storage;
  }

  private read(): DataState {
    const raw = this.storage.getItem(localStoreStorageKey);
    let value: unknown;
    if (raw !== null) {
      try { value = JSON.parse(raw) as unknown; }
      catch { throw new LocalDataError('Saved data is unreadable. Reset this browser data to start fresh.'); }
    }
    const state = raw === null ? emptyState() : normalizeState(value);
    if (prune(state)) this.write(state);
    if (raw === null) this.write(state);
    return state;
  }

  private write(state: DataState): void {
    try {
      this.storage.setItem(localStoreStorageKey, JSON.stringify(state));
    } catch {
      throw new LocalDataError('This browser could not save the data. Export a backup or clear some data, then try again.', 507);
    }
  }

  private update<T>(change: (state: DataState) => T): T {
    const state = this.read();
    const result = change(state);
    this.write(state);
    return result;
  }

  tasks(): Task[] {
    return this.read().tasks;
  }

  dashboard(day: string): DashboardData {
    return dashboardData(this.read(), validDate(day, 'Dashboard date'));
  }

  plan(day: string): Plan | null {
    const date = validDate(day, 'Plan date');
    return this.read().plans.find(item => item.day === date) ?? null;
  }

  generatePlan(day: string, start: number, end: number): Plan {
    return generatePlan(this.read().tasks, validDate(day, 'Plan date'),
      integer(start, 'Day start', 0, 1438), integer(end, 'Day end', 1, 1439));
  }

  savePlan(value: Plan): Plan {
    return this.update(state => {
      const plan = normalizePlan(value, new Set(state.tasks.map(task => task.id)));
      state.plans = [...state.plans.filter(item => item.day !== plan.day), plan];
      return plan;
    });
  }

  deletePlan(day: string): void {
    const date = validDate(day, 'Plan date');
    this.update(state => { state.plans = state.plans.filter(plan => plan.day !== date); });
  }

  focusSessions(): FocusSession[] {
    return this.read().sessions.sort((a, b) => b.completedAt.localeCompare(a.completedAt));
  }

  saveSession(value: FocusSession): FocusSession {
    const session = normalizeSession(value);
    if (Date.parse(session.completedAt) <= Date.now() - retentionMs) {
      throw new LocalDataError('This session is outside the 30-day retention window.', 410);
    }
    return this.update(state => {
      const existing = state.sessions.find(item => item.id === session.id);
      if (existing) return existing;
      const saved = {
        ...session,
        taskTitle: session.taskId
          ? state.tasks.find(task => task.id === session.taskId)?.title ?? session.taskTitle
          : null,
      };
      state.sessions.push(saved);
      return saved;
    });
  }

  exportData(): string {
    return JSON.stringify(this.read(), null, 2);
  }

  importData(value: unknown): void {
    const raw = JSON.stringify(value);
    if (new TextEncoder().encode(raw).byteLength > maxBackupBytes) {
      throw new LocalDataError('The backup exceeds the 2 MB import limit.', 413);
    }
    const state = normalizeState(value);
    prune(state);
    this.write(state);
  }

  clearData(part?: 'completed-tasks' | 'focus-history'): void {
    if (!part) {
      this.write(emptyState());
      return;
    }
    this.update(state => {
      if (part === 'focus-history') {
        state.sessions = [];
        return;
      }
      state.tasks = state.tasks.filter(task => task.status !== 'completed');
      removeMissingBlocks(state);
    });
  }

  saveTask(value: TaskInput | TaskUpdateInput, id?: string): Task {
    return this.update(state => {
      const previous = id ? state.tasks.find(task => task.id === id) : undefined;
      if (id && !previous) throw new LocalDataError('Task not found.', 404);
      const taskInput = record(value, 'Task');
      const title = text(taskInput['title'], 'Title', 100);
      const description = text(taskInput['description'] ?? '', 'Description', 2000, true);
      const deadline = taskInput['deadline'] == null || taskInput['deadline'] === ''
        ? null
        : validDate(taskInput['deadline'], 'Deadline');
      const duration = integer(taskInput['duration'] ?? 30, 'Estimated minutes', 1, 1440);
      const priority = taskInput['priority'] ?? 'medium';
      const status = taskInput['status'] ?? 'pending';
      if (!priorities.includes(priority as Priority)) throw new LocalDataError('Priority is invalid.');
      if (!statuses.includes(status as TaskStatus)) throw new LocalDataError('Task status is invalid.');
      const now = new Date().toISOString();
      const task: Task = {
        id: previous?.id ?? this.newId(),
        title, description, deadline, duration,
        priority: priority as Priority, status: status as TaskStatus,
        createdAt: previous?.createdAt ?? now,
        completedAt: status === 'completed' ? previous?.completedAt ?? now : null,
      };
      if (previous) state.tasks[state.tasks.indexOf(previous)] = task;
      else state.tasks.push(task);
      return task;
    });
  }

  deleteTask(id: string): void {
    this.update(state => {
      const index = state.tasks.findIndex(task => task.id === id);
      if (index < 0) throw new LocalDataError('Task not found.', 404);
      state.tasks.splice(index, 1);
      removeMissingBlocks(state);
    });
  }

  private newId(): string {
    if (typeof crypto === 'undefined' || typeof crypto.randomUUID !== 'function') {
      throw new LocalDataError('Secure random IDs are unavailable in this browser. Use a current browser over HTTPS.', 500);
    }
    return crypto.randomUUID();
  }
}
