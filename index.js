Юconst { Telegraf, Markup } = require('telegraf');
const http = require('http');
const { Pool } = require('pg');

// ==========================================
// НАСТРОЙКИ БОТА
// ==========================================
const BOT_TOKEN = process.env.BOT_TOKEN;
const MY_ID = Number(process.env.ADMIN_ID || 7083450123);
const BANNER_URL = process.env.BANNER_URL || 'https://i.imgur.com/S45aJeu.jpeg';

// НАСТРОЙКИ РЕКЛАМЫ ADSGRAM
const ADSGRAM_TOKEN = process.env.ADSGRAM_TOKEN || '';
const ADSGRAM_BLOCK_ID = process.env.ADSGRAM_BLOCK_ID || '65122';

// ССЫЛКИ
const LINK_CHANNEL = 'https://t.me/pi_argold';
const LINK_CHAT = 'https://t.me/piarion';
const LINK_SUPPORT = 'https://t.me/prgoldsup';

if (!BOT_TOKEN) {
  console.error('❌ ОШИБКА: Переменная BOT_TOKEN не найдена!');
  process.exit(1);
}

const MIN_PRICES = { sub: 350, views: 50, reactions: 100, bot: 350 };
const TASK_BUTTON_LABELS = {
  sub: 'Подписаться',
  views: 'Открыть пост',
  reactions: 'Поставить реакцию',
  bot: 'Запустить бота'
};
const MENU_BUTTONS = [
  '💰 Заработать',
  '📢 Рекламировать',
  '🎬 Смотреть рекламу',
  '🛒 Магазин',
  '👤 Мой кабинет',
  '📊 Статистика',
  '🔍 ОП (Проверка подписки)',
  '👥 Рефералы',
  '🔗 Ссылки',
  'ℹ️ Инструкция'
];
const STAR_PACKAGES = {
  '180k': { points: 180000, stars: 100 },
  '450k': { points: 450000, stars: 250 },
  '1.35m': { points: 1350000, stars: 750 },
  '2.7m': { points: 2700000, stars: 1499 },
  '4.5m': { points: 4500000, stars: 2499 }
};

// БОНУСЫ
const WELCOME_BONUS_LIMIT = 500;
const WELCOME_BONUS_AMOUNT = 15000;
const DAILY_BONUS_AMOUNT = 500;
const CREATE_BONUS_AMOUNT = 1000;
const AD_REWARD = 2000;

const bot = new Telegraf(BOT_TOKEN);
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL && process.env.DATABASE_URL.includes('localhost')
    ? false
    : { rejectUnauthorized: false }
});

// ==========================================
// КЛАВИАТУРЫ
// ==========================================
const userMenu = Markup.keyboard([
  ['💰 Заработать', '📢 Рекламировать'],
  ['🎬 Смотреть рекламу', '🛒 Магазин'],
  ['👤 Мой кабинет'],
  ['👥 Рефералы', '🔗 Ссылки'],
  ['ℹ️ Инструкция']
]).resize();

const adminMenu = Markup.keyboard([
  ['💰 Заработать', '📢 Рекламировать'],
  ['🎬 Смотреть рекламу', '🛒 Магазин'],
  ['👤 Мой кабинет', '📊 Статистика'],
  ['🔍 ОП (Проверка подписки)', '👥 Рефералы'],
  ['🔗 Ссылки', 'ℹ️ Инструкция']
]).resize();

const userStates = {};

// ==========================================
// ВСПОМОГАТЕЛЬНЫЕ ФУНКЦИИ
// ==========================================
function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function getMenu(userId) {
  return Number(userId) === MY_ID ? adminMenu : userMenu;
}

function normalizeLink(raw) {
  const value = String(raw || '').trim();
  if (!value) return '';
  if (value.startsWith('@')) return `https://t.me/${value.slice(1)}`;
  if (value.startsWith('http://') || value.startsWith('https://')) return value;
  if (value.startsWith('t.me/')) return `https://${value}`;
  return value;
}

