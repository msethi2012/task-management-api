import express, { Application, Request, Response, NextFunction } from 'express';
import { json } from 'body-parser';
import router from './routes/taskRoutes';
import aiRouter from './ai/aiRoutes';
import { sequelize } from './models/sequelize';
import { requestLogger } from './middleware/requestLogger';

const app: Application = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(requestLogger);
app.use(json());

// Liveness/readiness probe: reports whether the database answers
app.get('/health', async (_req, res) => {
  try {
    await sequelize.authenticate();
    res.status(200).json({ status: 'ok', database: 'up', uptimeSeconds: Math.round(process.uptime()) });
  } catch (error) {
    res.status(503).json({ status: 'degraded', database: 'down' });
  }
});

// Routes
app.use('/api', router);

// AI Task Assistant & Smart Triage routes
app.use('/api/ai', aiRouter);

// Malformed JSON bodies -> structured 400 instead of a generic 500
app.use((err: any, req: Request, res: Response, next: NextFunction) => {
  if (err && (err.type === 'entity.parse.failed' || err instanceof SyntaxError)) {
    res.status(400).json({ error: { code: 'INVALID_JSON', message: 'Request body is not valid JSON' } });
    return;
  }
  next(err);
});

// Error handling middleware
app.use((err: any, req: Request, res: Response, next: NextFunction) => {
  console.error(err.stack);
  res.status(500).send('Something broke!');
});

// Start the server only when executed directly (tests import the app without listening)
if (require.main === module) {
  app.listen(PORT, async () => {
    console.log(`Server is running on port ${PORT}`);
    try {
      await sequelize.sync({ force: false });
      console.log('Database synced successfully');
    } catch (error) {
      console.error('Error syncing database:', error);
    }
  });
}
export default app;
