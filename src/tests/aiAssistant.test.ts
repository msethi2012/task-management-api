import request from 'supertest';
import app from '../app';
import Task from '../models/taskModel';
import { sequelize } from '../models/sequelize';
import { setAssistant } from '../ai/aiRoutes';
import { MockAiProvider, mockTriage } from '../ai/mockProvider';
import { FetchLike, HttpChatProvider, createProvider, resolveProviderConfig } from '../ai/provider';
import { TaskAssistant, normalizeTriage } from '../ai/taskAssistant';
import { AiProvider, ChatMessage, CompletionOptions } from '../ai/types';

const NOW = new Date('2026-12-28T12:00:00.000Z');

beforeAll(async () => {
  await sequelize.sync({ force: true });
});

afterAll(async () => {
  await sequelize.close();
});

beforeEach(() => {
  setAssistant(new TaskAssistant(new MockAiProvider(() => NOW)));
});

afterEach(() => {
  setAssistant(undefined);
});

function fakeFetch(status: number, payload: unknown) {
  const calls: Array<{ url: string; init: Parameters<FetchLike>[1] }> = [];
  const fn: FetchLike = async (url, init) => {
    calls.push({ url, init });
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => payload,
      text: async () => JSON.stringify(payload),
    };
  };
  return { fn, calls };
}

describe('provider selection', () => {
  it('uses the offline mock when no keys are configured', () => {
    expect(resolveProviderConfig({}).name).toBe('mock');
    expect(createProvider({}).name).toBe('mock');
  });

  it('uses OpenAI when OPENAI_API_KEY is set', () => {
    const cfg = resolveProviderConfig({ OPENAI_API_KEY: 'test-key', OPENAI_MODEL: 'gpt-test' });
    expect(cfg).toMatchObject({ name: 'openai', model: 'gpt-test' });
  });

  it('prefers Azure OpenAI when endpoint, key and deployment are all set', () => {
    const cfg = resolveProviderConfig({
      OPENAI_API_KEY: 'test-key',
      AZURE_OPENAI_ENDPOINT: 'https://example-resource.openai.azure.com/',
      AZURE_OPENAI_API_KEY: 'azure-test-key',
      AZURE_OPENAI_DEPLOYMENT: 'gpt-4o-mini',
    });
    expect(cfg.name).toBe('azure-openai');
    expect(cfg.endpoint).toBe('https://example-resource.openai.azure.com');
  });

  it('falls back to mock when Azure configuration is incomplete', () => {
    expect(resolveProviderConfig({ AZURE_OPENAI_ENDPOINT: 'https://example.openai.azure.com' }).name).toBe('mock');
  });
});

describe('live provider request shape', () => {
  const messages: ChatMessage[] = [{ role: 'user', content: 'hello' }];

  it('builds an OpenAI chat completions request', async () => {
    const { fn, calls } = fakeFetch(200, { choices: [{ message: { content: 'hi there' } }] });
    const provider = new HttpChatProvider(resolveProviderConfig({ OPENAI_API_KEY: 'test-key' }), fn);
    await expect(provider.complete(messages)).resolves.toBe('hi there');

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://api.openai.com/v1/chat/completions');
    expect(calls[0].init.method).toBe('POST');
    expect(calls[0].init.headers.Authorization).toBe('Bearer test-key');
    const body = JSON.parse(calls[0].init.body);
    expect(body.model).toBe('gpt-4o-mini');
    expect(body.messages).toEqual(messages);
  });

  it('builds an Azure OpenAI deployment request with api-key header and JSON mode', async () => {
    const { fn, calls } = fakeFetch(200, { choices: [{ message: { content: '{}' } }] });
    const provider = new HttpChatProvider(
      resolveProviderConfig({
        AZURE_OPENAI_ENDPOINT: 'https://example-resource.openai.azure.com',
        AZURE_OPENAI_API_KEY: 'azure-test-key',
        AZURE_OPENAI_DEPLOYMENT: 'my-deployment',
        AZURE_OPENAI_API_VERSION: '2024-10-21',
      }),
      fn,
    );
    await provider.complete(messages, { json: true });

    expect(calls[0].url).toBe(
      'https://example-resource.openai.azure.com/openai/deployments/my-deployment/chat/completions?api-version=2024-10-21',
    );
    expect(calls[0].init.headers['api-key']).toBe('azure-test-key');
    expect(calls[0].init.headers.Authorization).toBeUndefined();
    const body = JSON.parse(calls[0].init.body);
    expect(body.response_format).toEqual({ type: 'json_object' });
    expect(body.model).toBeUndefined();
  });

  it('raises AiProviderError on upstream HTTP errors without leaking bodies', async () => {
    const { fn } = fakeFetch(401, { error: { message: 'secret upstream detail' } });
    const provider = new HttpChatProvider(resolveProviderConfig({ OPENAI_API_KEY: 'bad' }), fn);
    await expect(provider.complete(messages)).rejects.toMatchObject({ name: 'AiProviderError', status: 401 });
    await expect(provider.complete(messages)).rejects.not.toThrow(/secret upstream detail/);
  });

  it('raises AiProviderError on empty completions and network failures', async () => {
    const empty = fakeFetch(200, { choices: [] });
    await expect(new HttpChatProvider(resolveProviderConfig({ OPENAI_API_KEY: 'k' }), empty.fn).complete(messages)).rejects.toThrow(
      /empty completion/,
    );
    const failing: FetchLike = async () => {
      throw new Error('ECONNRESET');
    };
    await expect(new HttpChatProvider(resolveProviderConfig({ OPENAI_API_KEY: 'k' }), failing).complete(messages)).rejects.toThrow(
      /request failed/,
    );
  });
});

