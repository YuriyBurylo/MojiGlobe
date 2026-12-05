import { fileURLToPath } from 'node:url';

const port = Number(process.env.PREVIEW_PORT || 3160);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('PREVIEW_PORT must be between 1024 and 65535');

for (const key of [
  'DATABASE_URL', 'PUBLIC_BASE_URL', 'OPENAI_API_KEY', 'CLOUDFLARE_ACCOUNT_ID',
  'CLOUDFLARE_API_TOKEN', 'SMTP_URL', 'BACKUP_DIR',
  'TELEGRAM_BOT_TOKEN', 'WHATSAPP_ACCESS_TOKEN', 'DISCORD_BOT_TOKEN'
]) delete process.env[key];

Object.assign(process.env, {
  HOST: '127.0.0.1',
  PORT: String(port),
  DATA_DIR: fileURLToPath(new URL('../data-local-preview/', import.meta.url)),
  DEMO_MODE: '1',
  PAYMENT_MODE: 'demo',
  SECURE_COOKIE: '0',
  REQUIRE_VERIFIED_EMAIL: '0',
  REQUIRE_ADMIN_MFA: '0',
  SEO_INDEXING: '0'
});

await import('../server.mjs');