function extractChatUsername(link) {
  const raw = String(link || '').trim();
  if (!raw) return null;
  if (raw.startsWith('@')) {
    const clean = raw.slice(1).split(/[/?#]/)[0].trim();
    return /^[A-Za-z0-9_]{4,}$/.test(clean) ? `@${clean}` : null;
  }
  let path = '';
  try {
    const url = new URL(raw.startsWith('http') ? raw : `https://${raw}`);
    if (!['t.me', 'telegram.me', 'www.t.me'].includes(url.hostname.toLowerCase())) {
      return null;
    }
    path = url.pathname.replace(/^\/+/, '');
  } catch (e) {
    return null;
  }
  const firstSegment = path.split('/')[0].trim();
  if (!firstSegment || firstSegment.startsWith('+') || firstSegment === 'joinchat' || firstSegment === 'c') {
    return null;
  }
  return /^[A-Za-z0-9_]{4,}$/.test(firstSegment) ? `@${firstSegment}` : null;
}

async function ensureUser(userId, referrerId = null, client = pool) {
  await client.query(
    `INSERT INTO users (id, points, referrer_id)
     VALUES ($1, 0, $2)
     ON CONFLICT (id) DO NOTHING`,
    [userId, referrerId]
  );
}

async function getBalance(userId, client = pool) {
  const res = await client.query('SELECT points FROM users WHERE id = $1', [userId]);
  return res.rows.length ? Number(res.rows[0].points) : 0;
}

async function updatePoints(userId, amount, client = pool) {
  await client.query(
    `INSERT INTO users (id, points) VALUES ($1, $2)
     ON CONFLICT (id) DO UPDATE SET points = users.points + $2`,
    [userId, amount]
  );
}

async function upsertToolChannel(ownerId, chat, fallbackUsername = null) {
  const title = chat.title || fallbackUsername || String(chat.id);
  const username = chat.username ? `@${chat.username}` : fallbackUsername;
  const existing = await pool.query(
    'SELECT id FROM tool_channels WHERE owner_id = $1 AND chat_id = $2',
    [ownerId, chat.id]
  );
  if (existing.rows.length === 0) {
    await pool.query(
      'INSERT INTO tool_channels (owner_id, chat_id, title, username) VALUES ($1, $2, $3, $4)',
      [ownerId, chat.id, title, username]
    );
  } else {
    await pool.query(
      'UPDATE tool_channels SET title = $1, username = COALESCE($2, username) WHERE id = $3',
      [title, username, existing.rows[0].id]
    );
  }
}

// ==========================================
// ИНИЦИАЛИЗАЦИЯ БД
// ==========================================
async function initDB() {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id BIGINT PRIMARY KEY,
        points BIGINT DEFAULT 0,
        referrer_id BIGINT DEFAULT NULL,
        last_action_time BIGINT DEFAULT 0,
        last_ad_time BIGINT DEFAULT 0,
        ad_views_count INT DEFAULT 0,
        welcome_bonus_received BOOLEAN DEFAULT FALSE,
        last_daily_bonus BIGINT DEFAULT 0,
        last_create_bonus BIGINT DEFAULT 0,
        last_notification_sent BIGINT DEFAULT 0
      );
      ALTER TABLE users ADD COLUMN IF NOT EXISTS last_ad_time BIGINT DEFAULT 0;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS welcome_bonus_received BOOLEAN DEFAULT FALSE;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS ad_views_count INT DEFAULT 0;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS last_daily_bonus BIGINT DEFAULT 0;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS last_create_bonus BIGINT DEFAULT 0;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS last_notification_sent BIGINT DEFAULT 0;

      CREATE TABLE IF NOT EXISTS tasks (
        id SERIAL PRIMARY KEY,
        creator_id BIGINT,
        link TEXT,
        price BIGINT,
        status TEXT DEFAULT 'active',
        type TEXT DEFAULT 'sub',
        max_completions BIGINT DEFAULT 10,
        current_completions BIGINT DEFAULT 0
      );
      ALTER TABLE tasks ADD COLUMN IF NOT EXISTS type TEXT DEFAULT 'sub';
      ALTER TABLE tasks ADD COLUMN IF NOT EXISTS max_completions BIGINT DEFAULT 10;
      ALTER TABLE tasks ADD COLUMN IF NOT EXISTS current_completions BIGINT DEFAULT 0;

      CREATE TABLE IF NOT EXISTS user_tasks (
        id SERIAL PRIMARY KEY,
        user_id BIGINT,
        task_id BIGINT,
        completed_at TIMESTAMP DEFAULT NOW(),
        UNIQUE(user_id, task_id)
      );
      ALTER TABLE user_tasks ADD COLUMN IF NOT EXISTS completed_at TIMESTAMP DEFAULT NOW();

      CREATE TABLE IF NOT EXISTS user_history (
        id SERIAL PRIMARY KEY,
        user_id BIGINT,
        action_type TEXT,
        amount BIGINT,
        created_at TIMESTAMP DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS targets (
        id SERIAL PRIMARY KEY,
        owner_id BIGINT,
        link TEXT,
        title TEXT,
        type TEXT DEFAULT 'sub'
      );

      CREATE TABLE IF NOT EXISTS processed_payments (
        charge_id TEXT PRIMARY KEY,
        user_id BIGINT,
        points BIGINT,
        created_at TIMESTAMP DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS tool_channels (
        id SERIAL PRIMARY KEY,
        owner_id BIGINT,
        chat_id BIGINT,
        title TEXT,
        username TEXT
      );

      CREATE TABLE IF NOT EXISTS tool_settings (
        id SERIAL PRIMARY KEY,
        owner_id BIGINT,
        chat_id BIGINT,
        client_link TEXT,
        expires_at BIGINT,
        created_at TIMESTAMP DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS anti_flood (
        chat_id BIGINT PRIMARY KEY,
        owner_id BIGINT,
        interval_seconds BIGINT DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS anti_flood_users (
        chat_id BIGINT,
        user_id BIGINT,
        last_message_at BIGINT DEFAULT 0,
        violations INT DEFAULT 0,
        banned_until BIGINT DEFAULT 0,
        PRIMARY KEY (chat_id, user_id)
      );

      CREATE TABLE IF NOT EXISTS auto_posts (
        id SERIAL PRIMARY KEY,
        owner_id BIGINT,
        chat_id BIGINT,
        text TEXT,
        interval_hours INT,
        last_sent_at BIGINT DEFAULT 0,
        active BOOLEAN DEFAULT TRUE
      );

      CREATE TABLE IF NOT EXISTS screenshot_checks (
        id SERIAL PRIMARY KEY,
        task_id BIGINT,
        user_id BIGINT,
        creator_id BIGINT,
        screenshot_file_id TEXT,
        status TEXT DEFAULT 'pending',
        comment TEXT DEFAULT NULL,
        created_at TIMESTAMP DEFAULT NOW(),
        updated_at TIMESTAMP DEFAULT NOW()
      );
    `);
    console.log('✅ База данных инициализирована!');
    setInterval(checkUnsubscribes, 24 * 60 * 60 * 1000);
    setTimeout(checkUnsubscribes, 10000);
    setInterval(sendReengagementNotifications, 60 * 60 * 1000);
    setTimeout(sendReengagementNotifications, 30000);
    setInterval(processAutoPosts, 60 * 60 * 1000);
    setTimeout(processAutoPosts, 15000);
    setInterval(processScreenshotTimeouts, 60 * 60 * 1000);
    setTimeout(processScreenshotTimeouts, 20000);
  } catch (err) {
    console.error('❌ Ошибка БД:', err);
  }
}

// ==========================================
// АВТОРЕГИСТРАЦИЯ КАНАЛОВ ПО my_chat_member
// ==========================================
bot.on('my_chat_member', async (ctx) => {
  const update = ctx.myChatMember;
  if (!update || !update.chat || !update.from) return;
  if (!['channel', 'supergroup', 'group'].includes(update.chat.type)) return;

  const ownerId = update.from.id;
  const newStatus = update.new_chat_member && update.new_chat_member.status;

  try {
    if (['administrator', 'creator'].includes(newStatus)) {
      await ensureUser(ownerId);
      await upsertToolChannel(ownerId, update.chat);
    } else if (['left', 'kicked', 'member'].includes(newStatus)) {
      await pool.query(
        'DELETE FROM tool_channels WHERE owner_id = $1 AND chat_id = $2',
        [ownerId, update.chat.id]
      );
    }
  } catch (e) {
    console.error('Ошибка обновления tool_channels по my_chat_member:', e.message);
  }
});

// ==========================================
// ПРОВЕРКА ОТПИСОК
// ==========================================
async function checkUnsubscribes() {
  console.log('🔄 Проверка отписок...');
  try {
    const res = await pool.query(`
      SELECT ut.id AS ut_id, ut.user_id, ut.task_id, t.link, t.price
      FROM user_tasks ut
      JOIN tasks t ON ut.task_id = t.id
      WHERE t.type = 'sub'
        AND ut.completed_at > NOW() - INTERVAL '10 days'
    `);

    for (const row of res.rows) {
      const chatUsername = extractChatUsername(row.link);
      if (!chatUsername) continue;
      try {
        const chatMember = await bot.telegram.getChatMember(chatUsername, Number(row.user_id));
        if (['left', 'kicked'].includes(chatMember.status)) {
          const client = await pool.connect();
          try {
            await client.query('BEGIN');
            const deleted = await client.query(
              'DELETE FROM user_tasks WHERE id = $1 RETURNING id',
              [row.ut_id]
            );
            if (deleted.rows.length > 0) {
              const penalty = Number(row.price);
              await updatePoints(row.user_id, -penalty, client);
              await client.query(
                "INSERT INTO user_history (user_id, action_type, amount) VALUES ($1, 'unsubscribe_penalty', $2)",
                [row.user_id, -penalty]
              );
              await client.query('COMMIT');
              await bot.telegram
                .sendMessage(
                  row.user_id,
                  `⚠️ Вы отписались от канала <a href="${escapeHtml(row.link)}">${escapeHtml(row.link)}</a> раньше 10 дней. Списано <b>${penalty.toLocaleString()} GOLD</b>.`,
                  { parse_mode: 'HTML' }
                )
                .catch(() => {});
            } else {
              await client.query('ROLLBACK');
            }
          } catch (txErr) {
            await client.query('ROLLBACK');
            console.error(`Ошибка списания штрафа user=${row.user_id}, task=${row.task_id}:`, txErr.message);
          } finally {
            client.release();
          }
        }
      } catch (e) {
        console.warn(`⚠️ Не удалось проверить подписку user=${row.user_id} в ${chatUsername}: ${e.message}`);
        await bot.telegram
          .sendMessage(MY_ID, `⚠️ Бот потерял админку или не может проверить канал ${escapeHtml(chatUsername)}: ${escapeHtml(e.message)}`)
          .catch(() => {});
      }
    }
  } catch (err) {
    console.error('Ошибка проверки отписок:', err);
  }
}

// ==========================================
// УВЕДОМЛЕНИЯ НЕАКТИВНЫМ
// ==========================================
async function sendReengagementNotifications() {
  console.log('🔔 Рассылка уведомлений неактивным...');
  try {
    const now = Date.now();
    const dayAgo = now - 24 * 60 * 60 * 1000;
    const res = await pool.query(
      `SELECT id, last_action_time, last_notification_sent
       FROM users
       WHERE last_action_time < $1
         AND (last_notification_sent = 0 OR last_notification_sent < $2)
       LIMIT 200`,
      [dayAgo, dayAgo]
    );

    for (const user of res.rows) {
      try {
        await bot.telegram.sendMessage(
          user.id,
          `👋 <b>Ты давно не заходил!</b>\n\n` +
          `🎁 Зайди в бота и получи <b>${DAILY_BONUS_AMOUNT.toLocaleString()} GOLD</b> просто за возвращение.\n` +
          `📢 Или создай задание и получи ещё <b>${CREATE_BONUS_AMOUNT.toLocaleString()} GOLD</b>!`,
          {
            parse_mode: 'HTML',
            ...Markup.inlineKeyboard([
              [Markup.button.callback('🎁 Зайти и получить', 'daily_bonus')],
              [Markup.button.callback('📢 Создать задание', 'create_sub')]
            ])
          }
        );
        await pool.query('UPDATE users SET last_notification_sent = $1 WHERE id = $2', [now, user.id]);
      } catch (e) {}
    }
  } catch (err) {
    console.error('Ошибка рассылки уведомлений:', err);
  }
}

// ==========================================
// АВТОПОСТИНГ
// ==========================================
async function processAutoPosts() {
  console.log('📢 Проверка автопостинга...');
  try {
    const now = Date.now();
    const res = await pool.query(
      `SELECT * FROM auto_posts
       WHERE active = TRUE
         AND (last_sent_at = 0 OR ($1 - last_sent_at) >= interval_hours * 3600000)`,
      [now]
    );

    for (const post of res.rows) {
      try {
        await bot.telegram.sendMessage(post.chat_id, post.text, { parse_mode: 'HTML' });
        await pool.query('UPDATE auto_posts SET last_sent_at = $1 WHERE id = $2', [now, post.id]);
      } catch (e) {
        console.warn(`Не удалось отправить автопост в ${post.chat_id}: ${e.message}`);
      }
    }
  } catch (err) {
    console.error('Ошибка автопостинга:', err);
  }
}

// ==========================================
// СКРИНШОТ-ПРОВЕРКА (ОБЩАЯ ФУНКЦИЯ + ТАЙМАУТ)
// ==========================================
async function approveScreenshotCheck(checkId, statusName = 'approved') {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const checkRes = await client.query(
      'SELECT * FROM screenshot_checks WHERE id = $1 FOR UPDATE',
      [checkId]
    );
    if (checkRes.rows.length === 0 || checkRes.rows[0].status !== 'pending') {
      await client.query('ROLLBACK');
      return { ok: false, reason: 'already_processed' };
    }
    const check = checkRes.rows[0];

    await client.query(
      'UPDATE screenshot_checks SET status = $1, updated_at = NOW() WHERE id = $2',
      [statusName, checkId]
    );

    const taskRes = await client.query(
      'SELECT * FROM tasks WHERE id = $1 FOR UPDATE',
      [check.task_id]
    );
    if (taskRes.rows.length === 0) {
      await client.query('COMMIT');
      return { ok: true, reward: 0, check };
    }

    const task = taskRes.rows[0];
    const ins = await client.query(
      'INSERT INTO user_tasks (user_id, task_id) VALUES ($1, $2) ON CONFLICT (user_id, task_id) DO NOTHING RETURNING id',
      [check.user_id, task.id]
    );
    if (ins.rows.length === 0) {
      await client.query('COMMIT');
      return { ok: false, reason: 'duplicate' };
    }

    const reward = Number(task.price);
    const newCompletions = Number(task.current_completions) + 1;
    const newStatus = newCompletions >= Number(task.max_completions) ? 'done' : 'active';

    await client.query(
      'UPDATE tasks SET current_completions = $1, status = $2 WHERE id = $3',
      [newCompletions, newStatus, task.id]
    );
    await updatePoints(check.user_id, reward, client);
    await client.query(
      "INSERT INTO user_history (user_id, action_type, amount) VALUES ($1, 'task', $2)",
      [check.user_id, reward]
    );

    const userRes = await client.query('SELECT referrer_id FROM users WHERE id = $1', [check.user_id]);
    const referrerId = userRes.rows[0]?.referrer_id || null;
    if (referrerId) {
      const refBonus = Math.floor(reward * 0.1);
      await updatePoints(referrerId, refBonus, client);
      await client.query(
        "INSERT INTO user_history (user_id, action_type, amount) VALUES ($1, 'ref_bonus', $2)",
        [referrerId, refBonus]
      );
    }

    await client.query('COMMIT');
    return { ok: true, reward, check };
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

async function processScreenshotTimeouts() {
  console.log('🕒 Проверка таймаутов скриншотов...');
  try {
    const res = await pool.query(
      `SELECT id FROM screenshot_checks WHERE status = 'pending' AND created_at < NOW() - INTERVAL '24 hours'`
    );

    for (const row of res.rows) {
      try {
        const result = await approveScreenshotCheck(row.id, 'auto_approved');
        if (result.ok && result.reward > 0) {
          await bot.telegram.sendMessage(
            result.check.user_id,
            `✅ Ваше задание #${result.check.task_id} засчитано автоматически (админ не ответил за 24 часа). Начислено <b>${result.reward} GOLD</b>.`,
            { parse_mode: 'HTML' }
          ).catch(() => {});
        }
      } catch (e) {
        console.error('Ошибка автоодобрения скриншота:', e.message);
      }
    }
  } catch (err) {
    console.error('Ошибка таймаутов скриншотов:', err);
  }
}

