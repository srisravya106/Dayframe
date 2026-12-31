import assert from 'node:assert/strict';
import test from 'node:test';
import { AiServiceError, createAiService } from './ai.ts';
import { generatePlan } from './planner.ts';
import type { Task } from './tasks.ts';

const task: Task = {
  id: '22222222-2222-4222-8222-222222222222',
  title: 'Synthetic private task title',
  description: 'This description must not appear in diagnostics.',
  deadline: null,
  duration: 30,
  priority: 'high',
  status: 'pending',
  category: 'work',
  goalId: null,
  createdAt: '2026-12-01T12:00:00.000Z',
  completedAt: null,
};

const validRanking = {
  ranking: [{
    taskId: task.id,
    reason: 'Important task.',
    suggestedFocusMinutes: 25,
    firstAction: 'Open the project notes and outline the next step.',
  }],
  deferred: [],
  explanation: 'Start with the highest priority task.',
};

async function captureWarnings<T>(run: () => Promise<T>) {
  const originalWarn = console.warn;
  const logs: string[] = [];
  console.warn = (...args: unknown[]) => logs.push(args.map(String).join(' '));
  try {
    return { result: await run(), logs };
  } finally {
    console.warn = originalWarn;
  }
}

function warningRecord(log: string) {
  return JSON.parse(log.slice(log.indexOf('{'))) as Record<string, unknown>;
}

test('retries transient 503 responses a bounded number of times and logs sanitized diagnostics', async () => {
  let attempts = 0;
  const service = createAiService(async () => {
    attempts++;
    throw Object.assign(new Error('synthetic upstream failure'), { status: 503 });
  });

  const { logs } = await captureWarnings(() =>
    assert.rejects(service.planDay([task], '2026-12-07', 540, 1020), error =>
      error instanceof AiServiceError &&
      error.status === 503 &&
      error.message.includes('temporarily unavailable')));

  assert.equal(attempts, 3);
  assert.equal(logs.length, 3);
  const record = warningRecord(logs[0]);
  assert.deepEqual(Object.keys(record).sort(), ['category', 'elapsedMs', 'model', 'status', 'timestamp']);
  assert.equal(record['status'], 503);
  assert.equal(record['category'], 'unavailable');
  assert.equal(typeof record['model'], 'string');
  assert.equal(typeof record['elapsedMs'], 'number');
  assert.match(String(record['timestamp']), /^\d{4}-\d{2}-\d{2}T.*Z$/);
  assert.ok(logs.every(log => !log.includes(task.title) && !log.includes(task.description)));
});

test('does not retry quota or authentication failures', async () => {
  for (const scenario of [
    { status: 429, message: 'quota or rate limit' },
    { status: 401, message: 'API key or project permissions' },
    { status: 403, message: 'API key or project permissions' },
  ]) {
    let attempts = 0;
    const service = createAiService(async () => {
      attempts++;
      throw Object.assign(new Error('synthetic failure'), { status: scenario.status });
    });

    await captureWarnings(() =>
      assert.rejects(service.planDay([task], '2026-12-07', 540, 1020), error =>
        error instanceof AiServiceError &&
        error.status === scenario.status &&
        error.message.includes(scenario.message)));
    assert.equal(attempts, 1);
  }
});

test('retries a timeout and returns the recommendation after recovery', async () => {
  let attempts = 0;
  const service = createAiService(async () => {
    attempts++;
    if (attempts === 1) throw Object.assign(new Error('synthetic timeout'), { status: 504 });
    return validRanking;
  });

  const { result, logs } = await captureWarnings(() =>
    service.planDay([task], '2026-12-07', 540, 1020));

  assert.equal(attempts, 2);
  assert.equal(result.ranking[0].taskId, task.id);
  assert.equal(result.ranking[0].firstAction, 'Open the project notes and outline the next step.');
  assert.equal(result.plan.blocks[0].end - result.plan.blocks[0].start, 25);
  assert.equal(warningRecord(logs[0])['category'], 'timeout');
});

test('builds a priority-ordered focus plan within available time and keeps manual planning usable', async () => {
  const secondTask: Task = {
    ...task,
    id: '33333333-3333-4333-8333-333333333333',
    title: 'Synthetic second task',
    duration: 20,
  };
  const service = createAiService(async () => ({
    ranking: [
      { taskId: task.id, reason: 'Most important.', suggestedFocusMinutes: 15, firstAction: 'Open the project notes.' },
      { taskId: secondTask.id, reason: 'Next priority.', suggestedFocusMinutes: 10, firstAction: 'Review the task brief.' },
    ],
    deferred: [],
    explanation: 'Focus on the highest priority work first.',
  }));
  const recommendation = await service.planDay([task, secondTask], '2026-12-07', 540, 560);

  assert.deepEqual(recommendation.ranking.map(item => item.taskId), [task.id, secondTask.id]);
  assert.deepEqual(recommendation.plan.blocks, [{ taskId: task.id, start: 540, end: 555 }]);
  assert.deepEqual(recommendation.deferred, [{
    taskId: secondTask.id,
    reason: 'It does not fit in the available time after higher-priority tasks.',
  }]);

  const manual = generatePlan([task], '2026-12-07', 540, 570);
  assert.deepEqual(manual.blocks, [{ taskId: task.id, start: 540, end: 570 }]);
});

test('limits recommendations to three tasks and excludes descriptions from the Gemini prompt', async () => {
  const tasks = [task, ...['44444444-4444-4444-8444-444444444444', '55555555-5555-4555-8555-555555555555', '66666666-6666-4666-8666-666666666666'].map((id, index) => ({
    ...task,
    id,
    title: `Synthetic task ${index + 2}`,
  }))];
  let prompt = '';
  const service = createAiService(async input => {
    prompt = input;
    return {
      ranking: tasks.map(item => ({
        taskId: item.id,
        reason: 'Important.',
        suggestedFocusMinutes: 20,
        firstAction: 'Start with the first small step.',
      })),
      deferred: [],
      explanation: 'Synthetic recommendation.',
    };
  });

  await captureWarnings(() =>
    assert.rejects(service.planDay(tasks, '2026-12-07', 540, 1020), error =>
      error instanceof AiServiceError && error.status === 502));
  assert.ok(prompt.includes(task.title));
  assert.ok(!prompt.includes(task.description));
});

test('reports malformed generated responses without exposing input data', async () => {
  const service = createAiService(async () => ({ ranking: [] }));

  const { logs } = await captureWarnings(() =>
    assert.rejects(service.planDay([task], '2026-12-07', 540, 1020), error =>
      error instanceof AiServiceError &&
      error.status === 502 &&
      error.message.includes('invalid recommendation')));

  assert.equal(warningRecord(logs[0])['category'], 'invalid_response');
  assert.ok(logs.every(log => !log.includes(task.title) && !log.includes(task.description)));
});
