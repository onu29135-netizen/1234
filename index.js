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
        ad_views_count INT DEFAULT 0,
        welcome_bonus_received BOOLEAN DEFAULT FALSE,
        last_daily_bonus BIGINT DEFAULT 0,
        last_create_bonus BIGINT DEFAULT 0,
        last_notification_sent BIGINT DEFAULT 0
      );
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
    `);
    console.log('✅ База данных инициализирована!');
    setInterval(checkUnsubscribes, 24 * 60 * 60 * 1000);
    setTimeout(checkUnsubscribes, 10000);
    setInterval(sendReengagementNotifications, 60 * 60 * 1000);
    setTimeout(sendReengagementNotifications, 30000);
  } catch (err) {
    console.error('❌ Ошибка БД:', err);
  }
}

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
                  `⚠️ Вы отписались от канала <a href="${row.link}">${row.link}</a> раньше 10 дней. Списано <b>${penalty.toLocaleString()} GOLD</b>.`,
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
  const text = `<b>👋 Привет, ${ctx.from.first_name}!</b>\n\n💎 Твой баланс: <code>${balance.toLocaleString()} GOLD</code>\n${bonusText}\nВыбери действие на клавиатуре ниже 👇`;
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
// БОНУС ЗА ВОЗВРАЩЕНИЕ (500 GOLD, РАЗ В СУТКИ)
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
    `💰 <b>2. Как заработать GOLD?</b>\n• Выполняй задания в разделе «Заработать».\n• Смотри рекламу.\n• Приглашай друзей.\n\n` +
    `📢 <b>3. Как создать задание?</b>\nНажми «Рекламировать», выбери тип, отправь ссылку и укажи цену. Бот сам проверит подписку. Убедись, что бот админ в твоем канале!\n\n` +
    `🛒 <b>4. Где купить GOLD?</b>\nВ разделе «Магазин» за Telegram Stars.\n\n` +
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
    text += `ID: ${task.id} | Тип: ${task.type} | Статус: ${task.status} | Цена: ${task.price} | Выполнено: ${task.current_completions}/${task.max_completions}\n`;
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
    `<b>👥 Твоя реферальная ссылка:</b>\n<code>${link}</code>\n\n+10% от заработка приглашённых друзей!\n👤 Приглашено: <b>${refCount.rows[0].count} чел.</b>`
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
    'SELECT last_action_time, referrer_id FROM users WHERE id = $1',
    [userId]
  );
  const lastAction = Number(userRes.rows[0]?.last_action_time || 0);
  const referrerId = userRes.rows[0]?.referrer_id || null;
  const now = Date.now();
  const COOLDOWN = 15 * 60 * 1000;

  if (now - lastAction < COOLDOWN) {
    const timeLeft = Math.ceil((COOLDOWN - (now - lastAction)) / 60000);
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

    await pool.query('UPDATE users SET last_action_time = $1 WHERE id = $2', [now, userId]);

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
    `Выбран канал: <b>${target.title}</b>\nСсылка: ${target.link}\n\nСколько GOLD за 1 выполнение? (Минимум <b>${minPrice}</b>):`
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
});

// ==========================================
// МАГАЗИН И КАБИНЕТ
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

bot.hears('👤 Мой кабинет', async (ctx) => {
  await ensureUser(ctx.from.id);
  const balance = await getBalance(ctx.from.id);
  return ctx.replyWithHTML(
    `<b>👤 Твой профиль</b>\n\n🆔 ID: <code>${ctx.from.id}</code>\n💎 Баланс: <code>${balance.toLocaleString()} GOLD</code>\n\nВыбери действие:`,
    Markup.inlineKeyboard([
      [Markup.button.callback('📋 Мои задания', 'my_tasks')],
      [Markup.button.callback('➕ Добавить канал', 'add_target')]
    ])
  );
});

bot.action('add_target', async (ctx) => {
  await ctx.answerCbQuery();
  userStates[ctx.from.id] = { action: 'add_target_link' };
  return ctx.replyWithHTML(
    `Отправь ссылку на канал, который ты хочешь добавить в свой список (например, <code>https://t.me/my_channel</code>).\n\nБот должен быть в нем администратором.`
  );
});

bot.action('my_tasks', async (ctx) => {
  await ctx.answerCbQuery();
  const res = await pool.query(
    'SELECT * FROM tasks WHERE creator_id = $1 ORDER BY id DESC LIMIT 10',
    [ctx.from.id]
  );
  if (res.rows.length === 0) return ctx.replyWithHTML('У тебя пока нет созданных заданий.');

  for (const task of res.rows) {
    const statusEmoji = task.status === 'active' ? '🟢 Активно' : '🔴 Завершено';
    await ctx.replyWithHTML(
      `<b>📋 Задание ID: ${task.id}</b>\n\n🔗 Ссылка: ${task.link}\n💰 Цена: <code>${task.price} GOLD</code>\n📊 Выполнено: ${task.current_completions} из ${task.max_completions}\nСтатус: ${statusEmoji}`,
      Markup.inlineKeyboard([[Markup.button.callback('⚙️ Управлять', `manage_${task.id}`)]])
    );
  }
});

