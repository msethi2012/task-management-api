export type ChatRole = 'system' | 'user' | 'assistant';

export interface ChatMessage {
  role: ChatRole;
  content: string;
}

export type ProviderName = 'openai' | 'azure-openai' | 'mock';

export interface CompletionOptions {
  /** Ask the provider for a JSON object response (used by smart triage). */
  json?: boolean;
  temperature?: number;
  maxTokens?: number;
}

export interface AiProvider {
  readonly name: ProviderName;
  readonly model: string;
  complete(messages: ChatMessage[], options?: CompletionOptions): Promise<string>;
}

export type Priority = 'low' | 'medium' | 'high' | 'critical';

export interface TriageTaskInput {
  title: string;
  description?: string;
  dueDate?: string;
  category?: string;
  status?: string;
  assignedTo?: string;
}

export interface TriageResult {
  priority: Priority;
  tags: string[];
  subtasks: string[];
  estimatedEffort: 'small' | 'medium' | 'large';
  rationale: string;
}

export interface TaskSnapshot {
  id?: number | string;
  title: string;
  description?: string;
  status?: string;
  category?: string;
  assignedTo?: string;
  dueDate?: string;
}
