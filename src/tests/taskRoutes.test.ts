import request from 'supertest';
import app from '../app';
import Task from '../models/taskModel';
import { sequelize } from '../models/sequelize';

beforeAll(async () => {
  await sequelize.sync({ force: true });
});

afterAll(async () => {
  await sequelize.close();
});

describe('POST /api/task', () => {
  it('should create a new task', async () => {
    const response = await request(app)
        .post('/api/task')
        .send({
          title: 'Test Task',
          description: 'Test description',
          assignedTo: 'John Doe',
          category: 'Test',
          status: 'Pending'
        });
    expect(response.status).toBe(201);
    expect(response.body.title).toBe('Test Task');
  });
});


describe('GET /api/task/:id', () => {

  it('should get a task by ID', async () => {
    const task = await Task.create({
                id:'2' ,
                title: 'Test Task',
                description: 'Test description',
                assignedTo: 'John Doe',
                category: 'Test',
                status: 'Pending',
                creationDate: new Date(),
                dueDate: new Date()
    });
    const response = await request(app).get(`/api/task/${task.id}`);
    expect(response.status).toBe(200);
    expect(response.body.title).toBe('Test Task');
  });
});

describe('existing task routes stay intact', () => {
  it('lists tasks with pagination', async () => {
    const response = await request(app).get('/api/tasks?page=1&limit=10');
    expect(response.status).toBe(200);
    expect(response.body.totalTasks).toBeGreaterThanOrEqual(2);
    expect(Array.isArray(response.body.tasks)).toBe(true);
  });

  it('filters tasks by assignee and category', async () => {
    const byAssignee = await request(app).get('/api/tasks/assignedTo?assignedTo=John Doe');
    expect(byAssignee.status).toBe(200);
    expect(byAssignee.body.length).toBeGreaterThanOrEqual(2);

    const missing = await request(app).get('/api/tasks/category');
    expect(missing.status).toBe(400);
  });

  it('rejects blank or repeated filter params', async () => {
    const blank = await request(app).get('/api/tasks/category?category=%20%20');
    expect(blank.status).toBe(400);

    const repeated = await request(app).get('/api/tasks/assignedTo?assignedTo=a&assignedTo=b');
    expect(repeated.status).toBe(400);

    const padded = await request(app).get('/api/tasks/assignedTo?assignedTo=%20John%20Doe%20');
    expect(padded.status).toBe(200);
    expect(padded.body.length).toBeGreaterThanOrEqual(2);
  });

  it('updates and deletes a task', async () => {
    const updated = await request(app).put('/api/task/2').send({ status: 'Completed' });
    expect(updated.status).toBe(200);

    const deleted = await request(app).delete('/api/task/2');
    expect(deleted.status).toBe(204);

    const gone = await request(app).get('/api/task/2');
    expect(gone.status).toBe(404);
  });
});
