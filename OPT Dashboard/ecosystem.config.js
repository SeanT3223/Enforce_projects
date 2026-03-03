module.exports = {
  apps: [{
    name: "optimization-dashboard",
    script: "./server/server.js",
    env: {
      PORT: 5001,
      NODE_ENV: "production"
    }
  }]
};