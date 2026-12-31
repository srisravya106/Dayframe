import type { Task } from './tasks.ts';
import { InputError, integer, object, text } from './validation.ts';

export interface PlanBlock { taskId: string; start: number; end: number }
export interface Plan { day: string; start: number; end: number; blocks: PlanBlock[] }

export function planWindow(value: unknown) {
  const body = object(value);
  const start = integer(body.start, 'Day start', 0, 1438);
  const end = integer(body.end, 'Day end', 1, 1439);
  if (end <= start) throw new InputError('Day end must be after the start.');
  return { start, end };
}

export function planInput(day: string, value: unknown, taskIds: Set<string>): Plan {
  const body = object(value);
  const { start, end } = planWindow(body);
  if (!Array.isArray(body.blocks) || body.blocks.length > 1439) throw new InputError('Expected a list of time blocks.');
  const blocks = body.blocks.map(value => {
    const block = object(value);
    const taskId = text(block.taskId, 'Task ID', 100);
    if (!taskIds.has(taskId)) throw new InputError('A scheduled task no longer exists.');
    const from = integer(block.start, 'Block start', start, end - 1);
    return { taskId, start: from, end: integer(block.end, 'Block end', from + 1, end) };
  }).sort((a, b) => a.start - b.start);
  if (blocks.some((block, i) => i > 0 && blocks[i - 1].end > block.start)) {
    throw new InputError('Time blocks cannot overlap.');
  }
  return { day, start, end, blocks };
}

const rank = { high: 0, medium: 1, low: 2 };
const farFuture = '9999-12-31';

export function generatePlan(tasks: Task[], day: string, start: number, end: number): Plan {
  const ordered = tasks.filter(task => task.status !== 'completed').sort((a, b) =>
    Number(b.deadline !== null && b.deadline <= day) - Number(a.deadline !== null && a.deadline <= day) ||
    rank[a.priority] - rank[b.priority] ||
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
