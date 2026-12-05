import { createHash } from 'node:crypto';
import { convertSticker, exportError } from './messenger.mjs';

async function providerRequest(request, url, options, failure) {
  try {
    const response = await request(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(20000) });
    const data = await response.json();
    if (response.ok) return data;
  } catch {
    // Provider errors can include credentials or recipient information.
  }
  throw exportError(failure, 502);
}

const webpFile = bytes => new Blob([bytes], { type: 'image/webp' });

export function messengerIntegrations(env, request = fetch) {
  const botToken = env.TELEGRAM_BOT_TOKEN?.trim();
  const owner = env.TELEGRAM_STICKER_OWNER_ID?.trim();
  const token = env.WHATSAPP_ACCESS_TOKEN?.trim();
  const phoneId = env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  const graphVersion = env.WHATSAPP_GRAPH_API_VERSION?.trim();
  const discordToken = env.DISCORD_BOT_TOKEN?.trim();
  const guild = env.DISCORD_GUILD_ID?.trim();
  const botConfigured = /^\d+:[\w-]+$/.test(botToken ?? '');
  const status = {
    telegram: botConfigured && /^[1-9]\d{0,15}$/.test(owner ?? '') && Number.isSafeInteger(Number(owner)),
    whatsapp: !!token && /^\d{5,30}$/.test(phoneId ?? '') && /^v\d+\.\d+$/.test(graphVersion ?? ''),
    discord: !!discordToken && /^\d{16,21}$/.test(guild ?? '')
  };

  const callTelegram = async (method, options, failure) => {
    const result = await providerRequest(request, `https://api.telegram.org/bot${botToken}/${method}`, options, failure);
    if (result?.ok !== true) throw exportError(failure, 502);
    return result.result;
  };

  async function publishTelegram(items, { title, emoji, format }, userOwner = owner) {
    if (!botConfigured || !/^[1-9]\d{0,15}$/.test(userOwner ?? '')) throw exportError('Telegram publishing is not configured', 503);
    title = typeof title === 'string' ? title.trim() : '';
    emoji = typeof emoji === 'string' ? emoji.trim() : '';
    if (!title || [...title].length > 64 || /\p{Cc}/u.test(title)) throw exportError('Enter a pack title of 1–64 characters', 400);
    if (emoji.length > 32 || !/[\p{Extended_Pictographic}\p{Regional_Indicator}\u20e3]/u.test(emoji) || /[\p{L}\p{Cc}\s]/u.test(emoji) ||
        [...new Intl.Segmenter().segment(emoji)].length !== 1) throw exportError('Enter one emoji for the pack', 400);
    if (!['telegram', 'telegram-emoji'].includes(format)) throw exportError('Choose a Telegram pack type', 400);
    const bot = await callTelegram('getMe', {}, 'Telegram could not identify the configured bot');
    if (!/^[a-zA-Z][a-zA-Z0-9_]{2,31}$/.test(bot?.username ?? '') || bot.username.includes('__')) {
      throw exportError('The configured Telegram bot needs a valid sticker pack username', 502);
    }

    const files = new FormData();
    const stickers = [];
    const fingerprint = createHash('sha256').update(JSON.stringify([userOwner, title, emoji, format]));
    for (const [n, item] of items.entries()) {
      const [{ bytes }] = await convertSticker(item.bytes, format);
      const field = `sticker${n}`;
      files.set(field, webpFile(bytes), `${field}.webp`);
      stickers.push({ sticker: `attach://${field}`, format: 'static', emoji_list: [emoji] });
      fingerprint.update(createHash('sha256').update(bytes).digest());
    }
    const name = `moji${fingerprint.digest('hex').slice(0, 20)}_by_${bot.username.toLowerCase()}`;
    const stickerType = format === 'telegram-emoji' ? 'custom_emoji' : 'regular';
    files.set('user_id', userOwner);
    files.set('title', title);
    files.set('name', name);
    files.set('stickers', JSON.stringify(stickers));
    files.set('sticker_type', stickerType);
    const installUrl = `https://t.me/${stickerType === 'regular' ? 'addstickers' : 'addemoji'}/${name}`;
    const failure = 'Telegram could not publish the pack. Check that the configured owner has started the bot.';
    try {
      const created = await callTelegram('createNewStickerSet', { method: 'POST', body: files }, failure);
      if (created !== true) throw exportError(failure, 502);
    } catch (err) {
      // A repeated submission or a timeout after creation can leave the same pack installed on Telegram.
      const existing = await callTelegram(`getStickerSet?name=${name}`, {}, failure);
      if (existing?.name !== name || existing.title !== title || existing.sticker_type !== stickerType || existing.stickers?.length !== items.length) throw err;
    }
    return { name, installUrl, count: items.length };
  }

  async function sendWhatsApp(item, recipient) {
    if (!status.whatsapp) throw exportError('WhatsApp Business sending is not configured', 503);
    const to = typeof recipient === 'string' ? recipient.trim().replace(/^\+/, '') : '';
    if (!/^[1-9]\d{6,14}$/.test(to)) throw exportError('Enter a WhatsApp number including its country code', 400);
    const [{ bytes }] = await convertSticker(item.bytes, 'whatsapp');
    const base = `https://graph.facebook.com/${graphVersion}/${phoneId}`;
    const headers = { Authorization: `Bearer ${token}` };
    const form = new FormData();
    form.set('messaging_product', 'whatsapp');
    form.set('type', 'image/webp');
    form.set('file', webpFile(bytes), 'sticker.webp');
    const media = await providerRequest(request, `${base}/media`, { method: 'POST', headers, body: form }, 'WhatsApp could not upload the sticker');
    if (typeof media?.id !== 'string' || !media.id) throw exportError('WhatsApp could not upload the sticker', 502);

    const failure = 'WhatsApp did not confirm the send. Check the conversation and the messaging window before retrying.';
    const response = await providerRequest(request, `${base}/messages`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'sticker', sticker: { id: media.id } })
    }, failure);
    const id = response?.messages?.[0]?.id;
    if (typeof id !== 'string' || !id) throw exportError(failure, 502);
    return { messageId: id };
  }

  async function publishDiscord(item, name) {
    if (!status.discord) throw exportError('Discord publishing is not configured',503);
    if (typeof name!=='string'||!/^[A-Za-z0-9_]{2,32}$/.test(name)) {
      throw exportError('Use 2–32 letters, digits or underscores for the Discord emoji name',400);
    }
    const [{bytes}] = await convertSticker(item.bytes,'discord');
    const failure = 'Discord could not publish the emoji. Check the guild permissions and emoji limit.';
    const result = await providerRequest(request,`https://discord.com/api/v10/guilds/${guild}/emojis`,{
      method:'POST',headers:{Authorization:`Bot ${discordToken}`,'Content-Type':'application/json','X-Audit-Log-Reason':'MojiGlobe catalog publish'},
      body:JSON.stringify({name,image:'data:image/png;base64,'+bytes.toString('base64')})
    },failure);
    if (!/^\d{16,21}$/.test(result?.id ?? '')||result.name!==name) throw exportError(failure,502);
    return {id:result.id,name};
  }

  const sendTelegramCode = (id, code) => callTelegram('sendMessage', { method:'POST', headers:{'Content-Type':'application/json'},
    body:JSON.stringify({chat_id:id,text:'MojiGlobe confirmation code: '+code}) }, 'Telegram could not deliver the confirmation code');
  return { status, botConfigured, publishTelegram, sendWhatsApp, sendTelegramCode, publishDiscord };
}