// ==========================================
// СТАРТ
// ==========================================
bot.start(async (ctx) => {
  const userId = ctx.from.id;
  const payload = String(ctx.startPayload || '').trim();
  const userExists = await pool.query(
    'SELECT id, welcome_bonus_received FROM users WHERE id = $1',
    [userId]
  );
  let bonusText = '';

  if (userExists.rows.length === 0) {
    let referrerId = null;
    if (/^\d+$/.test(payload)) {
      const parsedRef = Number(payload);
      if (Number.isSafeInteger(parsedRef) && parsedRef !== userId) {
        const refExists = await pool.query('SELECT id FROM users WHERE id = $1', [parsedRef]);
        if (refExists.rows.length > 0) referrerId = parsedRef;
      }
    }

    await pool.query(
      'INSERT INTO users (id, points, referrer_id) VALUES ($1, 0, $2) ON CONFLICT (id) DO NOTHING',
      [userId, referrerId]
    );

    const userCount = await pool.query('SELECT COUNT(*) FROM users');
    const totalUsers = Number(userCount.rows[0].count);
    if (totalUsers <= WELCOME_BONUS_LIMIT) {
      await updatePoints(userId, WELCOME_BONUS_AMOUNT);
      await pool.query('UPDATE users SET welcome_bonus_received = TRUE WHERE id = $1', [userId]);
      await pool.query(
        "INSERT INTO user_history (user_id, action_type, amount) VALUES ($1, 'welcome_bonus', $2)",
        [userId, WELCOME_BONUS_AMOUNT]
      );
      bonusText = `\n🎁 <b>Тебе начислен приветственный бонус: ${WELCOME_BONUS_AMOUNT.toLocaleString()} GOLD!</b>\n`;
    }
  } else if (!userExists.rows[0].welcome_bonus_received) {
    const userCount = await pool.query('SELECT COUNT(*) FROM users');
    const totalUsers = Number(userCount.rows[0].count);
    if (totalUsers <= WELCOME_BONUS_LIMIT) {
      await updatePoints(userId, WELCOME_BONUS_AMOUNT);
      await pool.query('UPDATE users SET welcome_bonus_received = TRUE WHERE id = $1', [userId]);
      await pool.query(
        "INSERT INTO user_history (user_id, action_type, amount) VALUES ($1, 'welcome_bonus', $2)",
        [userId, WELCOME_BONUS_AMOUNT]
      );
      bonusText = `\n🎁 <b>Тебе начислен приветственный бонус: ${WELCOME_BONUS_AMOUNT.toLocaleString()} GOLD!</b>\n`;
    }
  }

  await pool.query('UPDATE users SET last_action_time = $1 WHERE id = $2', [Date.now(), userId]);

  const balance = await getBalance(userId);
  const safeName = escapeHtml(ctx.from.first_name);
  const text = `<b>👋 Привет, ${safeName}!</b>\n\n💎 Твой баланс: <code>${balance.toLocaleString()} GOLD</code>\n${bonusText}\nВыбери действие на клавиатуре ниже 👇`;
  const currentMenu = getMenu(userId);

  try {
    if (BANNER_URL) {
      await ctx.replyWithPhoto(BANNER_URL, { caption: text, parse_mode: 'HTML', ...currentMenu });
    } else {
      await ctx.replyWithHTML(text, currentMenu);
    }
  } catch (e) {
    await ctx.replyWithHTML(text, currentMenu);
  }
});

// ==========================================
// БОНУС ЗА ВОЗВРАЩЕНИЕ
// ==========================================
bot.action('daily_bonus', async (ctx) => {
  const userId = ctx.from.id;
  await ensureUser(userId);
  const now = Date.now();
  const dayAgo = now - 24 * 60 * 60 * 1000;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const res = await client.query('SELECT last_daily_bonus FROM users WHERE id = $1 FOR UPDATE', [userId]);
    const last = Number(res.rows[0]?.last_daily_bonus || 0);
    if (last > dayAgo) {
      await client.query('ROLLBACK');
      return ctx.answerCbQuery('⏳ Бонус уже получен. Заходи завтра!', { show_alert: true });
    }
    await updatePoints(userId, DAILY_BONUS_AMOUNT, client);
    await client.query('UPDATE users SET last_daily_bonus = $1, last_action_time = $1 WHERE id = $2', [now, userId]);
    await client.query(
      "INSERT INTO user_history (user_id, action_type, amount) VALUES ($1, 'daily_bonus', $2)",
      [userId, DAILY_BONUS_AMOUNT]
    );
    await client.query('COMMIT');
    await ctx.answerCbQuery(`✅ +${DAILY_BONUS_AMOUNT.toLocaleString()} GOLD начислено!`);
  } catch (e) {
    await client.query('ROLLBACK');
    await ctx.answerCbQuery('⚠️ Ошибка начисления бонуса.');
  } finally {
    client.release();
  }
});

// ==========================================
// РУЧНАЯ ПРОВЕРКА ПОДПИСКИ (АДМИН)
// ==========================================
bot.hears('🔍 ОП (Проверка подписки)', async (ctx) => {
  if (ctx.from.id !== MY_ID) return ctx.reply('Эта функция доступна только администратору.');
  userStates[ctx.from.id] = { action: 'admin_check_sub' };
  return ctx.replyWithHTML(
    `Отправь мне <b>ссылку на канал</b> и <b>ID пользователя</b> через пробел.\n\nПример: <code>https://t.me/my_channel 123456789</code>`
  );
});

// ==========================================
// ССЫЛКИ И ИНСТРУКЦИЯ
// ==========================================
bot.hears('🔗 Ссылки', async (ctx) => {
  return ctx.replyWithHTML(
    `<b>🔗 Полезные ссылки:</b>\n\nВыбери, что тебе нужно:`,
    Markup.inlineKeyboard([
      [Markup.button.url('📢 Наш Канал', LINK_CHANNEL)],
      [Markup.button.url('💬 Наш Чат', LINK_CHAT)],
      [Markup.button.url('🆘 Тех. Поддержка', LINK_SUPPORT)]
    ])
  );
});

bot.hears('ℹ️ Инструкция', async (ctx) => {
  const text =
    `<b>📚 Инструкция по работе с ботом PR GRAM GOLD</b>\n\n` +
    `💎 <b>1. Что такое GOLD?</b>\nGOLD — это внутренняя валюта бота. Она нужна для создания заданий и заработка.\n\n` +
    `💰 <b>2. Как заработать GOLD?</b>\n• Выполняй задания в разделе «Заработать» (для заданий на запуск ботов нужна проверка скриншотом).\n• Смотри рекламу.\n• Приглашай друзей.\n\n` +
    `📢 <b>3. Как создать задание?</b>\nНажми «Рекламировать», выбери тип, отправь ссылку и укажи цену. Для подписок убедись, что бот админ в канале.\n\n` +
    `🛠 <b>4. Инструмент и каналы</b>\nКаналы добавляются в «Инструмент» автоматически, когда ты назначаешь бота админом, либо вручную через «Мой кабинет» → «Добавить канал». В разделе «Автопостинг» можно включать, выключать и удалять посты.\n\n` +
    `🛒 <b>5. Где купить GOLD?</b>\nВ разделе «Магазин» за Telegram Stars.\n\n` +
    `⚠️ <b>Важно (Правило 10 дней):</b>\nВыполняя задание на подписку, вы обязуетесь оставаться подписанным на канал <b>минимум 10 дней</b>.\nЕсли бот обнаружит, что вы отписались раньше срока, с вашего баланса будет списана сумма награды за это задание.`;
  return ctx.replyWithHTML(text);
});

// ==========================================
// СТАТИСТИКА (ТОЛЬКО АДМИН)
// ==========================================
bot.hears('📊 Статистика', async (ctx) => {
  if (ctx.from.id !== MY_ID) return;
  const [users, tasksActive, tasksDone, totalGOLD] = await Promise.all([
    pool.query('SELECT COUNT(*) FROM users'),
    pool.query("SELECT COUNT(*) FROM tasks WHERE status = 'active' AND current_completions < max_completions"),
    pool.query("SELECT COUNT(*) FROM tasks WHERE status = 'done'"),
    pool.query('SELECT SUM(points) FROM users')
  ]);

  const text =
    `<b>📊 Статистика бота:</b>\n\n` +
    `👤 Всего пользователей: <b>${users.rows[0].count}</b>\n` +
    `📋 Активных заданий: <b>${tasksActive.rows[0].count}</b>\n` +
    `✅ Выполнено заданий: <b>${tasksDone.rows[0].count}</b>\n` +
    `💰 Всего GOLD в системе: <b>${Number(totalGOLD.rows[0].sum || 0).toLocaleString()}</b>`;
  return ctx.replyWithHTML(text);
});

// ==========================================
// АДМИН-ПАНЕЛЬ
// ==========================================
bot.command('admin', async (ctx) => {
  if (ctx.from.id !== MY_ID) return ctx.reply('У тебя нет прав.');
  const totalUsers = await pool.query('SELECT COUNT(*) FROM users');
  const adminMenuInline = Markup.inlineKeyboard([
    [Markup.button.callback('🎁 Выдать себе 1 000 000 GOLD', 'admin_give_money')],
    [Markup.button.callback('📋 Все задания', 'admin_all_tasks')],
    [Markup.button.callback('👥 Топ юзеров', 'admin_top_users')],
    [Markup.button.callback('🚫 Проверить отписки', 'admin_check_subs')]
  ]);
  return ctx.replyWithHTML(
    `<b>👑 Админ-панель</b>\n\n👥 Юзеров в базе: <b>${totalUsers.rows[0].count}</b>`,
    adminMenuInline
  );
});

bot.action('admin_give_money', async (ctx) => {
  if (ctx.from.id !== MY_ID) return ctx.answerCbQuery('Нет прав.');
  await updatePoints(MY_ID, 1000000);
  await pool.query(
    "INSERT INTO user_history (user_id, action_type, amount) VALUES ($1, 'admin_grant', $2)",
    [MY_ID, 1000000]
  );
  return ctx.answerCbQuery('✅ Начислено 1 000 000 GOLD');
});

bot.action('admin_check_subs', async (ctx) => {
  if (ctx.from.id !== MY_ID) return ctx.answerCbQuery('Нет прав.');
  await ctx.answerCbQuery('🔄 Проверка запущена...');
  await checkUnsubscribes();
  return ctx.reply('✅ Проверка отписок завершена. Смотрите логи сервера.');
});

bot.action('admin_all_tasks', async (ctx) => {
  if (ctx.from.id !== MY_ID) return ctx.answerCbQuery('Нет прав.');
  const res = await pool.query('SELECT * FROM tasks ORDER BY id DESC LIMIT 10');
  if (res.rows.length === 0) return ctx.reply('Заданий пока нет.');
  let text = '<b>📋 Последние задания:</b>\n\n';
  res.rows.forEach((task) => {
    text += `ID: ${task.id} | Тип: ${escapeHtml(task.type)} | Статус: ${escapeHtml(task.status)} | Цена: ${task.price} | Выполнено: ${task.current_completions}/${task.max_completions}\n`;
  });
  return ctx.replyWithHTML(text);
});

bot.action('admin_top_users', async (ctx) => {
  if (ctx.from.id !== MY_ID) return ctx.answerCbQuery('Нет прав.');
  const res = await pool.query('SELECT id, points FROM users ORDER BY points DESC LIMIT 5');
  let text = '<b>👥 Топ-5 юзеров по балансу:</b>\n\n';
  res.rows.forEach((user, index) => {
    text += `${index + 1}. ID: <code>${user.id}</code> — <b>${Number(user.points).toLocaleString()} GOLD</b>\n`;
  });
  return ctx.replyWithHTML(text);
});

