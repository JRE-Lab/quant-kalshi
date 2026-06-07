// ecosystem.config.js: pm2 process definitions for 24/7 operation.
module.exports = {
  apps: [
    { name: "quant-kalshi", script: "src/server/index.js", env: { NODE_ENV: "production" } },
    { name: "quant-agents", script: "agents/runner.js" }
  ]
};
