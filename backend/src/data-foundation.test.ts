import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { backupInput } from './backup.ts';
import { focusInput } from './focus.ts';
import { reconstructGoal } from './goals.ts';
import { createStore } from './store.ts';
import { saveTask, taskInput } from './tasks.ts';
import { InputError } from './validation.ts';

const now = '2026-12-01T12:00:00.000Z';
const goalId = '11111111-1111-4111-8111-111111111111';
const taskId = '22222222-2222-4222-8222-222222222222';
const sessionId = '33333333-3333-4333-8333-333333333333';

const taskBody = () => ({
  title: 'Plan project',
  description: '',
  deadline: null,
  duration: 30,
  priority: 'medium',
  status: 'pending',
});

test('task category and goalId default for legacy input', () => {
  const input = taskInput(taskBody());
  const task = saveTask(input, undefined, now);
  assert.equal(task.category, 'other');
  assert.equal(task.goalId, null);
});

test('task category rejects unknown values', () => {
  assert.throws(() => taskInput({ ...taskBody(), category: 'health' }), InputError);
});

test('focus session duration defaults to 25 and validates explicit values', () => {
  const base = { id: sessionId, taskId: null, taskTitle: null, completedAt: now };
  assert.equal(focusInput(base).durationMinutes, 25);
  assert.equal(focusInput({ ...base, durationMinutes: 40 }).durationMinutes, 40);
  assert.throws(() => focusInput({ ...base, durationMinutes: 0 }), InputError);
});

test('goal reconstruction validates fields', () => {
  const goal = reconstructGoal({ id: goalId, title: 'Ship MVP', targetDate: '2026-12-31', createdAt: now });
  assert.equal(goal.title, 'Ship MVP');
  assert.equal(goal.targetDate, '2026-12-31');
  assert.throws(() => reconstructGoal({ id: goalId, title: '', createdAt: now }), InputError);
});

test('legacy backup is normalized', () => {
  const state = backupInput({
    version: 1,
    tasks: [{ ...taskBody(), id: taskId, createdAt: now, completedAt: null }],
    plans: [],
    sessions: [{ id: sessionId, taskId: null, taskTitle: null, completedAt: now }],
  });
  assert.deepEqual(state.goals, []);
  assert.equal(state.tasks[0].category, 'other');
  assert.equal(state.tasks[0].goalId, null);
  assert.equal(state.sessions[0].durationMinutes, 25);
});

test('updated backup rejects dangling task goal references', () => {
  assert.throws(() => backupInput({
    version: 1,
    tasks: [{ ...taskBody(), id: taskId, createdAt: now, completedAt: null, category: 'projects', goalId }],
    plans: [],
    sessions: [],
    goals: [],
  }), /goal that no longer exists/i);
});

test('store read adds legacy goals and field defaults', () => {
  const directory = mkdtempSync(join(tmpdir(), 'dayframe-'));
  const file = join(directory, 'coach.json');
  writeFileSync(file, JSON.stringify({
    version: 1,
    tasks: [{ ...taskBody(), id: taskId, createdAt: now, completedAt: null }],
    plans: [],
    sessions: [{ id: sessionId, taskId: null, taskTitle: null, completedAt: now }],
  }));
  try {
    const store = createStore(file);
    const state = store.read();
    assert.deepEqual(state.goals, []);
    assert.equal(state.tasks[0].category, 'other');
    assert.equal(state.tasks[0].goalId, null);
    assert.equal(state.sessions[0].durationMinutes, 25);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
