/**
 * How the desktop app starts Kent's server.
 *
 * If the app is force-quit or crashes it never gets to stop its child, and an
 * orphaned server would keep port 4317 - so the next launch found "another
 * program" on it and refused to start. The app holds this process's stdin open
 * for as long as it lives; the OS closes it however the app dies, and then the
 * server goes too. The server itself stays exactly what `npm start` runs.
 */
process.stdin.on('end', () => process.exit(0));
process.stdin.resume();

await import('./kent/server/index.js');
