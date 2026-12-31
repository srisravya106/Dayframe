import express, { type ErrorRequestHandler } from 'express';
import { AiServiceError, createAiService, type AiService } from './ai.ts';
import { backupInput } from './backup.ts';
import { associateSession, focusInput } from './focus.ts';
import { goalIndex, goalInput, saveGoal } from './goals.ts';
import { generatePlan, planInput, planWindow } from './planner.ts';
import { createStore, emptyState, removeMissingBlocks, retentionMs } from './store.ts';
import { dashboard, insights } from './statistics.ts';
import { saveTask, taskIndex, taskInput } from './tasks.ts';
import { date, InputError } from './validation.ts';

export function createApi(store = createStore(), ai: AiService = createAiService()) {
  const api = express.Router();
  api.use(express.json({ limit: '2mb' }));
  api.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  api.get('/health', (_req, res) => res.json({ status: 'ok' }));
  api.get('/dashboard', (req, res) => {
    const day = date(req.query['day']);
    res.json(dashboard(store.read(), day));
  });
  api.get('/tasks', (_req, res) => res.json(store.read().tasks));
  api.get('/insights', (req, res) => {
    const day = date(req.query['day']);
    res.json(insights(store.read(), day));
  });
  api.post('/tasks', (req, res) => {
    const input = taskInput(req.body);
    if (input.goalId && !store.read().goals.some(goal => goal.id === input.goalId)) {
      throw new InputError('A task references a goal that no longer exists.');
    }
    const task = saveTask(input);
    store.update(state => state.tasks.push(task));
    res.status(201).json(task);
  });
  api.put('/tasks/:id', (req, res) => {
    const input = taskInput(req.body);
    res.json(store.update(state => {
      if (input.goalId && !state.goals.some(goal => goal.id === input.goalId)) {
        throw new InputError('A task references a goal that no longer exists.');
      }
      const index = taskIndex(state.tasks, req.params.id);
      return state.tasks[index] = saveTask(input, state.tasks[index]);
    }));
  });
  api.get('/goals', (_req, res) => res.json(store.read().goals));
  api.post('/goals', (req, res) => {
    const goal = saveGoal(goalInput(req.body));
    store.update(state => state.goals.push(goal));
    res.status(201).json(goal);
  });
  api.put('/goals/:id', (req, res) => {
    const input = goalInput(req.body);
    res.json(store.update(state => {
      const index = goalIndex(state.goals, req.params.id);
      return state.goals[index] = saveGoal(input, state.goals[index]);
    }));
  });
  api.delete('/goals/:id', (req, res) => {
    store.update(state => {
      const index = goalIndex(state.goals, req.params.id);
      state.goals.splice(index, 1);
      for (const task of state.tasks) if (task.goalId === req.params.id) task.goalId = null;
    });
    res.sendStatus(204);
  });
  api.delete('/tasks/:id', (req, res) => {
    store.update(state => {
      state.tasks.splice(taskIndex(state.tasks, req.params.id), 1);
      removeMissingBlocks(state);
    });
    res.sendStatus(204);
  });
  api.get('/plans/:day', (req, res) => {
    const day = date(req.params.day);
    res.json(store.read().plans.find(plan => plan.day === day) ?? null);
  });
  api.delete('/plans/:day', (req, res) => {
    const day = date(req.params.day);
    store.update(state => {
      state.plans = state.plans.filter(plan => plan.day !== day);
    });
    res.sendStatus(204);
  });
  api.post('/ai/plan', async (req, res) => {
    const day = date(req.body?.day);
    const { start, end } = planWindow(req.body);
    const state = store.read();
    res.json(await ai.planDay(state.tasks, day, start, end));
  });
  api.post('/plans/:day/generate', (req, res) => {
    const day = date(req.params.day);
    const { start, end } = planWindow(req.body);
    res.json(generatePlan(store.read().tasks, day, start, end));
  });
  api.put('/plans/:day', (req, res) => {
    const day = date(req.params.day);
    res.json(store.update(state => {
      const plan = planInput(day, req.body, new Set(state.tasks.map(task => task.id)));
      state.plans = [...state.plans.filter(item => item.day !== day), plan];
      return plan;
    }));
  });
  api.get('/focus-sessions', (_req, res) =>
    res.json(store.read().sessions.sort((a, b) => b.completedAt.localeCompare(a.completedAt))));
  api.post('/focus-sessions', (req, res) => {
    const session = focusInput(req.body);
    if (Date.parse(session.completedAt) <= Date.now() - retentionMs) {
      throw new InputError('This session is outside the 30-day retention window.', 410);
    }
    const result = store.update(state => {
      const existing = state.sessions.find(item => item.id === session.id);
      if (existing) return { status: 200, session: existing };
      const saved = associateSession(session, state.tasks);
      state.sessions.push(saved);
      return { status: 201, session: saved };
    });
    res.status(result.status).json(result.session);
  });
  api.get('/data', (_req, res) => res.json(store.read()));
  api.put('/data', (req, res) => {
    const backup = backupInput(req.body);
    store.update(state => Object.assign(state, backup));
    res.sendStatus(204);
  });
  api.delete('/data/completed-tasks', (_req, res) => {
    store.update(state => {
      state.tasks = state.tasks.filter(task => task.status !== 'completed');
      removeMissingBlocks(state);
    });
    res.sendStatus(204);
  });
  api.delete('/data/focus-history', (_req, res) => {
    store.update(state => { state.sessions = []; });
    res.sendStatus(204);
  });
  api.delete('/data', (_req, res) => {
    store.update(state => Object.assign(state, emptyState()));
    res.sendStatus(204);
  });
  api.use((_req, res) => { res.status(404).json({ error: 'API route not found.' }); });
  const errors: ErrorRequestHandler = (error, _req, res, _next) => {
    if (error instanceof InputError) res.status(error.status).json({ error: error.message });
    else if (error instanceof AiServiceError) res.status(error.status).json({ error: error.message });
    else if (error?.type === 'entity.parse.failed') res.status(400).json({ error: 'Invalid JSON body.' });
    else if (error?.type === 'entity.too.large') res.status(413).json({ error: 'JSON body is too large.' });
    else {
      console.error('Coach API request failed:', error);
      res.status(500).json({ error: 'Unable to access coach data.' });
    }
  };
  api.use(errors);
  return api;
}