// ==========================================
// РЕФЕРАЛЫ
// ==========================================
bot.hears('👥 Рефералы', async (ctx) => {
  await ensureUser(ctx.from.id);
  const botInfo = await ctx.telegram.getMe();
  const link = `https://t.me/${botInfo.username}?start=${ctx.from.id}`;
  const refCount = await pool.query('SELECT COUNT(*) FROM users WHERE referrer_id = $1', [ctx.from.id]);
  return ctx.replyWithHTML(
    `<b>👥 Твоя реферальная ссылка:</b>\n<code>${escapeHtml(link)}</code>\n\n+10% от заработка приглашённых друзей!\n👤 Приглашено: <b>${refCount.rows[0].count} чел.</b>`
  );
});

// ==========================================
// РЕКЛАМА (ADSGRAM)
// ==========================================
async function handleWatchAd(ctx) {
  const userId = ctx.from.id;
  await ensureUser(userId);

  if (!ADSGRAM_TOKEN) {
    return ctx.reply('⚠️ Реклама AdsGram ещё не настроена (не задан ADSGRAM_TOKEN).');
  }

  const userRes = await pool.query(
    'SELECT last_ad_time, referrer_id FROM users WHERE id = $1',
    [userId]
  );
  const lastAd = Number(userRes.rows[0]?.last_ad_time || 0);
  const referrerId = userRes.rows[0]?.referrer_id || null;
  const now = Date.now();
  const COOLDOWN = 15 * 60 * 1000;

  if (now - lastAd < COOLDOWN) {
    const timeLeft = Math.ceil((COOLDOWN - (now - lastAd)) / 60000);
    return ctx.replyWithHTML(`⏳ <b>Подожди!</b> Следующая реклама будет доступна через <b>${timeLeft} мин.</b>`);
  }

  try {
    const response = await fetch(
      `https://api.adsgram.ai/advbot?tgid=${userId}&blockid=${encodeURIComponent(ADSGRAM_BLOCK_ID)}&language=ru&token=${encodeURIComponent(ADSGRAM_TOKEN)}`
    );
    const data = await response.json();
    if (!data || !data.text_html) {
      return ctx.reply('😔 Сейчас нет доступной рекламы. Попробуй позже!');
    }

    await pool.query('UPDATE users SET last_ad_time = $1, last_action_time = $1 WHERE id = $2', [now, userId]);

    const rows = [];
    if (data.click_url) rows.push([Markup.button.url(data.button_name || 'Перейти', data.click_url)]);
    if (data.reward_url) rows.push([Markup.button.url(data.button_reward_name || 'Получить награду', data.reward_url)]);
    const keyboard = rows.length ? Markup.inlineKeyboard(rows) : undefined;

    if (data.image_url) {
      await ctx.replyWithPhoto(data.image_url, {
        caption: data.text_html,
        parse_mode: 'HTML',
        protect_content: true,
        ...(keyboard || {})
      });
    } else {
      await ctx.replyWithHTML(data.text_html, { protect_content: true, ...(keyboard || {}) });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await updatePoints(userId, AD_REWARD, client);
      await client.query('UPDATE users SET ad_views_count = ad_views_count + 1 WHERE id = $1', [userId]);
      await client.query(
        "INSERT INTO user_history (user_id, action_type, amount) VALUES ($1, 'ad_view', $2)",
        [userId, AD_REWARD]
      );
      if (referrerId) {
        const refBonus = Math.floor(AD_REWARD * 0.1);
        await updatePoints(referrerId, refBonus, client);
        await client.query(
          "INSERT INTO user_history (user_id, action_type, amount) VALUES ($1, 'ref_bonus', $2)",
          [referrerId, refBonus]
        );
      }
      await client.query('COMMIT');
    } catch (txErr) {
      await client.query('ROLLBACK');
      throw txErr;
    } finally {
      client.release();
    }

    return ctx.replyWithHTML(
      `✅ <b>Реклама показана!</b>\nТебе начислено <code>${AD_REWARD} GOLD</code>.\nСледующая через 15 минут.`
    );
  } catch (error) {
    console.error('Ошибка AdsGram:', error.message);
    return ctx.reply('⚠️ Ошибка при загрузке рекламы. Попробуй позже.');
  }
}

bot.hears('🎬 Смотреть рекламу', handleWatchAd);
bot.action('watch_ad', async (ctx) => {
  await ctx.answerCbQuery();
  return handleWatchAd(ctx);
});

// ==========================================
// ЗАРАБОТАТЬ
// ==========================================
bot.hears('💰 Заработать', async (ctx) => {
  await ensureUser(ctx.from.id);
  const countsRes = await pool.query(`
    SELECT type, COUNT(*) AS cnt
    FROM tasks
    WHERE status = 'active' AND current_completions < max_completions
    GROUP BY type
  `);
  const counts = { sub: 0, views: 0, reactions: 0, bot: 0 };
  countsRes.rows.forEach((r) => {
    counts[r.type] = Number(r.cnt);
  });

  return ctx.replyWithHTML(
    `<b>💎 Выбери раздел для заработка:</b>`,
    Markup.inlineKeyboard([
      [
        Markup.button.callback(`📢 Подписки · ${counts.sub}`, 'tasks_sub'),
        Markup.button.callback(`👁 Просмотры · ${counts.views}`, 'tasks_views')
      ],
      [
        Markup.button.callback(`🤖 Боты · ${counts.bot}`, 'tasks_bot'),
        Markup.button.callback(`❤️ Реакции · ${counts.reactions}`, 'tasks_reactions')
      ],
      [Markup.button.callback('🎬 Смотреть рекламу', 'watch_ad')]
    ])
  );
});

async function showTasksList(ctx, type, page = 0) {
  const limit = 10;
  const offset = page * limit;

  const [res, totalRes] = await Promise.all([
    pool.query(
      `SELECT * FROM tasks
       WHERE status = 'active' AND type = $1 AND current_completions < max_completions
       ORDER BY id DESC
       LIMIT $2 OFFSET $3`,
      [type, limit, offset]
    ),
    pool.query(
      `SELECT COUNT(*) FROM tasks
       WHERE status = 'active' AND type = $1 AND current_completions < max_completions`,
      [type]
    )
  ]);

  const totalTasks = Number(totalRes.rows[0].count);
  const totalPages = Math.ceil(totalTasks / limit);

  if (res.rows.length === 0) {
    const emptyText = '😔 <b>В этом разделе пока нет заданий.</b>';
    return ctx.callbackQuery
      ? ctx.editMessageText(emptyText, { parse_mode: 'HTML' })
      : ctx.replyWithHTML(emptyText);
  }

  const label = TASK_BUTTON_LABELS[type] || 'Открыть';
  const buttons = res.rows.map((task) => [
    Markup.button.url(`💲 +${task.price} | ${label}`, task.link),
    Markup.button.callback('🔄 Проверить', `check_${task.id}`)
  ]);

  if (totalPages > 1) {
    const paginationRow = [];
    if (page > 0) paginationRow.push(Markup.button.callback('⬅️', `page_${type}_${page - 1}`));
    paginationRow.push(Markup.button.callback(`${page + 1} / ${totalPages}`, 'ignore'));
    if (page < totalPages - 1) paginationRow.push(Markup.button.callback('➡️', `page_${type}_${page + 1}`));
    buttons.push(paginationRow);
  }

  const text = `📋 <b>Доступные задания (${totalTasks}):</b>\nВыполни задание и нажми «Проверить»:`;
  if (ctx.callbackQuery) {
    return ctx.editMessageText(text, { parse_mode: 'HTML', ...Markup.inlineKeyboard(buttons) });
  }
  return ctx.replyWithHTML(text, Markup.inlineKeyboard(buttons));
}

bot.action(/^tasks_(sub|views|reactions|bot)$/, async (ctx) => {
  await ctx.answerCbQuery();
  return showTasksList(ctx, ctx.match[1], 0);
});

bot.action(/^page_(sub|views|reactions|bot)_(\d+)$/, async (ctx) => {
  await ctx.answerCbQuery();
  return showTasksList(ctx, ctx.match[1], Number(ctx.match[2]));
});

bot.action('ignore', (ctx) => ctx.answerCbQuery());

// ==========================================
// РЕКЛАМИРОВАТЬ
// ==========================================
bot.hears('📢 Рекламировать', async (ctx) => {
  await ensureUser(ctx.from.id);
  return ctx.replyWithHTML(
    `<b>📢 Выбери тип задания:</b>`,
    Markup.inlineKeyboard([
      [Markup.button.callback('📢 Подписки (от 350 GOLD)', 'create_sub')],
      [Markup.button.callback('👁 Просмотры (от 50 GOLD)', 'create_views')],
      [Markup.button.callback('❤️ Реакции (от 100 GOLD)', 'create_reactions')],
      [Markup.button.callback('🤖 Боты (от 350 GOLD)', 'create_bot')]
    ])
  );
});

bot.action(/^create_(sub|views|reactions|bot)$/, async (ctx) => {
  const type = ctx.match[1];
  const minPrice = MIN_PRICES[type] || MIN_PRICES.sub;
  userStates[ctx.from.id] = { action: 'creating', type, minPrice };
  await ctx.answerCbQuery();

  if (type === 'sub') {
    const targetsRes = await pool.query(
      'SELECT id, title FROM targets WHERE owner_id = $1 ORDER BY id DESC LIMIT 10',
      [ctx.from.id]
    );
    if (targetsRes.rows.length > 0) {
      const targetButtons = targetsRes.rows.map((t) => [
        Markup.button.callback(`📌 ${t.title}`, `use_target_${t.id}`)
      ]);
      return ctx.replyWithHTML(
        `Отправь ссылку на канал (например, <code>https://t.me/my_channel</code>) или выбери из сохранённых ниже.\nМинимальная цена: <b>${minPrice} GOLD</b>.`,
        Markup.inlineKeyboard(targetButtons)
      );
    }
  }

  return ctx.replyWithHTML(
    `Отправь ссылку на объект (например, <code>https://t.me/my_channel</code>).\nМинимальная цена: <b>${minPrice} GOLD</b>.`
  );
});

bot.action(/^use_target_(\d+)$/, async (ctx) => {
  const targetId = Number(ctx.match[1]);
  const res = await pool.query(
    'SELECT * FROM targets WHERE id = $1 AND owner_id = $2',
    [targetId, ctx.from.id]
  );
  if (res.rows.length === 0) {
    return ctx.answerCbQuery('❌ Канал не найден.', { show_alert: true });
  }
  const target = res.rows[0];
  const type = target.type || 'sub';
  const minPrice = MIN_PRICES[type] || MIN_PRICES.sub;
  userStates[ctx.from.id] = { action: 'creating', type, minPrice, link: target.link };
  await ctx.answerCbQuery();
  return ctx.replyWithHTML(
    `Выбран канал: <b>${escapeHtml(target.title)}</b>\nСсылка: ${escapeHtml(target.link)}\n\nСколько GOLD за 1 выполнение? (Минимум <b>${minPrice}</b>):`
  );
});

