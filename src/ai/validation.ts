import { ValidationError } from './errors';
import { ChatMessage, TaskSnapshot, TriageTaskInput } from './types';

const MAX_MESSAGE = 4000;
const MAX_TEXT = 4000;
const MAX_HISTORY = 20;
const MAX_TASKS = 200;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function optionalString(obj: Record<string, unknown>, key: string, errors: string[], max = 500): string | undefined {
  const v = obj[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'string') {
    errors.push(`${key} must be a string`);
    return undefined;
  }
  if (v.length > max) errors.push(`${key} must be at most ${max} characters`);
  return v;
}

export interface ChatRequest {
  message: string;
  history: ChatMessage[];
  tasks?: TaskSnapshot[];
  includeStoredTasks: boolean;
}

export function validateChatRequest(body: unknown): ChatRequest {
  const errors: string[] = [];
  if (!isObject(body)) throw new ValidationError(['Request body must be a JSON object']);

  const message = typeof body.message === 'string' ? body.message.trim() : '';
  if (typeof body.message !== 'string' || message === '') errors.push('message is required and must be a non-empty string');
  else if (message.length > MAX_MESSAGE) errors.push(`message must be at most ${MAX_MESSAGE} characters`);

  const history: ChatMessage[] = [];
  if (body.history !== undefined) {
    if (!Array.isArray(body.history)) errors.push('history must be an array');
    else if (body.history.length > MAX_HISTORY) errors.push(`history must contain at most ${MAX_HISTORY} messages`);
    else {
      body.history.forEach((item, i) => {
        if (!isObject(item) || (item.role !== 'user' && item.role !== 'assistant') || typeof item.content !== 'string') {
          errors.push(`history[${i}] must be { role: "user" | "assistant", content: string }`);
        } else if (item.content.length > MAX_MESSAGE) {
          errors.push(`history[${i}].content must be at most ${MAX_MESSAGE} characters`);
        } else {
          history.push({ role: item.role, content: item.content });
        }
      });
    }
  }

  let tasks: TaskSnapshot[] | undefined;
  if (body.tasks !== undefined) {
    if (!Array.isArray(body.tasks)) errors.push('tasks must be an array');
    else if (body.tasks.length > MAX_TASKS) errors.push(`tasks must contain at most ${MAX_TASKS} items`);
    else {
      tasks = [];
      body.tasks.forEach((item, i) => {
        if (!isObject(item) || typeof item.title !== 'string') {
          errors.push(`tasks[${i}] must be an object with a string title`);
          return;
        }
        const snap: TaskSnapshot = { title: item.title };
        if (typeof item.id === 'number' || typeof item.id === 'string') snap.id = item.id;
        for (const key of ['description', 'status', 'category', 'assignedTo', 'dueDate'] as const) {
          if (item[key] !== undefined && item[key] !== null) snap[key] = String(item[key]);
        }
        tasks!.push(snap);
      });
    }
  }

  if (body.includeStoredTasks !== undefined && typeof body.includeStoredTasks !== 'boolean') {
    errors.push('includeStoredTasks must be a boolean');
  }

  if (errors.length) throw new ValidationError(errors);
  return { message, history, tasks, includeStoredTasks: body.includeStoredTasks !== false };
}

export interface TriageRequest {
  task?: TriageTaskInput;
  taskId?: number;
}

export function validateTriageRequest(body: unknown): TriageRequest {
  const errors: string[] = [];
  if (!isObject(body)) throw new ValidationError(['Request body must be a JSON object']);

  if (body.taskId !== undefined) {
    const id = Number(body.taskId);
    if (!Number.isInteger(id) || id <= 0) errors.push('taskId must be a positive integer');
    if (body.task !== undefined) errors.push('provide either taskId or task, not both');
    if (errors.length) throw new ValidationError(errors);
    return { taskId: id };
  }

  const source = body.task !== undefined ? body.task : body;
  if (!isObject(source)) throw new ValidationError(['task must be a JSON object']);

  const title = typeof source.title === 'string' ? source.title.trim() : '';
  if (typeof source.title !== 'string' || title === '') errors.push('title is required and must be a non-empty string');
  else if (title.length > 300) errors.push('title must be at most 300 characters');

  const task: TriageTaskInput = { title };
  task.description = optionalString(source, 'description', errors, MAX_TEXT);
  task.category = optionalString(source, 'category', errors);
  task.status = optionalString(source, 'status', errors);
  task.assignedTo = optionalString(source, 'assignedTo', errors);
  const dueDate = optionalString(source, 'dueDate', errors);
  if (dueDate !== undefined && dueDate !== '' && Number.isNaN(new Date(dueDate).getTime())) {
    errors.push('dueDate must be a valid date string');
  }
  task.dueDate = dueDate || undefined;

  if (errors.length) throw new ValidationError(errors);
  return { task };
}
