import { focusMinutes } from './focus.ts';
import type { State } from './store.ts';

type Activity = Pick<State, 'tasks' | 'sessions'>;

function taskStatistics({ tasks, sessions }: Activity, day: string) {
  const active = tasks.filter(task => task.status !== 'completed');
  return {
    day, total: tasks.length, completed: tasks.length - active.length, pending: active.length,
    focusMinutes: sessions.reduce((total, session) => total + (session.durationMinutes ?? focusMinutes), 0),
    overdue: active.filter(task => task.deadline !== null && task.deadline < day),
    today: tasks.filter(task => task.deadline === day),
  };
}

function focusHighlights(
  activity: Activity,
  stats: ReturnType<typeof taskStatistics>,
) {
  const completedSessions = activity.sessions.length;
  const observations: string[] = [];
  if (stats.overdue.length) observations.push('Review overdue tasks and choose one to tackle or reschedule.');
  else if (stats.pending) observations.push('No tasks are overdue. Pick one pending task for your next focus block.');
  else if (stats.completed) observations.push('All retained tasks are complete. Add your next task when ready.');
  else observations.push('Add a task to start tracking your progress.');
  observations.push(completedSessions
    ? 'Use your focus history to see which tasks benefit from dedicated time.'
    : 'Try a focus session to start tracking focused time.');
  const estimatedMinutes = activity.tasks.reduce((total, task) => total + task.duration, 0);
  const actualMinutes = activity.sessions.reduce((total, session) =>
    total + (session.taskId ? session.durationMinutes ?? focusMinutes : 0), 0);
  return {
    completedSessions, estimatedMinutes, actualMinutes, observations,
  };
}

export function dashboard(activity: Activity, day: string) {
  const stats = taskStatistics(activity, day);
  return { ...stats, ...focusHighlights(activity, stats) };
}

export function insights(activity: Activity, day: string) {
  const stats = taskStatistics(activity, day);
  const highlights = focusHighlights(activity, stats);
  return {
    completed: stats.completed, pending: stats.pending, overdue: stats.overdue.length,
    focusMinutes: stats.focusMinutes, ...highlights,
  };
}
