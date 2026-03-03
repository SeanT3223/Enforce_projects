module.exports = {
  apps: [{
    name: 'early-warning-system',
    script: 'server.js',
    cwd: '.',
    
    // Instance management
    instances: 1,
    exec_mode: 'fork',
    
    // Environment variables
    env: {
      NODE_ENV: 'development',
      PORT: 5003,
      DB_HOST: 'YOUR_DB_HOST',
      DB_USER: 'YOUR_DB_USER',
      DB_PASSWORD: 'YOUR_DB_PASSWORD',
      DB_NAME: 'Enforce_Analytics',
      DB_PORT: 3306
    },
    env_production: {
      NODE_ENV: 'production',
      PORT: 5003,
      DB_HOST: 'YOUR_DB_HOST',
      DB_USER: 'YOUR_DB_USER',
      DB_PASSWORD: 'YOUR_DB_PASSWORD',
      DB_NAME: 'Enforce_Analytics',
      DB_PORT: 3306
    },
    
    // Auto-restart configuration
    autorestart: true,
    watch: false, // Set to true if you want auto-reload on file changes
    max_memory_restart: '1G',
    
    // Logging
    log_file: './logs/combined.log',
    out_file: './logs/out.log',
    error_file: './logs/error.log',
    log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
    
    // Advanced settings
    min_uptime: '10s',
    max_restarts: 10,
    restart_delay: 4000,
    
    // Monitoring
    monitoring: false,
    
    // Merge logs from all instances (useful when using clusters)
    merge_logs: true,
    
    // Time to wait before sending SIGKILL signal
    kill_timeout: 1600,
    
    // Time to wait before sending SIGINT signal  
    listen_timeout: 3000,
    
    // Graceful shutdown
    shutdown_with_message: true
  }]
};