// ==========================================
// ПРОВЕРКА ВЫПОЛНЕНИЯ ЗАДАНИЯ
// ==========================================
bot.action(/^check_(\d+)$/, async (ctx) => {
  const taskId = Number(ctx.match[1]);
  const userId = ctx.from.id;
  await ensureUser(userId);

  const taskPreRes = await pool.query('SELECT * FROM tasks WHERE id = $1', [taskId]);
  if (taskPreRes.rows.length === 0) {
    return ctx.answerCbQuery('Задание не найдено.', { show_alert: true });
  }
  const taskPre = taskPreRes.rows[0];

  if (taskPre.status !== 'active' || Number(taskPre.current_completions) >= Number(taskPre.max_completions)) {
    return ctx.answerCbQuery('❌ Это задание уже завершено.', { show_alert: true });
  }

  if (taskPre.type === 'sub') {
    const chatUsername = extractChatUsername(taskPre.link);
    if (!chatUsername) {
      return ctx.answerCbQuery('⚠️ Некорректная ссылка на канал.', { show_alert: true });
    }
    try {
      const chatMember = await ctx.telegram.getChatMember(chatUsername, userId);
      if (!['member', 'administrator', 'creator'].includes(chatMember.status)) {
        return ctx.answerCbQuery('❌ Ты не подписан на этот канал!', { show_alert: true });
      }
    } catch (e) {
      return ctx.answerCbQuery(`⚠️ Ошибка проверки. Бот админ в канале? (${e.message})`, { show_alert: true });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const lockRes = await client.query('SELECT * FROM tasks WHERE id = $1 FOR UPDATE', [taskId]);
      if (lockRes.rows.length === 0) {
        await client.query('ROLLBACK');
        return ctx.answerCbQuery('Задание не найдено.', { show_alert: true });
      }
      const task = lockRes.rows[0];
      if (task.status !== 'active' || Number(task.current_completions) >= Number(task.max_completions)) {
        await client.query('ROLLBACK');
        return ctx.answerCbQuery('❌ Это задание уже завершено.', { show_alert: true });
      }

      const insertTaskRes = await client.query(
        'INSERT INTO user_tasks (user_id, task_id) VALUES ($1, $2) ON CONFLICT (user_id, task_id) DO NOTHING RETURNING id',
        [userId, taskId]
      );
      if (insertTaskRes.rows.length === 0) {
        await client.query('ROLLBACK');
        return ctx.answerCbQuery('❌ Ты уже выполнял это задание!', { show_alert: true });
      }

      const reward = Number(task.price);
      const newCompletions = Number(task.current_completions) + 1;
      const newStatus = newCompletions >= Number(task.max_completions) ? 'done' : 'active';

      await client.query(
        'UPDATE tasks SET current_completions = $1, status = $2 WHERE id = $3',
        [newCompletions, newStatus, taskId]
      );
      await updatePoints(userId, reward, client);
      await client.query(
        "INSERT INTO user_history (user_id, action_type, amount) VALUES ($1, 'task', $2)",
        [userId, reward]
      );

      const userRes = await client.query('SELECT referrer_id FROM users WHERE id = $1', [userId]);
      const referrerId = userRes.rows[0]?.referrer_id || null;
      if (referrerId) {
        const refBonus = Math.floor(reward * 0.1);
        await updatePoints(referrerId, refBonus, client);
        await client.query(
          "INSERT INTO user_history (user_id, action_type, amount) VALUES ($1, 'ref_bonus', $2)",
          [referrerId, refBonus]
        );
      }

      await client.query('COMMIT');
      await ctx.answerCbQuery(`✅ Выполнено! +${reward} GOLD`);
      await ctx.editMessageReplyMarkup({ inline_keyboard: [] }).catch(() => {});
    } catch (e) {
      await client.query('ROLLBACK');
      console.error('Ошибка начисления за задание:', e);
      return ctx.answerCbQuery(`⚠️ Ошибка начисления: ${e.message}`, { show_alert: true });
    } finally {
      client.release();
    }
    return;
  }

  // Для views, reactions и bot проверка идёт через скриншот
  const alreadyDone = await pool.query(
    'SELECT id FROM user_tasks WHERE user_id = $1 AND task_id = $2',
    [userId, taskId]
  );
  if (alreadyDone.rows.length > 0) {
    return ctx.answerCbQuery('❌ Ты уже выполнял это задание!', { show_alert: true });
  }

  userStates[userId] = { action: 'send_screenshot', taskId };
  return ctx.replyWithHTML(
    `📸 <b>Отправь скриншот выполнения задания #${taskId}</b>\n\nСоздатель задания проверит в течение 24 часов. Если не ответит — засчитается автоматически.`
  );
});

// ==========================================
// СКРИНШОТ-ПРОВЕРКА (ФОТО)
// ==========================================
bot.on('photo', async (ctx) => {
  const userId = ctx.from.id;
  const state = userStates[userId];
  if (!state || state.action !== 'send_screenshot') return;

  const photo = ctx.message.photo;
  const fileId = photo[photo.length - 1].file_id;
  const taskId = state.taskId;

  const existingRes = await pool.query(
    "SELECT COUNT(*) FROM screenshot_checks WHERE task_id = $1 AND user_id = $2 AND status = 'pending'",
    [taskId, userId]
  );
  if (Number(existingRes.rows[0].count) >= 3) {
    delete userStates[userId];
    return ctx.reply('❌ Максимум 3 скриншота на задание. Ожидай ответа создателя.');
  }

  const taskRes = await pool.query('SELECT * FROM tasks WHERE id = $1', [taskId]);
  if (taskRes.rows.length === 0) {
    delete userStates[userId];
    return ctx.reply('❌ Задание не найдено.');
  }
  const task = taskRes.rows[0];

  const screenshotRes = await pool.query(
    `INSERT INTO screenshot_checks (task_id, user_id, creator_id, screenshot_file_id, status)
     VALUES ($1, $2, $3, $4, 'pending') RETURNING id`,
    [taskId, userId, task.creator_id, fileId]
  );
  const checkId = screenshotRes.rows[0].id;
  delete userStates[userId];

  await ctx.reply('✅ Скриншот отправлен на проверку. Ожидай ответа в течение 24 часов.');

  try {
    await bot.telegram.sendPhoto(
      task.creator_id,
      fileId,
      {
        caption: `📸 <b>Скриншот от ${escapeHtml(ctx.from.first_name)} (ID: ${userId})</b>\n\nЗадание #${taskId}\nЦена: ${task.price} GOLD`,
        parse_mode: 'HTML',
        ...Markup.inlineKeyboard([
          [Markup.button.callback('✅ Подтвердить', `sc_approve_${checkId}`)],
          [Markup.button.callback('❌ Отказ', `sc_reject_${checkId}`)],
          [Markup.button.callback('🔄 На доработку', `sc_rework_${checkId}`)]
        ])
      }
    );
  } catch (e) {
    const autoRes = await approveScreenshotCheck(checkId, 'auto_approved').catch(() => null);
    const rewardText = autoRes && autoRes.ok && autoRes.reward > 0
      ? ` Начислено <b>${autoRes.reward} GOLD</b>.`
      : '';
    await bot.telegram.sendMessage(
      userId,
      `✅ Задание #${taskId} засчитано автоматически (создатель не в боте).${rewardText}`,
      { parse_mode: 'HTML' }
    ).catch(() => {});
  }
});

// ==========================================
// ОБРАБОТЧИКИ СКРИНШОТ-ПРОВЕРОК
// ==========================================
bot.action(/^sc_approve_(\d+)$/, async (ctx) => {
  const checkId = Number(ctx.match[1]);
  const preRes = await pool.query('SELECT creator_id FROM screenshot_checks WHERE id = $1', [checkId]);
  if (preRes.rows.length === 0) return ctx.answerCbQuery('❌ Проверка не найдена.', { show_alert: true });
  if (Number(preRes.rows[0].creator_id) !== ctx.from.id) return ctx.answerCbQuery('⛔ Это не ваше задание.', { show_alert: true });

  try {
    const result = await approveScreenshotCheck(checkId, 'approved');
    if (!result.ok) {
      return ctx.answerCbQuery(
        result.reason === 'duplicate' ? '⚠️ Пользователь уже получил награду.' : '❌ Уже обработано.',
        { show_alert: true }
      );
    }
    if (result.reward > 0) {
      await bot.telegram.sendMessage(
        result.check.user_id,
        `✅ Ваше задание #${result.check.task_id} подтверждено. Начислено <b>${result.reward} GOLD</b>.`,
        { parse_mode: 'HTML' }
      ).catch(() => {});
    }
    await ctx.answerCbQuery('✅ Подтверждено');
    await ctx.editMessageReplyMarkup({ inline_keyboard: [] }).catch(() => {});
  } catch (e) {
    return ctx.answerCbQuery(`⚠️ Ошибка: ${e.message}`, { show_alert: true });
  }
});

bot.action(/^sc_reject_(\d+)$/, async (ctx) => {
  const checkId = Number(ctx.match[1]);
  const res = await pool.query('SELECT * FROM screenshot_checks WHERE id = $1', [checkId]);
  if (res.rows.length === 0) return ctx.answerCbQuery('❌ Проверка не найдена.', { show_alert: true });
  const check = res.rows[0];
  if (Number(check.creator_id) !== ctx.from.id) return ctx.answerCbQuery('⛔ Это не ваше задание.', { show_alert: true });
  if (check.status !== 'pending') return ctx.answerCbQuery('❌ Уже обработано.', { show_alert: true });

  userStates[ctx.from.id] = { action: 'sc_reject_comment', checkId };
  await ctx.answerCbQuery();
  return ctx.replyWithHTML('Напиши <b>причину отказа</b> для пользователя:');
});

bot.action(/^sc_rework_(\d+)$/, async (ctx) => {
  const checkId = Number(ctx.match[1]);
  const res = await pool.query('SELECT * FROM screenshot_checks WHERE id = $1', [checkId]);
  if (res.rows.length === 0) return ctx.answerCbQuery('❌ Проверка не найдена.', { show_alert: true });
  const check = res.rows[0];
  if (Number(check.creator_id) !== ctx.from.id) return ctx.answerCbQuery('⛔ Это не ваше задание.', { show_alert: true });
  if (check.status !== 'pending') return ctx.answerCbQuery('❌ Уже обработано.', { show_alert: true });

  userStates[ctx.from.id] = { action: 'sc_rework_comment', checkId };
  await ctx.answerCbQuery();
  return ctx.replyWithHTML('Напиши <b>комментарий</b> для доработки:');
});

// ==========================================
// МАГАЗИН (TELEGRAM STARS)
// ==========================================
bot.hears('🛒 Магазин', async (ctx) => {
  await ensureUser(ctx.from.id);
  return ctx.replyWithHTML(
    `<b>🛒 Выбери пакет GOLD:</b>`,
    Markup.inlineKeyboard([
      [Markup.button.callback('🪙 180 000 GOLD = 100 ⭐', 'buy_180k')],
      [Markup.button.callback('🪙 450 000 GOLD = 250 ⭐', 'buy_450k')],
      [Markup.button.callback('🪙 1 350 000 GOLD = 750 ⭐', 'buy_1.35m')],
      [Markup.button.callback('🪙 2 700 000 GOLD = 1499 ⭐', 'buy_2.7m')],
      [Markup.button.callback('🪙 4 500 000 GOLD = 2499 ⭐', 'buy_4.5m')]
    ])
  );
});

