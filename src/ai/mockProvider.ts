import { AiProvider, ChatMessage, CompletionOptions, Priority } from './types';

/**
 * Deterministic offline provider. Used when neither OpenAI nor Azure OpenAI is
 * configured, so the API, demos and tests work without keys or network access.
 * The same input always produces the same output.
 */

const KEYWORDS: Array<{ tag: string; words: string[] }> = [
  { tag: 'bug', words: ['bug', 'error', 'fix', 'crash', 'broken', 'defect', 'fail'] },
  { tag: 'security', words: ['security', 'vulnerability', 'auth', 'oauth', 'token', 'cve', 'breach'] },
  { tag: 'database', words: ['database', 'migration', 'sql', 'schema', 'mysql', 'postgres'] },
  { tag: 'api', words: ['api', 'endpoint', 'graphql', 'rest', 'integration'] },
  { tag: 'frontend', words: ['ui', 'frontend', 'react', 'angular', 'css', 'page', 'screen'] },
  { tag: 'devops', words: ['deploy', 'release', 'pipeline', 'ci', 'docker', 'kubernetes', 'infra'] },
  { tag: 'documentation', words: ['doc', 'docs', 'document', 'readme', 'guide', 'write'] },
  { tag: 'testing', words: ['test', 'tests', 'qa', 'coverage'] },
  { tag: 'ai', words: ['ai', 'llm', 'openai', 'azure openai', 'chatbot', 'rag', 'model'] },
];

const CRITICAL = ['outage', 'production down', 'sev1', 'sev-1', 'data loss', 'breach', 'critical'];
const HIGH = ['urgent', 'asap', 'immediately', 'blocker', 'blocked', 'today', 'hotfix', 'deadline'];
const LOW = ['someday', 'nice to have', 'nice-to-have', 'optional', 'later', 'low priority', 'backlog', 'whenever'];

