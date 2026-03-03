module.exports = {
  apps: [{
    name: 'capacity-plan-dashboard',
    script: 'server.js',
    cwd: 'C:\\Users\\YOUR_USERNAME\\Desktop\\Capacity_plan',
    instances: 1,
    autorestart: true,
    watch: false,
    max_memory_restart: '1G',
    env: {
      NODE_ENV: 'production',
      PORT: 5008
    },
    error_file: './logs/err.log',
    out_file: './logs/out.log',
    log_file: './logs/combined.log',
    time: true
  }]
};