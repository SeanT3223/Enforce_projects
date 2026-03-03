module.exports = {
    apps: [{
      name: "client-hours-dashboard",
      script: "./server/server.js",
      instances: 2,
      autorestart: true,
      watch: false,
      max_memory_restart: "1G",
      error_file: "./logs/error.log",
      out_file: "./logs/out.log",
      log_file: "./logs/combined.log",
      time: true,
      max_restarts: 50,
      min_uptime: "10s",
      restart_delay: 2000,
      env: {
        NODE_ENV: "production",
        PORT: 80
        // Environment variables will be loaded from .env file
      }
    }]
  };