describe('offline mock provider', () => {
  it('is deterministic for triage', () => {
    const task = { title: 'Fix login bug', description: 'Users cannot sign in', dueDate: '2026-12-29' };
    expect(mockTriage(task, NOW)).toEqual(mockTriage(task, NOW));
    expect(mockTriage(task, NOW).priority).toBe('high');
    expect(mockTriage(task, NOW).tags).toContain('bug');
  });

  it('detects critical and low priorities', () => {
    expect(mockTriage({ title: 'Production down outage' }, NOW).priority).toBe('critical');
    expect(mockTriage({ title: 'Nice to have: tidy docs someday' }, NOW).priority).toBe('low');
    expect(mockTriage({ title: 'Refactor helper' }, NOW).priority).toBe('medium');
  });
});

describe('triage normalisation', () => {
  it('rejects responses without a valid priority', () => {
    expect(() => normalizeTriage({ tags: [] })).toThrow(/priority/);
    expect(() => normalizeTriage('nope')).toThrow();
  });

  it('normalises tags, effort and subtasks', () => {
    expect(normalizeTriage({ priority: 'HIGH', tags: ['Bug', 3], subtasks: ['a'], estimatedEffort: 'huge' })).toEqual({
      priority: 'high',
      tags: ['bug'],
      subtasks: ['a'],
      estimatedEffort: 'medium',
      rationale: '',
    });
  });
});

describe('GET /api/ai/status', () => {
  it('reports the active provider without secrets', async () => {
    const res = await request(app).get('/api/ai/status');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ provider: 'mock', model: 'offline-deterministic-mock', mode: 'offline-mock' });
  });
});

