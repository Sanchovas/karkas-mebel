import { createApp } from './app.js';
import { readConfig } from './config.js';
import { openDatabase } from './db/database.js';

const { host, port, databasePath, uploadDirectory, cookieSecure, appOrigin } = readConfig();
const db = openDatabase(databasePath);
const app = createApp(db, {
  ...(process.argv.includes('--api-only') ? { frontend: null } : {}),
  auth: { cookieSecure, appOrigin },
  uploadDirectory,
});
const server = app.listen(port, host, () => {
  console.log(`KARKAS listening at http://${host}:${port}`);
});

server.on('error', (error) => {
  console.error(error);
  db.close();
  process.exitCode = 1;
});

function shutdown() {
  server.close(() => db.close());
}

process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