bot.action(/^manage_(\d+)$/, async (ctx) => {
  const taskId = Number(ctx.match[1]);
  const res = await pool.query('SELECT * FROM tasks WHERE id = $1', [taskId]);
  if (res.rows.length === 0) {
    return ctx.answerCbQuery('❌ Задание не найдено.', { show_alert: true });
  }
  const task = res.rows[0];
  if (Number(task.creator_id) !== ctx.from.id && ctx.from.id !== MY_ID) {
    return ctx.answerCbQuery('⛔ Нет доступа к этому заданию.', { show_alert: true });
  }

  await ctx.answerCbQuery();
  return ctx.editMessageText(
    `<b>⚙️ Управление заданием ID: ${task.id}</b>\n\nСсылка: ${task.link}\nЦена: <code>${task.price} GOLD</code>\nВыполнено: ${task.current_completions}/${task.max_completions}`,
    {
      parse_mode: 'HTML',
      ...Markup.inlineKeyboard([
        [Markup.button.callback('❌ Удалить (с возвратом остатка)', `del_${task.id}`)],
        [Markup.button.callback('➕ Добавить выполнения', `add_bal_${task.id}`)],
        [Markup.button.callback('⬅️ Назад', 'my_tasks')]
      ])
    }
  );
});

bot.action(/^del_(\d+)$/, async (ctx) => {
  const taskId = Number(ctx.match[1]);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const res = await client.query('SELECT * FROM tasks WHERE id = $1 FOR UPDATE', [taskId]);
    if (res.rows.length === 0) {
      await client.query('ROLLBACK');
      return ctx.answerCbQuery('❌ Задание уже удалено.', { show_alert: true });
    }
    const task = res.rows[0];
    if (Number(task.creator_id) !== ctx.from.id && ctx.from.id !== MY_ID) {
      await client.query('ROLLBACK');
      return ctx.answerCbQuery('⛔ Нет доступа к этому заданию.', { show_alert: true });
    }

    const remaining = Math.max(0, Number(task.max_completions) - Number(task.current_completions));
    const refund = remaining * Number(task.price);

    await client.query('DELETE FROM tasks WHERE id = $1', [taskId]);
    if (refund > 0) {
      await updatePoints(task.creator_id, refund, client);
      await client.query(
        "INSERT INTO user_history (user_id, action_type, amount) VALUES ($1, 'task_refund', $2)",
        [task.creator_id, refund]
      );
    }

    await client.query('COMMIT');
    await ctx.answerCbQuery('✅ Задание удалено');
    return ctx.editMessageText(
      refund > 0
        ? `Задание удалено. Возвращено <code>${refund.toLocaleString()} GOLD</code>.`
        : 'Задание удалено.',
      { parse_mode: 'HTML' }
    );
  } catch (e) {
    await client.query('ROLLBACK');
    return ctx.answerCbQuery(`⚠️ Ошибка: ${e.message}`, { show_alert: true });
  } finally {
    client.release();
  }
});

bot.action(/^add_bal_(\d+)$/, async (ctx) => {
  const taskId = Number(ctx.match[1]);
  const res = await pool.query('SELECT * FROM tasks WHERE id = $1', [taskId]);
  if (res.rows.length === 0) {
    return ctx.answerCbQuery('❌ Задание не найдено.', { show_alert: true });
  }
  const task = res.rows[0];
  if (Number(task.creator_id) !== ctx.from.id && ctx.from.id !== MY_ID) {
    return ctx.answerCbQuery('⛔ Нет доступа к этому заданию.', { show_alert: true });
  }

  userStates[ctx.from.id] = { action: 'add_balance', taskId };
  await ctx.answerCbQuery();
  return ctx.replyWithHTML(
    `Сколько выполнений добавить к заданию <b>#${taskId}</b>?\nЦена за 1 выполнение: <code>${task.price} GOLD</code>.`
  );
});

// ==========================================
// ОПЛАТА TELEGRAM STARS
// ==========================================
bot.action(/^buy_(.+)$/, async (ctx) => {
  const pack = STAR_PACKAGES[ctx.match[1]];
  if (!pack) return ctx.answerCbQuery('❌ Неизвестный пакет.', { show_alert: true });

  await ctx.answerCbQuery();
  return ctx.replyWithInvoice({
    title: `Пакет ${pack.points.toLocaleString()} GOLD`,
    description: 'Покупка GOLD',
    payload: JSON.stringify({ userId: ctx.from.id, points: pack.points }),
    provider_token: '',
    currency: 'XTR',
    prices: [{ label: `${pack.points} GOLD`, amount: pack.stars }]
  });
});

