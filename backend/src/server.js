import { createApp } from './app.js';
import { config } from './config/env.js';

const app = createApp({ config });

const server = app.listen(config.port, () => {
  console.log(`[echoes] 后端已启动：http://localhost:${config.port}`);
  console.log(`[echoes] 健康检查：http://localhost:${config.port}/api/health`);
  if (!config.apiKey) {
    console.warn(
      '[echoes] 尚未配置 API_KEY：请复制 backend/.env.example 为 backend/.env 并填写模型配置后重启。',
    );
  } else {
    console.log(`[echoes] 模型：${config.modelName}（${config.apiBaseUrl}）`);
  }
});

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(`[echoes] 端口 ${config.port} 已被占用，请修改 backend/.env 中的 PORT。`);
  } else {
    console.error('[echoes] 服务启动失败：', error.code || error.name);
  }
  process.exit(1);
});

function shutdown(signal) {
  console.log(`[echoes] 收到 ${signal}，正在关闭服务…`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 5000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
