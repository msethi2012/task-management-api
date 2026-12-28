import express, { NextFunction, Request, Response } from 'express';
import Task from '../models/taskModel';
import { AiProviderError, AiResponseFormatError, ValidationError } from './errors';
import { createProvider } from './provider';
import { TaskAssistant } from './taskAssistant';
import { TaskSnapshot, TriageTaskInput } from './types';
import { validateChatRequest, validateTriageRequest } from './validation';

const router = express.Router();

let assistant: TaskAssistant | undefined;

/** Lazily builds the assistant from environment configuration. */
export function getAssistant(): TaskAssistant {
  if (!assistant) assistant = new TaskAssistant(createProvider());
  return assistant;
}

/** Test hook: inject a provider-backed assistant, or reset to environment configuration. */
export function setAssistant(next: TaskAssistant | undefined): void {
  assistant = next;
}

function meta(a: TaskAssistant) {
  return { provider: a.providerName, model: a.model, mode: a.providerName === 'mock' ? 'offline-mock' : 'live' };
}

function handleError(error: unknown, res: Response, next: NextFunction): void {
  if (error instanceof ValidationError) {
    res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid request', details: error.details } });
    return;
  }
  if (error instanceof AiProviderError) {
    res.status(502).json({ error: { code: 'AI_PROVIDER_ERROR', message: error.message } });
    return;
  }
  if (error instanceof AiResponseFormatError) {
    res.status(502).json({ error: { code: 'AI_RESPONSE_INVALID', message: error.message } });
    return;
  }
  next(error);
}

function toSnapshot(row: any): TaskSnapshot {
  const t = typeof row.get === 'function' ? row.get({ plain: true }) : row;
  return {
    id: t.id,
    title: t.title,
    description: t.description ?? undefined,
    status: t.status ?? undefined,
    category: t.category ?? undefined,
    assignedTo: t.assignedTo ?? undefined,
    dueDate: t.dueDate ? new Date(t.dueDate).toISOString() : undefined,
  };
}

// GET /api/ai/status - which provider is active (never returns keys)
router.get('/status', (_req: Request, res: Response) => {
  res.status(200).json(meta(getAssistant()));
});

// POST /api/ai/chat - natural-language Q&A over tasks
router.post('/chat', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const input = validateChatRequest(req.body);
    let tasks = input.tasks;
    let taskSource: 'request' | 'database' | 'none' = tasks ? 'request' : 'none';
    if (!tasks && input.includeStoredTasks) {
      try {
        const rows = await Task.findAll({ limit: 200, order: [['id', 'ASC']] });
        tasks = rows.map(toSnapshot);
        taskSource = 'database';
      } catch {
        tasks = [];
      }
    }
    const a = getAssistant();
    const reply = await a.chat(input.message, input.history, tasks ?? []);
    res.status(200).json({ reply, context: { taskCount: (tasks ?? []).length, source: taskSource }, ...meta(a) });
  } catch (error) {
    handleError(error, res, next);
  }
});

// POST /api/ai/triage - priority, tags, subtasks and effort recommendation
router.post('/triage', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const input = validateTriageRequest(req.body);
    let task: TriageTaskInput;
    let taskId: number | undefined;
    if (input.taskId !== undefined) {
      const row = await Task.findByPk(input.taskId);
      if (!row) {
        res.status(404).json({ error: { code: 'TASK_NOT_FOUND', message: `Task ${input.taskId} not found` } });
        return;
      }
      const snap = toSnapshot(row);
      taskId = input.taskId;
      task = {
        title: snap.title,
        description: snap.description,
        dueDate: snap.dueDate,
        category: snap.category,
        status: snap.status,
        assignedTo: snap.assignedTo,
      };
    } else {
      task = input.task as TriageTaskInput;
    }
    const a = getAssistant();
    const result = await a.triage(task);
    res.status(200).json({ ...(taskId !== undefined ? { taskId } : {}), task: { title: task.title }, ...result, ...meta(a) });
  } catch (error) {
    handleError(error, res, next);
  }
});

export default router;
