import { Sequelize } from 'sequelize';

/**
 * Database connection.
 *
 * - When DATABASE_URL is set (e.g. mysql://user:password@host:3306/dbname) the API
 *   connects to that MySQL database.
 * - Otherwise it falls back to a local SQLite database so the API and tests run
 *   without any external database or credentials.
 *
 * Credentials are never hard-coded; configure them through environment variables.
 */
const databaseUrl = process.env.DATABASE_URL?.trim();

export const sequelize = databaseUrl
  ? new Sequelize(databaseUrl, {
      dialect: 'mysql',
      dialectOptions: {
        multipleStatements: true,
      },
      logging: false,
    })
  : new Sequelize({
      dialect: 'sqlite',
      storage: process.env.SQLITE_STORAGE?.trim() || ':memory:',
      logging: false,
    });

export async function connectDatabase(): Promise<void> {
  try {
    await sequelize.authenticate();
    console.log('Connection to the database has been established successfully.');
  } catch (error) {
    console.error('Unable to connect to the database:', error);
  }
}
