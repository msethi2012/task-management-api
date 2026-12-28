import { AiProviderError } from './errors';
import { MockAiProvider } from './mockProvider';
import { AiProvider, ChatMessage, CompletionOptions, ProviderName } from './types';

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
  text(): Promise<string>;
}>;

export interface ProviderConfig {
  name: ProviderName;
  apiKey?: string;
  endpoint?: string;
  deployment?: string;
  model: string;
  apiVersion?: string;
  timeoutMs: number;
}

export const DEFAULT_AZURE_API_VERSION = '2024-10-21';
export const DEFAULT_OPENAI_MODEL = 'gpt-4o-mini';

/**
 * Provider selection order:
 *  1. Azure OpenAI when AZURE_OPENAI_ENDPOINT, AZURE_OPENAI_API_KEY and AZURE_OPENAI_DEPLOYMENT are all set
 *  2. OpenAI when OPENAI_API_KEY is set
 *  3. Deterministic offline mock otherwise
 */
export function resolveProviderConfig(env: NodeJS.ProcessEnv = process.env): ProviderConfig {
  const timeoutMs = Number(env.AI_TIMEOUT_MS) > 0 ? Number(env.AI_TIMEOUT_MS) : 30_000;
  const azureEndpoint = env.AZURE_OPENAI_ENDPOINT?.trim();
  const azureKey = env.AZURE_OPENAI_API_KEY?.trim();
  const azureDeployment = env.AZURE_OPENAI_DEPLOYMENT?.trim();

  if (azureEndpoint && azureKey && azureDeployment) {
    return {
      name: 'azure-openai',
      endpoint: azureEndpoint.replace(/\/+$/, ''),
      apiKey: azureKey,
      deployment: azureDeployment,
      model: azureDeployment,
      apiVersion: env.AZURE_OPENAI_API_VERSION?.trim() || DEFAULT_AZURE_API_VERSION,
      timeoutMs,
    };
  }

  const openAiKey = env.OPENAI_API_KEY?.trim();
  if (openAiKey) {
    return {
      name: 'openai',
      apiKey: openAiKey,
      endpoint: (env.OPENAI_BASE_URL?.trim() || 'https://api.openai.com/v1').replace(/\/+$/, ''),
      model: env.OPENAI_MODEL?.trim() || DEFAULT_OPENAI_MODEL,
      timeoutMs,
    };
  }

  return { name: 'mock', model: 'offline-deterministic-mock', timeoutMs };
}

interface ChatCompletionResponse {
  choices?: Array<{ message?: { content?: string | null } }>;
}

/** Calls the OpenAI or Azure OpenAI chat completions REST API. */
export class HttpChatProvider implements AiProvider {
  readonly name: ProviderName;
  readonly model: string;

  constructor(
    private readonly config: ProviderConfig,
    private readonly fetchFn: FetchLike = globalThis.fetch as unknown as FetchLike,
  ) {
    if (config.name === 'mock') throw new Error('HttpChatProvider requires a live provider configuration');
    this.name = config.name;
    this.model = config.model;
  }

  buildRequest(messages: ChatMessage[], options: CompletionOptions = {}): { url: string; headers: Record<string, string>; body: Record<string, unknown> } {
    const body: Record<string, unknown> = {
      messages,
      temperature: options.temperature ?? 0.2,
      max_tokens: options.maxTokens ?? 800,
    };
    if (options.json) body.response_format = { type: 'json_object' };

    if (this.config.name === 'azure-openai') {
      return {
        url: `${this.config.endpoint}/openai/deployments/${encodeURIComponent(this.config.deployment ?? '')}/chat/completions?api-version=${encodeURIComponent(
          this.config.apiVersion ?? DEFAULT_AZURE_API_VERSION,
        )}`,
        headers: { 'Content-Type': 'application/json', 'api-key': this.config.apiKey ?? '' },
        body,
      };
    }

    body.model = this.config.model;
    return {
      url: `${this.config.endpoint}/chat/completions`,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.config.apiKey ?? ''}` },
      body,
    };
  }

  async complete(messages: ChatMessage[], options: CompletionOptions = {}): Promise<string> {
    const req = this.buildRequest(messages, options);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.config.timeoutMs);
    let response;
    try {
      response = await this.fetchFn(req.url, {
        method: 'POST',
        headers: req.headers,
        body: JSON.stringify(req.body),
        signal: controller.signal,
      });
    } catch (error) {
      const aborted = error instanceof Error && error.name === 'AbortError';
      throw new AiProviderError(aborted ? `${this.name} request timed out` : `${this.name} request failed`);
    } finally {
      clearTimeout(timer);
    }

    if (!response.ok) {
      // Never echo upstream bodies: they can contain request details.
      throw new AiProviderError(`${this.name} returned HTTP ${response.status}`, response.status);
    }

    let data: ChatCompletionResponse;
    try {
      data = (await response.json()) as ChatCompletionResponse;
    } catch {
      throw new AiProviderError(`${this.name} returned a non-JSON response`);
    }
    const content = data.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || content.trim() === '') {
      throw new AiProviderError(`${this.name} returned an empty completion`);
    }
    return content;
  }
}

export function createProvider(env: NodeJS.ProcessEnv = process.env, fetchFn?: FetchLike): AiProvider {
  const config = resolveProviderConfig(env);
  if (config.name === 'mock') return new MockAiProvider();
  return new HttpChatProvider(config, fetchFn);
}
