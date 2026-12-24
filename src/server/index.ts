import { createApp } from './app';
import { EventLog } from './event-log';
import { loadConfig } from './livekit-token';

function main(): void {
  const config = loadConfig(process.env);
  const events = new EventLog(config.eventLogPath);
  const app = createApp({ config, events });

  const server = app.listen(config.port, config.host, () => {
    // Never print key material or tokens here.
    console.log(`[looma] listening on http://${config.host}:${config.port}`);
    console.log(`[looma] LiveKit url: ${config.livekitUrl}`);
    console.log(`[looma] signaling log: ${events.path}`);
  });

  server.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code === 'EADDRINUSE') {
      console.error(`[looma] port ${config.port} is already in use on ${config.host}.`);
    } else {
      console.error(`[looma] server error: ${error.message}`);
    }
    process.exit(1);
  });

  let closing = false;
  const shutdown = (signal: string) => {
    if (closing) return;
    closing = true;
    console.log(`[looma] ${signal} received, shutting down.`);
    server.close(() => process.exit(0));
    // Do not hang forever on keep-alive sockets.
    setTimeout(() => process.exit(0), 1500).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main();
