import request from 'supertest';
import app from '../app';
import { sequelize } from '../models/sequelize';
import { parsePagination, parseTaskId, validateTaskPayload } from '../validation/taskInput';

beforeAll(async () => {
  await sequelize.sync({ force: true });
});

afterAll(async () => {
  await sequelize.close();
});

describe('task payload validation helpers', () => {
  it('requires a title when creating', () => {
    const result = validateTaskPayload({ description: 'no title' }, false);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors).toContain('title is required');
  });

  it('drops unknown fields such as id and creationDate', () => {
    const result = validateTaskPayload({ title: '  Ship it  ', id: 99, creationDate: '2000-01-01' }, false);
    expect(result).toEqual({ ok: true, value: { title: 'Ship it' } });
  });

  it('rejects an update with no editable fields', () => {
    const result = validateTaskPayload({ id: 1 }, true);
    expect(result.ok).toBe(false);
  });

  it('rejects an invalid status and due date', () => {
    const result = validateTaskPayload({ status: 'Done', dueDate: 'not-a-date' }, true);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors).toHaveLength(2);
  });

  it('parses ids and pagination bounds', () => {
    expect(parseTaskId('12')).toBe(12);
    expect(parseTaskId('abc')).toBeNull();
    expect(parseTaskId('0')).toBeNull();
    expect(parsePagination({})).toEqual({ ok: true, page: 1, limit: 10 });
    expect(parsePagination({ page: '2', limit: '25' })).toEqual({ ok: true, page: 2, limit: 25 });
    expect(parsePagination({ limit: '500' }).ok).toBe(false);
    expect(parsePagination({ page: '-1' }).ok).toBe(false);
  });
});

describe('task routes reject bad input with 400', () => {
  it('rejects create without a title', async () => {
    const res = await request(app).post('/api/task').send({ description: 'missing title' });
    expect(res.status).toBe(400);
    expect(res.body.errors).toContain('title is required');
  });

  it('rejects a non-numeric task id', async () => {
    const res = await request(app).get('/api/task/abc');
    expect(res.status).toBe(400);
  });

  it('rejects an invalid status on update', async () => {
    const created = await request(app).post('/api/task').send({ title: 'Validate me' });
    expect(created.status).toBe(201);
    const res = await request(app).put('/api/task/' + created.body.id).send({ status: 'Done' });
    expect(res.status).toBe(400);
  });

  it('rejects a limit above 100', async () => {
    const res = await request(app).get('/api/tasks?limit=500');
    expect(res.status).toBe(400);
  });
});

describe('health and request id', () => {
  it('reports database health', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.database).toBe('up');
  });

  it('echoes a valid incoming request id', async () => {
    const res = await request(app).get('/health').set('x-request-id', 'trace-123');
    expect(res.headers['x-request-id']).toBe('trace-123');
  });

  it('replaces a malformed request id', async () => {
    const res = await request(app).get('/health').set('x-request-id', 'bad id with spaces');
    expect(res.headers['x-request-id']).toBeDefined();
    expect(res.headers['x-request-id']).not.toBe('bad id with spaces');
  });
});
