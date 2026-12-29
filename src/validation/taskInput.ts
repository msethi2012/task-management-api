import { Request, Response } from 'express';

export interface TaskPayload {
  title?: string;
  description?: string | null;
  assignedTo?: string | null;
  category?: string | null;
  status?: 'Pending' | 'Completed';
  dueDate?: string | null;
}

const TEXT_LIMITS: Record<string, number> = {
  title: 255,
  description: 2000,
  assignedTo: 255,
  category: 255,
};

const STATUSES = ['Pending', 'Completed'];

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Validates a create (partial = false) or update (partial = true) body.
 * Only known task fields are kept, so clients cannot write columns such as id or creationDate.
 */
export function validateTaskPayload(
  body: unknown,
  partial: boolean,
): { ok: true; value: TaskPayload } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  if (!isPlainObject(body)) return { ok: false, errors: ['Request body must be a JSON object'] };

  const value: TaskPayload = {};

  if (body.title === undefined) {
    if (!partial) errors.push('title is required');
  } else if (typeof body.title !== 'string' || !body.title.trim()) {
    errors.push('title must be a non-empty string');
  } else if (body.title.trim().length > TEXT_LIMITS.title) {
    errors.push(`title must be at most ${TEXT_LIMITS.title} characters`);
  } else {
    value.title = body.title.trim();
  }

  for (const key of ['description', 'assignedTo', 'category'] as const) {
    const v = body[key];
    if (v === undefined) continue;
    if (v === null) {
      value[key] = null;
      continue;
    }
    if (typeof v !== 'string') {
      errors.push(`${key} must be a string`);
    } else if (v.length > TEXT_LIMITS[key]) {
      errors.push(`${key} must be at most ${TEXT_LIMITS[key]} characters`);
    } else {
      value[key] = v;
    }
  }

  if (body.status !== undefined) {
    if (typeof body.status !== 'string' || !STATUSES.includes(body.status)) {
      errors.push(`status must be one of ${STATUSES.join(', ')}`);
    } else {
      value.status = body.status as TaskPayload['status'];
    }
  }

  if (body.dueDate !== undefined) {
    if (body.dueDate === null || body.dueDate === '') {
      value.dueDate = null;
    } else if (
      (typeof body.dueDate !== 'string' && typeof body.dueDate !== 'number') ||
      Number.isNaN(new Date(body.dueDate).getTime())
    ) {
      errors.push('dueDate must be a valid date');
    } else {
      value.dueDate = new Date(body.dueDate).toISOString();
    }
  }

  if (partial && Object.keys(value).length === 0 && errors.length === 0) {
    errors.push('Provide at least one of title, description, assignedTo, category, status, dueDate');
  }

  return errors.length ? { ok: false, errors } : { ok: true, value };
}

/** Parses a route id. Returns null when it is not a positive integer. */
export function parseTaskId(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const id = Number(raw);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function parsePositiveInt(raw: unknown, fallback: number, max: number): number | null {
  if (raw === undefined) return fallback;
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  if (n < 1 || n > max) return null;
  return n;
}

/** Validates ?page and ?limit for GET /api/tasks. */
export function parsePagination(query: Request['query']): { ok: true; page: number; limit: number } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const page = parsePositiveInt(query.page, 1, 1_000_000);
  const limit = parsePositiveInt(query.limit, 10, 100);
  if (page === null) errors.push('page must be a positive integer');
  if (limit === null) errors.push('limit must be an integer between 1 and 100');
  if (page === null || limit === null) return { ok: false, errors };
  return { ok: true, page, limit };
}

/**
 * Reads a single filter value such as ?assignedTo or ?category.
 * Returns null when the param is missing, blank, repeated (?x=a&x=b) or too long.
 */
export function parseFilterValue(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  if (!value || value.length > 255) return null;
  return value;
}

export function sendValidationError(res: Response, errors: string[]): void {
  res.status(400).json({ message: 'Validation failed', errors });
}
