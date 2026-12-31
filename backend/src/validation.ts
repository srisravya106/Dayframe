export class InputError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new InputError('Expected a JSON object.');
  }
  return value as Record<string, unknown>;
}

export function text(value: unknown, label: string, max: number, optional = false): string {
  if (typeof value !== 'string' || value.length > max || (!optional && !value.trim())) {
    throw new InputError(`${label} must ${optional ? 'be text' : 'not be blank'} and have at most ${max} characters.`);
  }
  return value.trim();
}

export function integer(value: unknown, label: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new InputError(`${label} must be a whole number from ${min} to ${max}.`);
  }
  return value;
}

export function date(value: unknown, label = 'Date'): string {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const time = new Date(value);
    if (Number.isFinite(+time) && time.toISOString().slice(0, 10) === value) return value;
  }
  throw new InputError(`${label} must be a valid YYYY-MM-DD date.`);
}

export function choice<T extends string>(value: unknown, options: readonly T[], label: string): T {
  for (const option of options) if (value === option) return option;
  throw new InputError(`${label} must be one of: ${options.join(', ')}.`);
}

export function timestamp(value: unknown, label: string): string {
  if (typeof value === 'string') {
    const time = new Date(value);
    if (Number.isFinite(+time) && time.toISOString() === value) return value;
  }
  throw new InputError(`${label} must be an ISO timestamp.`);
}

export function uuid(value: unknown, label: string): string {
  if (typeof value === 'string' && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(value)) return value;
  throw new InputError(`${label} must be a UUID.`);
}
