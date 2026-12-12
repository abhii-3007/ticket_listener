module.exports = {
  apps: [{
    name: 'doomsday-tracker',
    script: 'src/index.js',
    instances: 1,
    exec_mode: 'fork',
    env: {
      NODE_ENV: 'production',
      FETCH_MODE: 'http',
      // Add other env vars here or use Bot-Hosting.net's environment variable UI
    },
    // Anti-crash & Keep-alive PM2 features
    max_memory_restart: '256M', // Restart if memory leaks exceed 256MB
    restart_delay: 4000,        // Wait 4 seconds before restarting after a crash
    min_uptime: '10s',          // Consider it a "stable" start if it runs for 10s
    max_restarts: 10,           // Prevent infinite crash loops
    error_file: './logs/error.log',
    out_file: './logs/out.log',
    log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
    merge_logs: true
  }]
};