module.exports = {
  apps: [{
    name: 'opportunity-matrix-app',
    script: 'server.js',
    cwd: 'C:\\Users\\YOUR_USERNAME\\Desktop\\Opportunity_Matrix_App',
    instances: 1,
    autorestart: true,
    watch: false,
    max_memory_restart: '500M',
    env: {
      NODE_ENV: 'production',
      PORT: 5009
    },
    error_file: './logs/err.log',
    out_file: './logs/out.log',
    log_file: './logs/combined.log',
    time: true
  }]
};
