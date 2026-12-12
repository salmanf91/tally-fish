const app = require('./app');
const config = require('./config');
const db = require('./db');
const { initNotificationListeners } = require('./notifications');

const PORT = config.port || 3000;

async function startServer() {
  try {
    // Register background event listeners (Web Push, etc.)
    initNotificationListeners();

    // Test PostgreSQL database connectivity on boot
    const dbTest = await db.query('SELECT NOW() as current_time, current_database() as db_name');
    console.log(
      `[Database] Connected successfully to PostgreSQL "${dbTest.rows[0].db_name}" at ${dbTest.rows[0].current_time}`
    );

    // Auto-heal backward-compatible schema columns & constraints independently
    const { autoHealSchema } = require('./db/schemaPatch');
    await autoHealSchema();

    // Auto-initialize Hybrid RBAC system roles and permission policies
    const { initRbac } = require('./db/initRbac');
    await initRbac();

    app.listen(PORT, () => {
      console.log(`[Server] Tally Fish Backend API running on port ${PORT} (${config.nodeEnv})`);
      console.log(`[Server] Health check available at http://localhost:${PORT}/api/health`);
    });
  } catch (err) {
    console.error('[Startup Error] Failed to connect to database or start server:', err.message);
    process.exit(1);
  }
}

startServer();

