import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import routes from './routes/index.js';
import { connectToMongoDB, closeMongoDB } from './config/db.js';
import { createIndexes } from './config/indexes.js';
import { env, checkEnv } from './config/env.js';
import { warnIfNotTestMode } from './config/stripe.js';
import { notFoundHandler, errorHandler } from './middleware/errorHandler.js';

const app = express();

app.use(helmet());

// Only the configured frontend origin(s) may call this API.
// Requests without an Origin header (curl, Postman, server-to-server) are allowed.
app.use(
  cors({
    origin(origin, callback) {
      if (!origin || env.allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      // Disallowed: respond without CORS headers so the browser blocks it,
      // rather than raising a server error.
      return callback(null, false);
    },
    credentials: true,
  }),
);

app.use(express.json({ limit: '1mb' }));

const port = env.port;

app.get('/', (req, res) => {
  res.json({ success: true, message: 'Bechedaw API is running' });
});

app.get('/health', (req, res) => {
  res.json({ success: true, status: 'ok', uptime: process.uptime() });
});

app.use('/api', routes);

// Must stay last: unmatched routes, then the central error handler.
app.use(notFoundHandler);
app.use(errorHandler);

checkEnv();
warnIfNotTestMode();
await connectToMongoDB();
await createIndexes();

const server = app.listen(port, () => {
  console.log(`Bechedaw API listening on port ${port}`);
});

// Close the database connection cleanly when the process is asked to stop.
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    console.log(`\n${signal} received, shutting down.`);
    server.close(async () => {
      await closeMongoDB();
      process.exit(0);
    });
  });
}

export default app;