bot.action(/^buy_(180k|450k|1\.35m|2\.7m|4\.5m)$/, async (ctx) => {
  const pkgKey = ctx.match[1];
  const pkg = STAR_PACKAGES[pkgKey];
  if (!pkg) return ctx.answerCbQuery('❌ Пакет не найден.', { show_alert: true });

  await ctx.answerCbQuery();
  try {
    await ctx.replyWithInvoice({
      title: `${pkg.points.toLocaleString()} GOLD`,
      description: `Пополнение баланса на ${pkg.points.toLocaleString()} GOLD`,
      payload: `gold_${pkgKey}_${ctx.from.id}_${Date.now()}`,
      currency: 'XTR',
      prices: [{ label: `${pkg.points.toLocaleString()} GOLD`, amount: pkg.stars }]
    });
  } catch (e) {
    console.error('Ошибка создания инвойса:', e.message);
    return ctx.reply('⚠️ Не удалось создать счёт. Попробуй позже.');
  }
});

bot.on('pre_checkout_query', async (ctx) => {
  await ctx.answerPreCheckoutQuery(true).catch((e) => {
    console.error('Ошибка pre_checkout_query:', e.message);
  });
});

bot.on('successful_payment', async (ctx) => {
  const payment = ctx.message.successful_payment;
  const chargeId = payment.telegram_payment_charge_id;
  const payload = String(payment.invoice_payload || '');
  const match = payload.match(/^gold_(180k|450k|1\.35m|2\.7m|4\.5m)_(\d+)_/);

  if (!match) return;
  const pkg = STAR_PACKAGES[match[1]];
  const userId = Number(match[2]);
  if (!pkg) return;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const inserted = await client.query(
      'INSERT INTO processed_payments (charge_id, user_id, points) VALUES ($1, $2, $3) ON CONFLICT (charge_id) DO NOTHING RETURNING charge_id',
      [chargeId, userId, pkg.points]
    );
    if (inserted.rows.length > 0) {
      await ensureUser(userId, null, client);
      await updatePoints(userId, pkg.points, client);
      await client.query(
        "INSERT INTO user_history (user_id, action_type, amount) VALUES ($1, 'stars_purchase', $2)",
        [userId, pkg.points]
      );
      await client.query('COMMIT');
      await ctx.replyWithHTML(
        `✅ <b>Оплата прошла успешно!</b>\nНачислено: <code>+${pkg.points.toLocaleString()} GOLD</code>`
      );
    } else {
      await client.query('ROLLBACK');
    }
  } catch (e) {
    await client.query('ROLLBACK');
    console.error('Ошибка обработки платежа:', e.message);
  } finally {
    client.release();
  }
});

// ==========================================
// КАБИНЕТ И МОИ ЗАДАНИЯ
// ==========================================
bot.hears('👤 Мой кабинет', async (ctx) => {
  await ensureUser(ctx.from.id);
  const balance = await getBalance(ctx.from.id);
  return ctx.replyWithHTML(
    `<b>👤 Твой профиль</b>\n\n🆔 ID: <code>${ctx.from.id}</code>\n💎 Баланс: <code>${balance.toLocaleString()} GOLD</code>\n\nВыбери действие:`,
    Markup.inlineKeyboard([
      [Markup.button.callback('📋 Мои задания', 'my_tasks')],
      [Markup.button.callback('➕ Добавить канал', 'add_target')],
      [Markup.button.callback('🛠 Инструмент', 'tool_start')]
    ])
  );
});

bot.action('my_tasks', async (ctx) => {
  await ctx.answerCbQuery();
  const res = await pool.query(
    'SELECT * FROM tasks WHERE creator_id = $1 ORDER BY id DESC LIMIT 10',
    [ctx.from.id]
  );

  if (res.rows.length === 0) {
    return ctx.reply('У тебя пока нет созданных заданий.');
  }

  let text = '<b>📋 Твои последние задания:</b>\n\n';
  const buttons = [];

  for (const t of res.rows) {
    const statusIcon = t.status === 'active' ? '🟢' : '✅';
    text += `${statusIcon} <b>#${t.id}</b> | ${escapeHtml(t.type)} | ${t.current_completions}/${t.max_completions} | ${t.price} GOLD\n`;
    buttons.push([
      Markup.button.callback(`➕ Пополнить #${t.id}`, `topup_task_${t.id}`)
    ]);
  }

  return ctx.replyWithHTML(text, Markup.inlineKeyboard(buttons));
});

bot.action(/^topup_task_(\d+)$/, async (ctx) => {
  const taskId = Number(ctx.match[1]);
  userStates[ctx.from.id] = { action: 'add_balance', taskId };
  await ctx.answerCbQuery();
  return ctx.replyWithHTML(
    `Сколько выполнений добавить к заданию <b>#${taskId}</b>? (введи целое число):`
  );
});

bot.action('add_target', async (ctx) => {
  await ctx.answerCbQuery();
  userStates[ctx.from.id] = { action: 'add_target_link' };
  return ctx.replyWithHTML(
    `Отправь ссылку на канал, который ты хочешь добавить в свой список (например, <code>https://t.me/my_channel</code>).\n\nБот должен быть в нем администратором.`
  );
});

// ==========================================
// ИНСТРУМЕНТ (ДОСТУП ТОЛЬКО ВЛАДЕЛЬЦАМ КАНАЛОВ)
// ==========================================
bot.action('tool_start', async (ctx) => {
  const userId = ctx.from.id;
  const channelsRes = await pool.query('SELECT * FROM tool_channels WHERE owner_id = $1', [userId]);
  if (channelsRes.rows.length === 0) {
    return ctx.answerCbQuery('⛔ Бот не добавлен в админы ни одного вашего канала. Назначьте бота админом или добавьте канал в кабинете.', { show_alert: true });
  }

  await ctx.answerCbQuery();
  return ctx.replyWithHTML(
    `<b>🛠 Инструмент</b>\n\nВыбери действие:`,
    Markup.inlineKeyboard([
      [Markup.button.callback('📌 Разместить ссылку', 'tool_place_link')],
      [Markup.button.callback('⏱ Антифлуд', 'tool_antiflood')],
      [Markup.button.callback('📢 Автопостинг', 'tool_autopost')]
    ])
  );
});

// ==========================================
// РАЗМЕЩЕНИЕ ССЫЛКИ (ОБЯЗАТЕЛЬНАЯ ПОДПИСКА)
// ==========================================
bot.action('tool_place_link', async (ctx) => {
  await ctx.answerCbQuery();
  const channelsRes = await pool.query('SELECT * FROM tool_channels WHERE owner_id = $1 LIMIT 10', [ctx.from.id]);
  if (channelsRes.rows.length === 0) {
    return ctx.reply('❌ У вас нет каналов, где бот админ. Добавьте бота в админы канала.');
  }
  const buttons = channelsRes.rows.map((ch) => [
    Markup.button.callback(`📌 ${ch.title}`, `tool_select_channel_${ch.id}`)
  ]);
  return ctx.replyWithHTML(
    `<b>📌 Размещение ссылки</b>\n\nВыбери свой канал, где ты хочешь разместить обязательную подписку на канал клиента:`,
    Markup.inlineKeyboard(buttons)
  );
});

bot.action(/^tool_select_channel_(\d+)$/, async (ctx) => {
  const channelId = Number(ctx.match[1]);
  const res = await pool.query('SELECT * FROM tool_channels WHERE id = $1 AND owner_id = $2', [channelId, ctx.from.id]);
  if (res.rows.length === 0) return ctx.answerCbQuery('❌ Канал не найден.', { show_alert: true });
  const channel = res.rows[0];
  userStates[ctx.from.id] = { action: 'tool_place_link_step1', channel };
  await ctx.answerCbQuery();
  return ctx.replyWithHTML(
    `Выбран канал <b>${escapeHtml(channel.title)}</b>.\n\nОтправь ссылку на <b>канал клиента</b>, на который нужно подписаться:`
  );
});

// ==========================================
// АНТИФЛУД
// ==========================================
bot.action('tool_antiflood', async (ctx) => {
  await ctx.answerCbQuery();
  const channelsRes = await pool.query('SELECT * FROM tool_channels WHERE owner_id = $1 LIMIT 10', [ctx.from.id]);
  if (channelsRes.rows.length === 0) {
    return ctx.reply('❌ У вас нет каналов, где бот админ.');
  }
  const buttons = channelsRes.rows.map((ch) => [
    Markup.button.callback(`📌 ${ch.title}`, `tool_antiflood_${ch.id}`)
  ]);
  return ctx.replyWithHTML(
    `<b>⏱ Антифлуд</b>\n\nВыбери канал, для которого хочешь настроить интервал между сообщениями:`,
    Markup.inlineKeyboard(buttons)
  );
});

bot.action(/^tool_antiflood_(\d+)$/, async (ctx) => {
  const channelId = Number(ctx.match[1]);
  const res = await pool.query('SELECT * FROM tool_channels WHERE id = $1 AND owner_id = $2', [channelId, ctx.from.id]);
  if (res.rows.length === 0) return ctx.answerCbQuery('❌ Канал не найден.', { show_alert: true });
  const channel = res.rows[0];
  userStates[ctx.from.id] = { action: 'tool_antiflood_step', channel };
  await ctx.answerCbQuery();
  return ctx.replyWithHTML(
    `Выбран канал <b>${escapeHtml(channel.title)}</b>.\n\nВведи интервал в <b>секундах</b> (например, 30):`
  );
});

