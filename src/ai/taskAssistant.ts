import { AiResponseFormatError } from './errors';
import { AiProvider, ChatMessage, Priority, TaskSnapshot, TriageResult, TriageTaskInput } from './types';

const PRIORITIES: Priority[] = ['low', 'medium', 'high', 'critical'];
const EFFORTS = ['small', 'medium', 'large'] as const;

export const CHAT_SYSTEM_PROMPT =
  'You are the AI Task Assistant for a task-management REST API. Answer questions about the tasks in context concisely and factually. ' +
  'If the answer is not supported by the task list, say so. Do not invent tasks.';

export const TRIAGE_SYSTEM_PROMPT =
  'You are a smart task triage engine. Analyse the task and respond with a JSON object only, with keys: ' +
  '"priority" (one of low, medium, high, critical), "tags" (array of 1-5 short lowercase strings), ' +
  '"subtasks" (array of 2-6 short actionable strings), "estimatedEffort" (one of small, medium, large) and ' +
  '"rationale" (one or two sentences).';

function extractJson(text: string): unknown {
  const trimmed = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```$/, '').trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start !== -1 && end > start) {
      try {
        return JSON.parse(trimmed.slice(start, end + 1));
      } catch {
        /* fall through */
      }
    }
    throw new AiResponseFormatError('Model response was not valid JSON');
  }
}

function stringArray(value: unknown, max: number): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((v): v is string => typeof v === 'string' && v.trim() !== '')
    .map((v) => v.trim())
    .slice(0, max);
}

export function normalizeTriage(raw: unknown): TriageResult {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new AiResponseFormatError('Model response was not a JSON object');
  }
  const obj = raw as Record<string, unknown>;
  const priority = typeof obj.priority === 'string' ? (obj.priority.toLowerCase() as Priority) : undefined;
  if (!priority || !PRIORITIES.includes(priority)) {
    throw new AiResponseFormatError('Model response is missing a valid priority');
  }
  const effort = typeof obj.estimatedEffort === 'string' ? obj.estimatedEffort.toLowerCase() : 'medium';
  const tags = stringArray(obj.tags, 5).map((t) => t.toLowerCase());
  const subtasks = stringArray(obj.subtasks, 6);
  return {
    priority,
    tags: tags.length ? tags : ['general'],
    subtasks,
    estimatedEffort: (EFFORTS as readonly string[]).includes(effort) ? (effort as TriageResult['estimatedEffort']) : 'medium',
    rationale: typeof obj.rationale === 'string' ? obj.rationale.trim() : '',
  };
}

export class TaskAssistant {
  constructor(private readonly provider: AiProvider) {}

  get providerName() {
    return this.provider.name;
  }

  get model() {
    return this.provider.model;
  }

  async chat(message: string, history: ChatMessage[], tasks: TaskSnapshot[]): Promise<string> {
    const context: TaskSnapshot[] = tasks.map((t) => ({
      id: t.id,
      title: t.title,
      description: t.description,
      status: t.status,
      category: t.category,
      assignedTo: t.assignedTo,
      dueDate: t.dueDate,
    }));
    const messages: ChatMessage[] = [
      { role: 'system', content: `${CHAT_SYSTEM_PROMPT}\nTASKS_JSON: ${JSON.stringify(context)}` },
      ...history,
      { role: 'user', content: message },
    ];
    const reply = await this.provider.complete(messages, { temperature: 0.2 });
    return reply.trim();
  }

  async triage(task: TriageTaskInput): Promise<TriageResult> {
    const messages: ChatMessage[] = [
      { role: 'system', content: `${TRIAGE_SYSTEM_PROMPT}\nTASK_JSON: ${JSON.stringify(task)}` },
      {
        role: 'user',
        content: `Triage this task:\nTitle: ${task.title}\nDescription: ${task.description ?? ''}\nDue: ${task.dueDate ?? 'n/a'}\nCategory: ${
          task.category ?? 'n/a'
        }`,
      },
    ];
    const raw = await this.provider.complete(messages, { json: true, temperature: 0 });
    return normalizeTriage(extractJson(raw));
  }
}
