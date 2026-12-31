export const timerStorageKey = 'coach-pomodoro-v1';
export const durations = { focus: 25 * 60_000, short: 5 * 60_000, long: 15 * 60_000 };
export type Mode = keyof typeof durations;

export interface TimerState {
  mode: Mode;
  remaining: number;
  endsAt: number | null;
  id: string | null;
  taskId: string | null;
  taskTitle: string | null;
}

export function newTimer(mode: Mode = 'focus', taskId: string | null = null, taskTitle: string | null = null): TimerState {
  return { mode, remaining: durations[mode], endsAt: null, id: null, taskId, taskTitle };
}

export function remainingTime(state: TimerState, now: number): number {
  return state.endsAt === null ? state.remaining : Math.max(0, state.endsAt - now);
}

export function startTimer(state: TimerState, now: number, id: string): TimerState {
  return { ...state, id: state.id ?? id, endsAt: now + state.remaining };
}

export function pauseTimer(state: TimerState, now: number): TimerState {
  return { ...state, remaining: remainingTime(state, now), endsAt: null };
}

export function restoreTimer(value: string | null): TimerState {
  if (value === null) return newTimer();
  const saved = JSON.parse(value) as TimerState | null;
  if (!saved || !Object.hasOwn(durations, saved.mode) || !Number.isInteger(saved.remaining) ||
      saved.remaining < 0 || saved.remaining > durations[saved.mode] ||
      (saved.endsAt !== null && (!Number.isSafeInteger(saved.endsAt) || saved.endsAt < 0 || !saved.id)) ||
      ![saved.id, saved.taskId, saved.taskTitle].every(field => field === null || typeof field === 'string')) {
    throw new Error('Saved timer state is invalid.');
  }
  return saved;
}
