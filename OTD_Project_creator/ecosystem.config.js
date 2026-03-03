module.exports = {
  apps: [{
    name: 'OTD_Project_creator',
    script: 'server.js',
    instances: 1,
    autorestart: true,
    watch: false,
    max_memory_restart: '1G',
    env: {
      NODE_ENV: 'production',
      PORT: 5010
    }
  }]
};
