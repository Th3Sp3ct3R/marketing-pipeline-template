// ecosystem.config.js
// PM2 process configuration for the marketing pipeline engine.
// CommonJS format required — PM2 does not support ESM config files.
//
// Start:   pm2 start ecosystem.config.js
// Stop:    pm2 stop marketing-engine
// Logs:    pm2 logs marketing-engine
// Status:  pm2 status

module.exports = {
  apps: [
    {
      // ── Process identity ──────────────────────────────────────────
      name: 'marketing-engine',
      script: 'pipeline/content-engine.js',
      cwd: '/Users/growthgod/marketing-squad',

      // ── Node.js flags ─────────────────────────────────────────────
      // --experimental-modules is not required on Node 24+ but is safe
      // to include for backward compatibility with older Node versions.
      node_args: '--experimental-modules',

      // ── Cron restart ──────────────────────────────────────────────
      // PM2 will restart the process at 10 AM daily.
      // The process itself also has an internal cron scheduler as a
      // fallback, but PM2's cron_restart is the primary trigger.
      cron_restart: '0 10 * * *',

      // ── Environment ───────────────────────────────────────────────
      // Load .env variables via dotenv inside the script itself.
      // PM2 env section sets baseline variables.
      env: {
        NODE_ENV: 'production',
        DOTENV_CONFIG_PATH: '/Users/growthgod/marketing-squad/.env',
      },

      // ── Logging ───────────────────────────────────────────────────
      out_file: 'logs/pipeline.log',
      error_file: 'logs/pipeline-error.log',
      log_date_format: 'YYYY-MM-DD HH:mm:ss',

      // Merge stdout and stderr into out_file as well (easier tailing)
      merge_logs: true,

      // ── Restart policy ────────────────────────────────────────────
      // autorestart: false — the pipeline is cron-managed, not a
      // long-running server. We do NOT want crash-loop restarts.
      autorestart: false,
      max_restarts: 3,
      restart_delay: 60000, // 1 minute between restart attempts

      // ── Watching ──────────────────────────────────────────────────
      // No file watching — changes are deployed manually or via CI.
      watch: false,

      // ── Misc ──────────────────────────────────────────────────────
      // Kill the process if it exceeds 512 MB (safety net)
      max_memory_restart: '512M',
    },
  ],
};