bot.on('pre_checkout_query', (ctx) => ctx.answerPreCheckoutQuery(true));
bot.on('successful_payment', async (ctx) => {
  const payment = ctx.message.successful_payment;
  const chargeId = payment.telegram_payment_charge_id;
  const payload = JSON.parse(payment.invoice_payload);
  const points = Number(payload.points);
  const userId = Number(payload.userId);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const inserted = await client.query(
      `INSERT INTO processed_payments (charge_id, user_id, points)
       VALUES ($1, $2, $3)
       ON CONFLICT (charge_id) DO NOTHING
       RETURNING charge_id`,
      [chargeId, userId, points]
    );
    if (inserted.rows.length > 0) {
      await updatePoints(userId, points, client);
      await client.query(
        "INSERT INTO user_history (user_id, action_type, amount) VALUES ($1, 'stars_purchase', $2)",
        [userId, points]
      );
    }
    await client.query('COMMIT');
    return ctx.replyWithHTML(`✅ <b>Успешно куплено ${points.toLocaleString()} GOLD!</b>`);
  } catch (e) {
    await client.query('ROLLBACK');
    console.error('Ошибка обработки оплаты:', e);
    return ctx.reply('⚠️ Платёж получен, но произошла ошибка начисления. Напиши в поддержку.');
  } finally {
    client.release();
  }
});

// ==========================================
// ЕДИНЫЙ ОБРАБОТЧИК ТЕКСТА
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

  // 1. Админ: ручная проверка подписки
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
        `Пользователь <code>${targetUserId}</code> в канале ${chatUsername}: <b>${statusText}</b>`
      );
    } catch (e) {
      await ctx.replyWithHTML(`⚠️ Ошибка проверки: <code>${e.message}</code>`);
    }
    delete userStates[userId];
    return;
  }

  // 2. Добавление канала в список сохранённых
  if (state.action === 'add_target_link') {
    const normalized = normalizeLink(messageText);
    const chatUsername = extractChatUsername(normalized);
    if (!chatUsername) return ctx.reply('❌ Отправь корректную публичную ссылку на канал (t.me/username).');

    try {
      const botMember = await ctx.telegram.getChatMember(chatUsername, ctx.botInfo.id);
      if (!['administrator', 'creator'].includes(botMember.status)) {
        return ctx.replyWithHTML(`❌ Бот не админ в канале ${chatUsername}.`);
      }
      const chatInfo = await ctx.telegram.getChat(chatUsername);
      const title = chatInfo.title || chatUsername;
      await pool.query(
        'INSERT INTO targets (owner_id, link, title, type) VALUES ($1, $2, $3, $4)',
        [userId, normalized, title, 'sub']
      );
      delete userStates[userId];
      return ctx.replyWithHTML(
        `✅ Канал <b>${title}</b> добавлен в список! Теперь при создании задания на подписку ты сможешь выбрать его кнопкой.`
      );
    } catch (e) {
      return ctx.replyWithHTML(`❌ Ошибка: <code>${e.message}</code>`);
    }
  }

  // 3. Пополнение выполнений у существующего задания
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
        `UPDATE tasks
         SET max_completions = max_completions + $1,
             status = 'active'
         WHERE id = $2`,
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
      console.error('Ошибка пополнения задания:', e);
      return ctx.reply('⚠️ Ошибка при пополнении задания.');
    } finally {
      client.release();
    }
  }

  // 4. Создание задания: шаг 1 — ссылка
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
            `❌ <b>Ошибка!</b>\nБот не является администратором в канале ${chatUsername}.\n\nДобавь бота в админы канала и попробуй снова.`
          );
        }
      } catch (e) {
        return ctx.replyWithHTML(
          `❌ <b>Ошибка!</b>\nНе удалось проверить канал. Убедись, что ссылка верная и бот добавлен в администраторы.\n\nДетали: <code>${e.message}</code>`
        );
      }
    }

    state.link = normalized;
    return ctx.replyWithHTML(`Сколько GOLD за 1 выполнение? (Минимум <b>${state.minPrice}</b>):`);
  }

  // 5. Создание задания: шаг 2 — цена
  if (state.action === 'creating' && state.link && !state.price) {
    const price = Number(messageText);
    if (!Number.isInteger(price) || price < state.minPrice) {
      return ctx.replyWithHTML(`❌ Введи целое число. Минимум <b>${state.minPrice} GOLD</b>.`);
    }
    state.price = price;
    return ctx.replyWithHTML(`Сколько человек должно выполнить? (Минимум <b>10</b>):`);
  }

  // 6. Создание задания: шаг 3 — количество и списание в транзакции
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

  return next();
});

// ==========================================
// ЗАПУСК
// ==========================================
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