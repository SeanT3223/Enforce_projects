module.exports = {
  apps: [
    {
      name: 'enforce-hub',
      script: 'server.js',
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: '1G',
      max_restarts: 50,
      min_uptime: '10s',
      restart_delay: 2000,
      error_file: './logs/error.log',
      out_file: './logs/out.log',
      log_file: './logs/combined.log',
      time: true,
      env: {
        NODE_ENV: 'production',
        PORT: 5007
      }
    }
  ]
};