describe('POST /api/ai/chat', () => {
  beforeAll(async () => {
    await Task.bulkCreate([
      { title: 'Write API docs', status: 'Pending', assignedTo: 'Asha', dueDate: new Date('2026-12-20') },
      { title: 'Ship release', status: 'Pending', assignedTo: 'Ravi', dueDate: new Date('2026-12-30') },
      { title: 'Setup CI', status: 'Completed', assignedTo: 'Asha', dueDate: new Date('2026-12-01') },
    ] as any);
  });

  it('answers questions using stored tasks', async () => {
    const res = await request(app).post('/api/ai/chat').send({ message: 'Which tasks are overdue?' });
    expect(res.status).toBe(200);
    expect(res.body.provider).toBe('mock');
    expect(res.body.mode).toBe('offline-mock');
    expect(res.body.context).toEqual({ taskCount: 3, source: 'database' });
    expect(res.body.reply).toContain('overdue');
    expect(res.body.reply).toContain('Write API docs');
  });

  it('uses tasks supplied in the request and conversation history', async () => {
    const res = await request(app)
      .post('/api/ai/chat')
      .send({
        message: 'How many are pending?',
        history: [{ role: 'user', content: 'Hi' }, { role: 'assistant', content: 'Hello' }],
        tasks: [{ title: 'A', status: 'Pending' }, { title: 'B', status: 'Completed' }],
      });
    expect(res.status).toBe(200);
    expect(res.body.context).toEqual({ taskCount: 2, source: 'request' });
    expect(res.body.reply).toContain('1 task(s) are still pending');
  });

  it('returns 400 for missing or invalid message', async () => {
    const missing = await request(app).post('/api/ai/chat').send({});
    expect(missing.status).toBe(400);
    expect(missing.body.error.code).toBe('VALIDATION_ERROR');

    const badHistory = await request(app)
      .post('/api/ai/chat')
      .send({ message: 'hi', history: [{ role: 'system', content: 'x' }] });
    expect(badHistory.status).toBe(400);
  });

  it('returns 400 for malformed JSON', async () => {
    const res = await request(app).post('/api/ai/chat').set('Content-Type', 'application/json').send('{"message": ');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_JSON');
  });

  it('returns 502 when the provider fails', async () => {
    const failing: AiProvider = {
      name: 'openai',
      model: 'gpt-test',
      complete: async (_m: ChatMessage[], _o?: CompletionOptions) => {
        const err: any = new Error('openai returned HTTP 500');
        err.name = 'AiProviderError';
        throw Object.assign(err, {});
      },
    };
    const { AiProviderError } = await import('../ai/errors');
    failing.complete = async () => {
      throw new AiProviderError('openai returned HTTP 500', 500);
    };
    setAssistant(new TaskAssistant(failing));
    const res = await request(app).post('/api/ai/chat').send({ message: 'hello' });
    expect(res.status).toBe(502);
    expect(res.body.error).toEqual({ code: 'AI_PROVIDER_ERROR', message: 'openai returned HTTP 500' });
  });
});

describe('POST /api/ai/triage', () => {
  it('recommends priority, tags and subtasks for an inline task', async () => {
    const res = await request(app)
      .post('/api/ai/triage')
      .send({ title: 'URGENT: fix crash in checkout API', description: 'Production users see an error', dueDate: '2026-12-29' });
    expect(res.status).toBe(200);
    expect(res.body.priority).toBe('high');
    expect(res.body.tags).toEqual(expect.arrayContaining(['bug', 'api']));
    expect(res.body.subtasks.length).toBeGreaterThanOrEqual(3);
    expect(['small', 'medium', 'large']).toContain(res.body.estimatedEffort);
    expect(res.body.provider).toBe('mock');
  });

  it('triages a stored task by taskId', async () => {
    const task = await Task.create({ title: 'Production down outage', description: 'All requests fail' } as any);
    const res = await request(app).post('/api/ai/triage').send({ taskId: task.id });
    expect(res.status).toBe(200);
    expect(res.body.taskId).toBe(task.id);
    expect(res.body.priority).toBe('critical');
  });

  it('returns 404 for an unknown taskId', async () => {
    const res = await request(app).post('/api/ai/triage').send({ taskId: 999999 });
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('TASK_NOT_FOUND');
  });

  it('validates input', async () => {
    expect((await request(app).post('/api/ai/triage').send({})).status).toBe(400);
    expect((await request(app).post('/api/ai/triage').send({ title: 'x', dueDate: 'not-a-date' })).status).toBe(400);
    expect((await request(app).post('/api/ai/triage').send({ taskId: -1 })).status).toBe(400);
    expect((await request(app).post('/api/ai/triage').send([])).status).toBe(400);
  });

  it('parses fenced JSON from a live-style model and returns 502 on invalid model output', async () => {
    const live: AiProvider = {
      name: 'azure-openai',
      model: 'my-deployment',
      complete: async () =>
        '```json\n{"priority":"medium","tags":["Docs"],"subtasks":["Draft","Review"],"estimatedEffort":"small","rationale":"Routine."}\n```',
    };
    setAssistant(new TaskAssistant(live));
    const ok = await request(app).post('/api/ai/triage').send({ title: 'Write docs' });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ priority: 'medium', tags: ['docs'], mode: 'live', provider: 'azure-openai' });

    setAssistant(new TaskAssistant({ name: 'openai', model: 'gpt-test', complete: async () => 'I cannot help with that' }));
    const bad = await request(app).post('/api/ai/triage').send({ title: 'Write docs' });
    expect(bad.status).toBe(502);
    expect(bad.body.error.code).toBe('AI_RESPONSE_INVALID');
  });
});
