import { Request, Response } from 'express';
import Task from '../models/taskModel';
import { parseFilterValue, parsePagination, parseTaskId, sendValidationError, validateTaskPayload } from '../validation/taskInput';

export async function createTask(req: Request, res: Response): Promise<void> {
  const checked = validateTaskPayload(req.body, false);
  if (!checked.ok) {
    sendValidationError(res, checked.errors);
    return;
  }
  try {
    const task = await Task.create(checked.value as any);
    res.status(201).json(task);
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Internal server error' });
  }
}

export async function getTaskById(req: Request, res: Response): Promise<void> {
  const id = parseTaskId(req.params.id);
  if (id === null) {
    sendValidationError(res, ['id must be a positive integer']);
    return;
  }
  try {
    const task = await Task.findByPk(id);
    if (task) {
      res.status(200).json(task);
    } else {
      res.status(404).json({ message: 'Task not found' });
    }
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Internal server error' });
  }
}

export async function updateTask(req: Request, res: Response): Promise<void> {
  const id = parseTaskId(req.params.id);
  if (id === null) {
    sendValidationError(res, ['id must be a positive integer']);
    return;
  }
  const checked = validateTaskPayload(req.body, true);
  if (!checked.ok) {
    sendValidationError(res, checked.errors);
    return;
  }
  try {
    const existing = await Task.findByPk(id);
    if (!existing) {
      res.status(404).json({ message: 'Task not found' });
      return;
    }
    await Task.update(checked.value as any, {
      where: { id },
    });
    res.status(200).json({ message: 'Task updated successfully' });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Internal server error' });
  }
}

export async function deleteTask(req: Request, res: Response): Promise<void> {
  const id = parseTaskId(req.params.id);
  if (id === null) {
    sendValidationError(res, ['id must be a positive integer']);
    return;
  }
  try {
    const deleted = await Task.destroy({
      where: { id },
    });
    if (deleted) {
      res.status(204).send();
    } else {
      res.status(404).json({ message: 'Task not found' });
    }
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Internal server error' });
  }
}

/*export async function getAllTasks(req: Request, res: Response): Promise<void> {
  try {
    const tasks = await Task.findAll();
    res.status(200).json(tasks);
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Internal server error' });
  }
}*/

export async function getAllTasks(req: Request, res: Response): Promise<void> {
  const paging = parsePagination(req.query);
  if (!paging.ok) {
    sendValidationError(res, paging.errors);
    return;
  }
  const { page, limit } = paging;
  try {
    const offset = (page - 1) * limit;

    const tasks = await Task.findAndCountAll({
      offset,
      limit,
    });

    const totalPages = Math.ceil(tasks.count / limit);

    res.status(200).json({
      totalTasks: tasks.count,
      totalPages,
      currentPage: page,
      tasks: tasks.rows,
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Internal server error' });
  }
}


export async function getTasksByAssignedTo(req: Request, res: Response): Promise<void> {
  try {
    const assignedTo = parseFilterValue(req.query.assignedTo);
    if (assignedTo === null) {
      res.status(400).json({ message: 'Username parameter is required' });
      return;
    }
    const tasks = await Task.findAll({ where: { assignedTo } });
    res.status(200).json(tasks);
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Internal server error' });
  }
}

export async function getTasksByCategory(req: Request, res: Response): Promise<void> {
  try {
    const category = parseFilterValue(req.query.category);
    if (category === null) {
      res.status(400).json({ message: 'Category parameter is required' });
      return;
    }
    const tasks = await Task.findAll({ where: { category } });
    res.status(200).json(tasks);
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Internal server error' });
  }
}