// ==========================================
// АВТОПОСТИНГ И УПРАВЛЕНИЕ ПОСТАМИ
// ==========================================
async function renderAutopostMenu(ctx, page = 0) {
  const userId = ctx.from.id;
  const limit = 5;
  const offset = page * limit;

  const [channelsRes, postsRes, totalRes] = await Promise.all([
    pool.query('SELECT * FROM tool_channels WHERE owner_id = $1 LIMIT 10', [userId]),
    pool.query(
      `SELECT ap.*, tc.title AS channel_title
       FROM auto_posts ap
       LEFT JOIN tool_channels tc ON tc.owner_id = ap.owner_id AND tc.chat_id = ap.chat_id
       WHERE ap.owner_id = $1
       ORDER BY ap.id DESC
       LIMIT $2 OFFSET $3`,
      [userId, limit, offset]
    ),
    pool.query('SELECT COUNT(*) FROM auto_posts WHERE owner_id = $1', [userId])
  ]);

  const rows = [];
  if (channelsRes.rows.length > 0) {
    channelsRes.rows.forEach((ch) => {
      rows.push([Markup.button.callback(`➕ Создать пост в «${ch.title}»`, `tool_autopost_${ch.id}`)]);
    });
  }

  let text = '<b>📢 Автопостинг</b>\n\n';
  if (channelsRes.rows.length === 0) {
    text += '❌ У вас нет каналов, где бот админ.\n';
  }

  if (postsRes.rows.length > 0) {
    text += '<b>Настроенные автопосты:</b>\n';
    for (const p of postsRes.rows) {
      const icon = p.active ? '🟢' : '⏸';
      const title = escapeHtml(p.channel_title || String(p.chat_id));
      text += `${icon} #${p.id} · ${title} · каждые ${p.interval_hours} ч.\n`;
      rows.push([
        Markup.button.callback(
          p.active ? `⏸ Выключить #${p.id}` : `▶️ Включить #${p.id}`,
          `autopost_toggle_${p.id}_${page}`
        ),
        Markup.button.callback(`🗑 Удалить #${p.id}`, `autopost_del_${p.id}_${page}`)
      ]);
    }
  } else if (channelsRes.rows.length > 0) {
    text += 'Пока нет активных автопостов.\n';
  }

  const totalPosts = Number(totalRes.rows[0].count);
  const totalPages = Math.ceil(totalPosts / limit);
  if (totalPages > 1) {
    const nav = [];
    if (page > 0) nav.push(Markup.button.callback('⬅️', `autopost_page_${page - 1}`));
    nav.push(Markup.button.callback(`${page + 1} / ${totalPages}`, 'ignore'));
    if (page < totalPages - 1) nav.push(Markup.button.callback('➡️', `autopost_page_${page + 1}`));
    rows.push(nav);
  }

  const keyboard = rows.length ? Markup.inlineKeyboard(rows) : undefined;
  if (ctx.callbackQuery) {
    return ctx.editMessageText(text, { parse_mode: 'HTML', ...(keyboard || {}) }).catch(() => ctx.replyWithHTML(text, keyboard));
  }
  return ctx.replyWithHTML(text, keyboard);
}

bot.action('tool_autopost', async (ctx) => {
  await ctx.answerCbQuery();
  return renderAutopostMenu(ctx, 0);
});

bot.action(/^autopost_page_(\d+)$/, async (ctx) => {
  await ctx.answerCbQuery();
  return renderAutopostMenu(ctx, Number(ctx.match[1]));
});

bot.action(/^autopost_toggle_(\d+)_(\d+)$/, async (ctx) => {
  const postId = Number(ctx.match[1]);
  const page = Number(ctx.match[2]);
  const res = await pool.query(
    'UPDATE auto_posts SET active = NOT active WHERE id = $1 AND owner_id = $2 RETURNING active',
    [postId, ctx.from.id]
  );
  if (res.rows.length === 0) return ctx.answerCbQuery('❌ Пост не найден.', { show_alert: true });
  await ctx.answerCbQuery(res.rows[0].active ? '▶️ Автопост включён' : '⏸ Автопост выключен');
  return renderAutopostMenu(ctx, page);
});

bot.action(/^autopost_del_(\d+)_(\d+)$/, async (ctx) => {
  const postId = Number(ctx.match[1]);
  const page = Number(ctx.match[2]);
  const res = await pool.query(
    'DELETE FROM auto_posts WHERE id = $1 AND owner_id = $2 RETURNING id',
    [postId, ctx.from.id]
  );
  if (res.rows.length === 0) return ctx.answerCbQuery('❌ Пост не найден.', { show_alert: true });
  await ctx.answerCbQuery('🗑 Автопост удалён');
  return renderAutopostMenu(ctx, page);
});

bot.action(/^tool_autopost_(\d+)$/, async (ctx) => {
  const channelId = Number(ctx.match[1]);
  const res = await pool.query('SELECT * FROM tool_channels WHERE id = $1 AND owner_id = $2', [channelId, ctx.from.id]);
  if (res.rows.length === 0) return ctx.answerCbQuery('❌ Канал не найден.', { show_alert: true });
  const channel = res.rows[0];
  userStates[ctx.from.id] = { action: 'tool_autopost_text', channel };
  await ctx.answerCbQuery();
  return ctx.replyWithHTML(
    `Выбран канал <b>${escapeHtml(channel.title)}</b>.\n\nОтправь <b>текст сообщения</b> для автопостинга:`
  );
});