function words(text: string): string[] {
  return text.toLowerCase().split(/[^a-z0-9+#-]+/).filter(Boolean);
}

function containsAny(text: string, phrases: string[]): boolean {
  const lower = text.toLowerCase();
  return phrases.some((p) => (p.includes(' ') || p.includes('-') ? lower.includes(p) : words(lower).includes(p)));
}

export function detectTags(text: string): string[] {
  const tokens = new Set(words(text));
  const tags = KEYWORDS.filter((k) => k.words.some((w) => (w.includes(' ') ? text.toLowerCase().includes(w) : tokens.has(w)))).map(
    (k) => k.tag,
  );
  return tags.length ? tags.slice(0, 4) : ['general'];
}

function daysUntil(dueDate: string | undefined, now: Date): number | undefined {
  if (!dueDate) return undefined;
  const due = new Date(dueDate);
  if (Number.isNaN(due.getTime())) return undefined;
  return Math.ceil((due.getTime() - now.getTime()) / 86_400_000);
}

export function mockTriage(task: Record<string, unknown>, now: Date = new Date()) {
  const title = String(task.title ?? '');
  const description = String(task.description ?? '');
  const category = task.category ? String(task.category) : '';
  const text = `${title} ${description} ${category}`;
  const due = daysUntil(task.dueDate ? String(task.dueDate) : undefined, now);

  let priority: Priority = 'medium';
  const reasons: string[] = [];
  if (containsAny(text, CRITICAL)) {
    priority = 'critical';
    reasons.push('mentions a critical or production-impacting issue');
  } else if (containsAny(text, HIGH) || (due !== undefined && due <= 2)) {
    priority = 'high';
    reasons.push(containsAny(text, HIGH) ? 'contains urgency signals' : 'is due within two days');
  } else if (containsAny(text, LOW) && (due === undefined || due > 7)) {
    priority = 'low';
    reasons.push('is described as non-urgent');
  } else if (due !== undefined && due <= 7) {
    priority = 'high';
    reasons.push('is due within a week');
  } else {
    reasons.push('has no urgency signals');
  }

  const tags = detectTags(text);
  if (category && !tags.includes(category.toLowerCase())) tags.push(category.toLowerCase());

  const shortTitle = title.trim() || 'the task';
  const subtasks = [
    `Clarify scope and acceptance criteria for "${shortTitle}"`,
    `Break "${shortTitle}" into implementation steps`,
    tags.includes('bug') ? 'Reproduce the issue and add a regression test' : 'Implement the change',
    'Review, test and document the outcome',
  ];
  if (priority === 'critical') subtasks.unshift('Notify stakeholders and start incident mitigation');

  const length = text.length;
  const estimatedEffort = length > 400 || subtasks.length > 4 ? 'large' : length > 120 ? 'medium' : 'small';

  return {
    priority,
    tags: tags.slice(0, 5),
    subtasks,
    estimatedEffort,
    rationale: `Offline mock triage: the task ${reasons.join(' and ')}. Tags inferred from keywords: ${tags.join(', ')}.`,
  };
}

interface Snapshot {
  title?: string;
  status?: string;
  dueDate?: string;
  assignedTo?: string;
  category?: string;
}

export function mockChat(question: string, tasks: Snapshot[], now: Date = new Date()): string {
  const q = question.toLowerCase();
  const total = tasks.length;
  const pending = tasks.filter((t) => (t.status ?? 'Pending').toLowerCase() !== 'completed');
  const completed = total - pending.length;
  const overdue = pending.filter((t) => {
    const d = daysUntil(t.dueDate, now);
    return d !== undefined && d < 0;
  });

  if (total === 0) {
    return `Offline mock assistant: there are no tasks in context yet. You asked: "${question.trim()}". Create tasks through POST /api/task, or pass a "tasks" array, and I can summarise workload, pending items and due dates.`;
  }

  const list = (items: Snapshot[]) => items.slice(0, 5).map((t) => `"${t.title ?? 'Untitled'}"`).join(', ');

  if (q.includes('overdue') || q.includes('late')) {
    return overdue.length
      ? `Offline mock assistant: ${overdue.length} pending task(s) are overdue: ${list(overdue)}.`
      : 'Offline mock assistant: no pending tasks are overdue.';
  }
  if (q.includes('complete') || q.includes('done') || q.includes('finished')) {
    return `Offline mock assistant: ${completed} of ${total} task(s) are completed.`;
  }
  if (q.includes('pending') || q.includes('open') || q.includes('left') || q.includes('remaining')) {
    return `Offline mock assistant: ${pending.length} task(s) are still pending${pending.length ? `: ${list(pending)}` : ''}.`;
  }
  if (q.includes('next') || q.includes('priorit') || q.includes('first') || q.includes('focus')) {
    const ranked = [...pending].sort((a, b) => {
      const da = daysUntil(a.dueDate, now) ?? Number.MAX_SAFE_INTEGER;
      const db = daysUntil(b.dueDate, now) ?? Number.MAX_SAFE_INTEGER;
      return da - db;
    });
    return ranked.length
      ? `Offline mock assistant: focus next on ${list(ranked.slice(0, 3))} (ordered by earliest due date).`
      : 'Offline mock assistant: all tasks are completed, nothing is pending.';
  }
  const assignee = tasks.find((t) => t.assignedTo && q.includes(t.assignedTo.toLowerCase()));
  if (assignee) {
    const mine = tasks.filter((t) => t.assignedTo === assignee.assignedTo);
    return `Offline mock assistant: ${assignee.assignedTo} has ${mine.length} task(s): ${list(mine)}.`;
  }
  return `Offline mock assistant: ${total} task(s) in context, ${pending.length} pending, ${completed} completed, ${overdue.length} overdue. You asked: "${question.trim()}".`;
}

function extractJsonBlock(content: string, label: string): unknown {
  const idx = content.indexOf(label);
  if (idx === -1) return undefined;
  const start = content.indexOf(label === 'TASK_JSON:' ? '{' : '[', idx);
  if (start === -1) return undefined;
  // Find the matching bracket by scanning.
  const open = content[start];
  const close = open === '{' ? '}' : ']';
  let depth = 0;
  let inString = false;
  for (let i = start; i < content.length; i++) {
    const ch = content[i];
    if (ch === '"' && content[i - 1] !== '\\') inString = !inString;
    if (inString) continue;
    if (ch === open) depth++;
    if (ch === close) depth--;
    if (depth === 0) {
      try {
        return JSON.parse(content.slice(start, i + 1));
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

export class MockAiProvider implements AiProvider {
  readonly name = 'mock' as const;
  readonly model = 'offline-deterministic-mock';

  constructor(private readonly clock: () => Date = () => new Date()) {}

  async complete(messages: ChatMessage[], options: CompletionOptions = {}): Promise<string> {
    const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n');
    const lastUser = [...messages].reverse().find((m) => m.role === 'user')?.content ?? '';

    if (options.json || system.includes('TASK_JSON:')) {
      const task = (extractJsonBlock(system, 'TASK_JSON:') as Record<string, unknown>) ?? { title: lastUser };
      return JSON.stringify(mockTriage(task, this.clock()));
    }

    const tasks = (extractJsonBlock(system, 'TASKS_JSON:') as Snapshot[]) ?? [];
    return mockChat(lastUser, Array.isArray(tasks) ? tasks : [], this.clock());
  }
}