// ==========================================
// ОБРАБОТКА ТЕКСТА (ВСЕ СОСТОЯНИЯ)
// ==========================================
bot.on('text', async (ctx, next) => {
  const messageText = ctx.message.text.trim();
  const userId = ctx.from.id;

  if (MENU_BUTTONS.includes(messageText)) {
    delete userStates[userId];
    return next();
  }

  const state = userStates[userId];
  if (!state) return next();

  if (state.action === 'admin_check_sub') {
    const parts = messageText.split(/\s+/);
    if (parts.length !== 2 || !/^\d+$/.test(parts[1])) {
      return ctx.reply('❌ Неверный формат. Отправь ссылку и числовой ID через пробел.');
    }
    const [link, targetUserId] = parts;
    const chatUsername = extractChatUsername(link);
    if (!chatUsername) return ctx.reply('❌ Не удалось распознать @username канала.');
    try {
      const chatMember = await ctx.telegram.getChatMember(chatUsername, Number(targetUserId));
      const statusText = ['member', 'administrator', 'creator'].includes(chatMember.status)
        ? 'подписан ✅'
        : 'не подписан ❌';
      await ctx.replyWithHTML(
        `Пользователь <code>${targetUserId}</code> в канале ${escapeHtml(chatUsername)}: <b>${statusText}</b>`
      );
    } catch (e) {
      await ctx.replyWithHTML(`⚠️ Ошибка проверки: <code>${escapeHtml(e.message)}</code>`);
    }
    delete userStates[userId];
    return;
  }

  if (state.action === 'sc_reject_comment' || state.action === 'sc_rework_comment') {
    const checkId = state.checkId;
    const res = await pool.query('SELECT * FROM screenshot_checks WHERE id = $1', [checkId]);
    if (res.rows.length === 0) {
      delete userStates[userId];
      return ctx.reply('❌ Проверка не найдена.');
    }
    const check = res.rows[0];
    const status = state.action === 'sc_reject_comment' ? 'rejected' : 'rework';
    await pool.query(
      'UPDATE screenshot_checks SET status = $1, comment = $2, updated_at = NOW() WHERE id = $3',
      [status, messageText, checkId]
    );
    delete userStates[userId];
    const statusText = status === 'rejected' ? '❌ Отказ' : '🔄 На доработку';
    await bot.telegram
      .sendMessage(
        check.user_id,
        `${statusText} по заданию #${check.task_id}.\n\nКомментарий: ${escapeHtml(messageText)}`,
        { parse_mode: 'HTML' }
      )
      .catch(() => {});
    return ctx.replyWithHTML(`✅ Комментарий отправлен пользователю.`);
  }

  if (state.action === 'add_target_link') {
    const normalized = normalizeLink(messageText);
    const chatUsername = extractChatUsername(normalized);
    if (!chatUsername) return ctx.reply('❌ Отправь корректную публичную ссылку на канал (t.me/username).');
    try {
      const botMember = await ctx.telegram.getChatMember(chatUsername, ctx.botInfo.id);
      if (!['administrator', 'creator'].includes(botMember.status)) {
        return ctx.replyWithHTML(`❌ Бот не админ в канале ${escapeHtml(chatUsername)}.`);
      }
      const chatInfo = await ctx.telegram.getChat(chatUsername);
      const title = chatInfo.title || chatUsername;
      await pool.query(
        'INSERT INTO targets (owner_id, link, title, type) VALUES ($1, $2, $3, $4)',
        [userId, normalized, title, 'sub']
      );
      await upsertToolChannel(userId, chatInfo, chatUsername);
      delete userStates[userId];
      return ctx.replyWithHTML(
        `✅ Канал <b>${escapeHtml(title)}</b> добавлен в список и в раздел «Инструмент»!`
      );
    } catch (e) {
      return ctx.replyWithHTML(`❌ Ошибка: <code>${escapeHtml(e.message)}</code>`);
    }
  }

  if (state.action === 'add_balance') {
    const addComp = Number(messageText);
    if (!Number.isInteger(addComp) || addComp < 1) {
      return ctx.reply('❌ Введи целое число выполнений (минимум 1).');
    }
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const taskRes = await client.query('SELECT * FROM tasks WHERE id = $1 FOR UPDATE', [state.taskId]);
      if (taskRes.rows.length === 0) {
        await client.query('ROLLBACK');
        delete userStates[userId];
        return ctx.reply('❌ Задание не найдено.');
      }
      const task = taskRes.rows[0];
      if (Number(task.creator_id) !== userId && userId !== MY_ID) {
        await client.query('ROLLBACK');
        delete userStates[userId];
        return ctx.reply('⛔ Нет доступа к этому заданию.');
      }
      const totalCost = addComp * Number(task.price);
      const balance = await getBalance(userId, client);
      if (balance < totalCost) {
        await client.query('ROLLBACK');
        return ctx.replyWithHTML(
          `❌ Нужно <b>${totalCost.toLocaleString()} GOLD</b>, у тебя ${balance.toLocaleString()}.`
        );
      }
      await updatePoints(userId, -totalCost, client);
      await client.query(
        `UPDATE tasks SET max_completions = max_completions + $1, status = 'active' WHERE id = $2`,
        [addComp, state.taskId]
      );
      await client.query(
        "INSERT INTO user_history (user_id, action_type, amount) VALUES ($1, 'task_topup', $2)",
        [userId, -totalCost]
      );
      await client.query('COMMIT');
      delete userStates[userId];
      return ctx.replyWithHTML(
        `✅ К заданию <b>#${state.taskId}</b> добавлено <b>${addComp}</b> выполнений.\nСписано <code>${totalCost.toLocaleString()} GOLD</code>.`,
        getMenu(userId)
      );
    } catch (e) {
      await client.query('ROLLBACK');
      return ctx.reply('⚠️ Ошибка при пополнении задания.');
    } finally {
      client.release();
    }
  }

  if (state.action === 'creating' && !state.link) {
    const normalized = normalizeLink(messageText);
    if (!normalized.includes('t.me/')) {
      return ctx.replyWithHTML('❌ Это не ссылка Telegram. Пример: <code>https://t.me/my_channel</code>');
    }

    if (state.type === 'sub' && userId !== MY_ID) {
      const chatUsername = extractChatUsername(normalized);
      if (!chatUsername) {
        return ctx.replyWithHTML('❌ Для подписки нужна публичная ссылка вида <code>https://t.me/username</code>.');
      }
      try {
        const botMember = await ctx.telegram.getChatMember(chatUsername, ctx.botInfo.id);
        if (!['administrator', 'creator'].includes(botMember.status)) {
          return ctx.replyWithHTML(
            `❌ <b>Ошибка!</b>\nБот не является администратором в канале ${escapeHtml(chatUsername)}.\n\nДобавь бота в админы канала и попробуй снова.`
          );
        }
      } catch (e) {
        return ctx.replyWithHTML(
          `❌ <b>Ошибка!</b>\nНе удалось проверить канал. Убедись, что ссылка верная и бот добавлен в администраторы.\n\nДетали: <code>${escapeHtml(e.message)}</code>`
        );
      }
    }

    state.link = normalized;
    return ctx.replyWithHTML(`Сколько GOLD за 1 выполнение? (Минимум <b>${state.minPrice}</b>):`);
  }

  if (state.action === 'creating' && state.link && !state.price) {
    const price = Number(messageText);
    if (!Number.isInteger(price) || price < state.minPrice) {
      return ctx.replyWithHTML(`❌ Введи целое число. Минимум <b>${state.minPrice} GOLD</b>.`);
    }
    state.price = price;
    return ctx.replyWithHTML(`Сколько человек должно выполнить? (Минимум <b>10</b>):`);
  }

  if (state.action === 'creating' && state.price) {
    const maxComp = Number(messageText);
    if (!Number.isInteger(maxComp) || maxComp < 10) {
      return ctx.replyWithHTML('❌ Введи целое число. Минимум <b>10</b> выполнений.');
    }

    const totalCost = state.price * maxComp;
    const now = Date.now();
    const dayAgo = now - 24 * 60 * 60 * 1000;

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await ensureUser(userId, null, client);
      const userRes = await client.query('SELECT points, last_create_bonus FROM users WHERE id = $1 FOR UPDATE', [userId]);
      const balance = Number(userRes.rows[0].points);
      const lastCreateBonus = Number(userRes.rows[0].last_create_bonus || 0);

      if (balance < totalCost) {
        await client.query('ROLLBACK');
        return ctx.replyWithHTML(
          `❌ Нужно <b>${totalCost.toLocaleString()} GOLD</b>, у тебя ${balance.toLocaleString()}.`
        );
      }

      if (state.type !== 'sub') {
        const creatorRes = await client.query('SELECT id FROM users WHERE id = $1', [userId]);
        if (creatorRes.rows.length === 0) {
          await client.query('ROLLBACK');
          delete userStates[userId];
          return ctx.reply('❌ Создатель задания должен быть в боте. Нажми /start и попробуй снова.');
        }
      }

      await updatePoints(userId, -totalCost, client);
      await client.query(
        'INSERT INTO tasks (creator_id, link, price, type, max_completions, status) VALUES ($1, $2, $3, $4, $5, $6)',
        [userId, state.link, state.price, state.type, maxComp, 'active']
      );
      await client.query(
        "INSERT INTO user_history (user_id, action_type, amount) VALUES ($1, 'task_create', $2)",
        [userId, -totalCost]
      );

      let createBonus = 0;
      if (lastCreateBonus <= dayAgo) {
        createBonus = CREATE_BONUS_AMOUNT;
        await updatePoints(userId, createBonus, client);
        await client.query('UPDATE users SET last_create_bonus = $1 WHERE id = $2', [now, userId]);
        await client.query(
          "INSERT INTO user_history (user_id, action_type, amount) VALUES ($1, 'task_create_bonus', $2)",
          [userId, createBonus]
        );
      }

      await client.query('COMMIT');
      delete userStates[userId];

      let responseText = `✅ <b>Задание создано!</b>\nСписано <code>${totalCost.toLocaleString()} GOLD</code>.`;
      if (state.type !== 'sub') {
        responseText += `\n\n📸 <b>Проверка через скриншот.</b> Исполнитель отправит скриншот, тебе придёт уведомление. Если не ответишь в течение 24 часов — задание засчитается автоматически.`;
      }
      if (createBonus > 0) {
        responseText += `\n🎁 <b>Бонус за создание задания: +${CREATE_BONUS_AMOUNT.toLocaleString()} GOLD!</b>`;
      }
      return ctx.replyWithHTML(responseText, getMenu(userId));
    } catch (e) {
      await client.query('ROLLBACK');
      console.error('Ошибка создания задания:', e);
      return ctx.reply('⚠️ Не удалось создать задание. Попробуй позже.');
    } finally {
      client.release();
    }
  }

  if (state.action === 'tool_place_link_step1') {
    const normalized = normalizeLink(messageText);
    const clientUsername = extractChatUsername(normalized);
    if (!clientUsername) return ctx.reply('❌ Некорректная ссылка на канал клиента.');
    state.client_link = normalized;
    userStates[userId] = { ...state, action: 'tool_place_link_step2' };
    return ctx.replyWithHTML('На сколько <b>часов</b> разместить обязательную подписку? (введи число):');
  }

  if (state.action === 'tool_place_link_step2') {
    const hours = Number(messageText);
    if (!Number.isFinite(hours) || hours <= 0) return ctx.reply('❌ Введи положительное число часов.');
    const expiresAt = Date.now() + hours * 60 * 60 * 1000;
    await pool.query(
      'INSERT INTO tool_settings (owner_id, chat_id, client_link, expires_at) VALUES ($1, $2, $3, $4)',
      [userId, state.channel.chat_id, state.client_link, expiresAt]
    );
    delete userStates[userId];
    return ctx.replyWithHTML(`✅ Размещение ссылки настроено на <b>${hours} ч.</b>`);
  }

  if (state.action === 'tool_antiflood_step') {
    const seconds = Number(messageText);
    if (!Number.isFinite(seconds) || seconds < 0) return ctx.reply('❌ Введи число секунд (0 — отключить).');
    await pool.query(
      `INSERT INTO anti_flood (chat_id, owner_id, interval_seconds)
       VALUES ($1, $2, $3)
       ON CONFLICT (chat_id) DO UPDATE SET interval_seconds = $3, owner_id = $2`,
      [state.channel.chat_id, userId, seconds]
    );
    delete userStates[userId];
    return ctx.replyWithHTML(
      seconds === 0
        ? '✅ Антифлуд отключён.'
        : `✅ Антифлуд установлен: <b>${seconds} сек.</b> между сообщениями.`
    );
  }

  if (state.action === 'tool_autopost_text') {
    state.text = messageText;
    userStates[userId] = { ...state, action: 'tool_autopost_interval' };
    return ctx.replyWithHTML('Через сколько <b>часов</b> повторять это сообщение? (введи число):');
  }

  if (state.action === 'tool_autopost_interval') {
    const hours = Number(messageText);
    if (!Number.isFinite(hours) || hours <= 0) return ctx.reply('❌ Введи положительное число часов.');
    await pool.query(
      'INSERT INTO auto_posts (owner_id, chat_id, text, interval_hours, last_sent_at, active) VALUES ($1, $2, $3, $4, 0, TRUE)',
      [userId, state.channel.chat_id, state.text, hours]
    );
    delete userStates[userId];
    return ctx.replyWithHTML(`✅ Автопостинг настроен: каждые <b>${hours} ч.</b>`);
  }

  return next();
});

// ==========================================
// АНТИФЛУД (СЛЕЖКА ЗА СООБЩЕНИЯМИ В ЧАТАХ)
// ==========================================
bot.on('message', async (ctx, next) => {
  if (!ctx.message || !ctx.chat || ctx.chat.type === 'private') return next();

  const chatId = ctx.chat.id;
  const userId = ctx.from.id;

  const antifloodRes = await pool.query('SELECT * FROM anti_flood WHERE chat_id = $1', [chatId]);
  if (antifloodRes.rows.length > 0 && Number(antifloodRes.rows[0].interval_seconds) > 0) {
    const intervalMs = Number(antifloodRes.rows[0].interval_seconds) * 1000;
    const now = Date.now();

    const userRes = await pool.query(
      'SELECT * FROM anti_flood_users WHERE chat_id = $1 AND user_id = $2',
      [chatId, userId]
    );

    if (userRes.rows.length > 0) {
      const u = userRes.rows[0];
      if (Number(u.banned_until) > now) {
        await ctx.deleteMessage().catch(() => {});
        return;
      }
      if (now - Number(u.last_message_at) < intervalMs) {
        const violations = Number(u.violations) + 1;
        await ctx.deleteMessage().catch(() => {});
        let bannedUntil = 0;
        if (violations >= 7) {
          bannedUntil = now + 60 * 1000;
          await ctx.reply(`⚠️ ${escapeHtml(ctx.from.first_name)}, вы слишком часто пишете. Бан на 1 минуту.`).catch(() => {});
        } else {
          await ctx.reply(`⚠️ ${escapeHtml(ctx.from.first_name)}, не так быстро! Подождите ${Math.ceil((intervalMs - (now - Number(u.last_message_at))) / 1000)} сек.`).catch(() => {});
        }
        await pool.query(
          'UPDATE anti_flood_users SET last_message_at = $1, violations = $2, banned_until = $3 WHERE chat_id = $4 AND user_id = $5',
          [now, violations, bannedUntil, chatId, userId]
        );
        return;
      }
      await pool.query(
        'UPDATE anti_flood_users SET last_message_at = $1, violations = 0 WHERE chat_id = $2 AND user_id = $3',
        [now, chatId, userId]
      );
    } else {
      await pool.query(
        'INSERT INTO anti_flood_users (chat_id, user_id, last_message_at, violations, banned_until) VALUES ($1, $2, $3, 0, 0)',
        [chatId, userId, now]
      );
    }
  }

  const settingsRes = await pool.query(
    'SELECT * FROM tool_settings WHERE chat_id = $1 AND expires_at > $2',
    [chatId, Date.now()]
  );
  if (settingsRes.rows.length > 0) {
    const settings = settingsRes.rows[0];
    const clientUsername = extractChatUsername(settings.client_link);
    if (clientUsername) {
      try {
        const chatMember = await ctx.telegram.getChatMember(clientUsername, userId);
        if (!['member', 'administrator', 'creator'].includes(chatMember.status)) {
          await ctx.deleteMessage().catch(() => {});
          await ctx.reply(
            `⚠️ ${escapeHtml(ctx.from.first_name)}, чтобы писать в этом чате, подпишитесь на <a href="${escapeHtml(settings.client_link)}">этот канал</a>.`,
            { parse_mode: 'HTML' }
          ).catch(() => {});
          return;
        }
      } catch (e) {}
    }
  }

  return next();
});

// ==========================================
// ЗАПУСК
// ==========================================
bot.catch((err, ctx) => {
  console.error(`Ошибка Telegraf для ${ctx.updateType}:`, err.message);
});

const PORT = process.env.PORT || 3000;
const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Bot is alive!\n');
});

initDB().then(() => {
  bot.launch().then(() => console.log('✅ Бот запущен!'));
  server.listen(PORT, () => console.log(`✅ Сервер на порту ${PORT}`));
});

process.once('SIGINT', () => {
  bot.stop('SIGINT');
  server.close();
});
process.once('SIGTERM', () => {
  bot.stop('SIGTERM');
  server.close();
});
