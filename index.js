const { Telegraf, Markup } = require('telegraf');
const http = require('http');
const { Pool } = require('pg');

// ==========================================
// НАСТРОЙКИ БОТА
// ==========================================
const BOT_TOKEN = process.env.BOT_TOKEN; 
const MY_ID = 7083450123; 
const BANNER_URL = 'https://i.imgur.com/S45aJeu.jpeg';

// НАСТРОЙКИ РЕКЛАМЫ ADSGRAM
const ADSGRAM_TOKEN = ''; 
const ADSGRAM_BLOCK_ID = '65122'; 

// ССЫЛКИ
const LINK_CHANNEL = 'https://t.me/pi_argold';
const LINK_CHAT = 'https://t.me/piarion';
const LINK_SUPPORT = 'https://t.me/prgoldsup';

if (!BOT_TOKEN) {
  console.error('❌ ОШИБКА: Переменная BOT_TOKEN не найдена!');
  process.exit(1);
}

const MIN_PRICES = { sub: 350, views: 50, reactions: 100, bot: 350 };
const bot = new Telegraf(BOT_TOKEN);
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });

// ==========================================
// КЛАВИАТУРЫ
// ==========================================
const userMenu = Markup.keyboard([
  ['💰 Заработать', '📢 Рекламировать'],
  ['🎬 Смотреть рекламу', '🛒 Магазин'],
  ['👤 Мой кабинет', '📊 Статистика'],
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

async function getBalance(userId) {
  const res = await pool.query('SELECT points FROM users WHERE id = $1', [userId]);
  return res.rows.length ? parseInt(res.rows[0].points) : 0;
}

async function updatePoints(userId, amount) {
  await pool.query(`
    INSERT INTO users (id, points) VALUES ($1, $2)
    ON CONFLICT (id) DO UPDATE SET points = users.points + $2;
  `, [userId, amount]);
}

// ==========================================
// ПРОВЕРКА ОТПИСОК
// ==========================================
async function checkUnsubscribes() {
  console.log('🔄 Проверка отписок...');
  try {
    const res = await pool.query(`
      SELECT ut.id as ut_id, ut.user_id, ut.task_id, t.link, t.price 
      FROM user_tasks ut
      JOIN tasks t ON ut.task_id = t.id
      WHERE ut.completed_at > NOW() - INTERVAL '10 days'
    `);

    for (const row of res.rows) {
      try {
        const chatUsername = '@' + row.link.replace('https://t.me/', '').replace('t.me/', '').split('/')[0];
        const chatMember = await bot.telegram.getChatMember(chatUsername, row.user_id);
        if (['left', 'kicked'].includes(chatMember.status)) {
          await updatePoints(row.user_id, -row.price);
          await pool.query("INSERT INTO user_history (user_id, action_type, amount) VALUES ($1, 'unsubscribe_penalty', $2)", [row.user_id, -row.price]);
          await pool.query("DELETE FROM user_tasks WHERE id = $1", [row.ut_id]);
          await bot.telegram.sendMessage(row.user_id, `⚠️ Вы отписались от канала <a href="${row.link}">${row.link}</a> раньше 10 дней. Списано <b>${row.price} GOLD</b>.`, { parse_mode: 'HTML' });
        }
      } catch (e) {}
    }
  } catch (err) { console.error('Ошибка проверки отписок:', err); }
}

async function initDB() {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id BIGINT PRIMARY KEY, points BIGINT DEFAULT 0, referrer_id BIGINT DEFAULT NULL, last_action_time BIGINT DEFAULT 0, ad_views_count INT DEFAULT 0, welcome_bonus_received BOOLEAN DEFAULT FALSE
      );
      ALTER TABLE users ADD COLUMN IF NOT EXISTS welcome_bonus_received BOOLEAN DEFAULT FALSE;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS ad_views_count INT DEFAULT 0;
      CREATE TABLE IF NOT EXISTS tasks (
        id SERIAL PRIMARY KEY, creator_id BIGINT, link TEXT, price BIGINT, status TEXT DEFAULT 'active'
      );
      ALTER TABLE tasks ADD COLUMN IF NOT EXISTS type TEXT DEFAULT 'sub';
      ALTER TABLE tasks ADD COLUMN IF NOT EXISTS max_completions BIGINT DEFAULT 10;
      ALTER TABLE tasks ADD COLUMN IF NOT EXISTS current_completions BIGINT DEFAULT 0;
      CREATE TABLE IF NOT EXISTS user_tasks (
        id SERIAL PRIMARY KEY, user_id BIGINT, task_id BIGINT, completed_at TIMESTAMP DEFAULT NOW(), UNIQUE(user_id, task_id)
      );
      ALTER TABLE user_tasks ADD COLUMN IF NOT EXISTS completed_at TIMESTAMP DEFAULT NOW();
      CREATE TABLE IF NOT EXISTS user_history (
        id SERIAL PRIMARY KEY, user_id BIGINT, action_type TEXT, amount BIGINT, created_at TIMESTAMP DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS targets (
        id SERIAL PRIMARY KEY, owner_id BIGINT, link TEXT, title TEXT, type TEXT
      );
    `);
    console.log('✅ База данных инициализирована!');
    setInterval(checkUnsubscribes, 24 * 60 * 60 * 1000);
    setTimeout(checkUnsubscribes, 10000);
  } catch (err) { console.error('❌ Ошибка БД:', err); }
}

// ==========================================
// СТАРТ
// ==========================================
bot.start(async (ctx) => {
  const userId = ctx.from.id;
  const payload = ctx.startPayload; 
  const userExists = await pool.query('SELECT id, welcome_bonus_received FROM users WHERE id = $1', [userId]);
  let bonusText = '';

  if (userExists.rows.length === 0) {
    let referrerId = null;
    if (payload && parseInt(payload) !== userId) referrerId = parseInt(payload);
    await pool.query('INSERT INTO users (id, points, referrer_id) VALUES ($1, 0, $2)', [userId, referrerId]);
    const userCount = await pool.query('SELECT COUNT(*) FROM users');
    const totalUsers = parseInt(userCount.rows[0].count);
    if (totalUsers <= 1000) {
      await updatePoints(userId, 50000);
      await pool.query('UPDATE users SET welcome_bonus_received = TRUE WHERE id = $1', [userId]);
      bonusText = `\n🎁 <b>Тебе начислен приветственный бонус: 50 000 GOLD!</b>\n`;
    }
  } else {
    if (!userExists.rows[0].welcome_bonus_received) {
      const userCount = await pool.query('SELECT COUNT(*) FROM users');
      const totalUsers = parseInt(userCount.rows[0].count);
      if (totalUsers <= 1000) {
        await updatePoints(userId, 50000);
        await pool.query('UPDATE users SET welcome_bonus_received = TRUE WHERE id = $1', [userId]);
        bonusText = `\n🎁 <b>Тебе начислен приветственный бонус: 50 000 GOLD!</b>\n`;
      }
    }
  }

  const balance = await getBalance(userId);
  const text = `<b>👋 Привет, ${ctx.from.first_name}!</b>\n\n💎 Твой баланс: <code>${balance.toLocaleString()} GOLD</code>\n${bonusText}\nВыбери действие на клавиатуре ниже 👇`;
  const currentMenu = (userId === MY_ID) ? adminMenu : userMenu;

  try {
    if (BANNER_URL !== 'https://i.imgur.com/YOUR_IMAGE_LINK.jpg') {
      await ctx.replyWithPhoto(BANNER_URL, { caption: text, parse_mode: 'HTML', ...currentMenu });
    } else {
      await ctx.replyWithHTML(text, currentMenu);
    }
  } catch (e) {
    await ctx.replyWithHTML(text, currentMenu);
  }
});

// ==========================================
// РУЧНАЯ ПРОВЕРКА ПОДПИСКИ (АДМИН)
// ==========================================
bot.hears('🔍 ОП (Проверка подписки)', async (ctx) => {
  if (ctx.from.id !== MY_ID) return ctx.reply('Эта функция доступна только администратору.');
  ctx.replyWithHTML(`Отправь мне <b>ссылку на канал</b> и <b>ID пользователя</b> через пробел.\n\nПример: <code>https://t.me/my_channel 123456789</code>`);
  userStates[ctx.from.id] = { action: 'admin_check_sub' };
});

// ==========================================
// ССЫЛКИ И ИНСТРУКЦИЯ
// ==========================================
bot.hears('🔗 Ссылки', async (ctx) => {
  ctx.replyWithHTML(`<b>🔗 Полезные ссылки:</b>\n\nВыбери, что тебе нужно:`, Markup.inlineKeyboard([
    [Markup.button.url('📢 Наш Канал', LINK_CHANNEL)],
    [Markup.button.url('💬 Наш Чат', LINK_CHAT)],
    [Markup.button.url('🆘 Тех. Поддержка', LINK_SUPPORT)]
  ]));
});

bot.hears('ℹ️ Инструкция', async (ctx) => {
  const text = `<b>📚 Инструкция по работе с ботом PR GOLD</b>\n\n` +
               `💎 <b>1. Что такое GOLD?</b>\nGOLD — это внутренняя валюта бота. Она нужна для создания заданий и заработка.\n\n` +
               `💰 <b>2. Как заработать GOLD?</b>\n• Выполняй задания в разделе «Заработать».\n• Смотри рекламу.\n• Приглашай друзей.\n\n` +
               `📢 <b>3. Как создать задание?</b>\nНажми «Рекламировать», выбери тип, отправь ссылку и укажи цену. Бот сам проверит подписку. Убедись, что бот админ в твоем канале!\n\n` +
               `🛒 <b>4. Где купить GOLD?</b>\nВ разделе «Магазин» за Telegram Stars.\n\n` +
               `⚠️ <b>Важно (Правило 10 дней):</b>\nВыполняя задание на подписку, вы обязуетесь оставаться подписанным на канал <b>минимум 10 дней</b>.\nЕсли бот обнаружит, что вы отписались раньше срока, с вашего баланса будет списана сумма награды за это задание.`;
  ctx.replyWithHTML(text);
});

// ==========================================
// СТАТИСТИКА
// ==========================================
bot.hears('📊 Статистика', async (ctx) => {
  const users = await pool.query('SELECT COUNT(*) FROM users');
  const tasksActive = await pool.query("SELECT COUNT(*) FROM tasks WHERE status = 'active'");
  const tasksDone = await pool.query("SELECT COUNT(*) FROM tasks WHERE status = 'done'");
  const totalGOLD = await pool.query("SELECT SUM(points) FROM users");
  const text = `<b>📊 Статистика бота:</b>\n\n` +
               `👤 Всего пользователей: <b>${users.rows[0].count}</b>\n` +
               `📋 Активных заданий: <b>${tasksActive.rows[0].count}</b>\n` +
               `✅ Выполнено заданий: <b>${tasksDone.rows[0].count}</b>\n` +
               `💰 Всего GOLD в системе: <b>${parseInt(totalGOLD.rows[0].sum || 0).toLocaleString()}</b>`;
  ctx.replyWithHTML(text);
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
  ctx.replyWithHTML(`<b>👑 Админ-панель</b>\n\n👥 Юзеров в базе: <b>${totalUsers.rows[0].count}</b>`, adminMenuInline);
});

bot.action('admin_give_money', async (ctx) => {
  if (ctx.from.id !== MY_ID) return ctx.answerCbQuery('Нет прав.');
  await updatePoints(MY_ID, 1000000);
  await ctx.answerCbQuery('✅ Начислено 1 000 000 GOLD');
});

bot.action('admin_check_subs', async (ctx) => {
  if (ctx.from.id !== MY_ID) return ctx.answerCbQuery('Нет прав.');
  await ctx.answerCbQuery('🔄 Проверка запущена...');
  await checkUnsubscribes();
  await ctx.reply('✅ Проверка отписок завершена. Смотрите логи Railway.');
});

bot.action('admin_all_tasks', async (ctx) => {
  if (ctx.from.id !== MY_ID) return ctx.answerCbQuery('Нет прав.');
  const res = await pool.query("SELECT * FROM tasks ORDER BY id DESC LIMIT 5");
  if (res.rows.length === 0) return ctx.reply('Заданий пока нет.');
  let text = '<b>📋 Последние задания:</b>\n\n';
  res.rows.forEach(task => {
    text += `ID: ${task.id} | Тип: ${task.type} | Цена: ${task.price} | Выполнено: ${task.current_completions}/${task.max_completions}\n`;
  });
  ctx.replyWithHTML(text);
});

bot.action('admin_top_users', async (ctx) => {
  if (ctx.from.id !== MY_ID) return ctx.answerCbQuery('Нет прав.');
  const res = await pool.query("SELECT id, points FROM users ORDER BY points DESC LIMIT 5");
  let text = '<b>👥 Топ-5 юзеров по балансу:</b>\n\n';
  res.rows.forEach((user, index) => {
    text += `${index + 1}. ID: <code>${user.id}</code> — <b>${parseInt(user.points).toLocaleString()} GOLD</b>\n`;
  });
  ctx.replyWithHTML(text);
});

// ==========================================
// РЕФЕРАЛЫ
// ==========================================
bot.hears('👥 Рефералы', async (ctx) => {
  const botInfo = await ctx.telegram.getMe();
  const link = `https://t.me/${botInfo.username}?start=${ctx.from.id}`;
  const refCount = await pool.query('SELECT COUNT(*) FROM users WHERE referrer_id = $1', [ctx.from.id]);
  ctx.replyWithHTML(`<b>👥 Твоя реферальная ссылка:</b>\n<code>${link}</code>\n\nЗа друга дают <b>35 000 GOLD</b>. +10% от его действий!\n👤 Приглашено: <b>${refCount.rows[0].count} чел.</b>`);
});

// ==========================================
// РЕКЛАМА
// ==========================================
bot.hears('🎬 Смотреть рекламу', async (ctx) => {
  const userId = ctx.from.id;
  const userRes = await pool.query('SELECT last_action_time FROM users WHERE id = $1', [userId]);
  const lastAction = parseInt(userRes.rows[0].last_action_time);
  const now = Date.now();
  const COOLDOWN = 15 * 60 * 1000; 

  if (now - lastAction < COOLDOWN) {
    const timeLeft = Math.ceil((COOLDOWN - (now - lastAction)) / 60000);
    return ctx.replyWithHTML(`⏳ <b>Подожди!</b> Следующая реклама будет доступна через <b>${timeLeft} мин.</b>`);
  }

  try {
    const response = await fetch(`https://api.adsgram.ai/advbot?tgid=${userId}&blockid=${ADSGRAM_BLOCK_ID}&language=ru&token=${ADSGRAM_TOKEN}`);
    const data = await response.json();
    if (!data || !data.text_html) return ctx.reply('😔 Сейчас нет доступной рекламы. Попробуй позже!');

    await pool.query('UPDATE users SET last_action_time = $1 WHERE id = $2', [now, userId]);

    const keyboard = Markup.inlineKeyboard([
      [Markup.button.url(data.button_name || 'Перейти', data.click_url)],
      [Markup.button.url(data.button_reward_name || 'Получить награду', data.reward_url)]
    ]);

    if (data.image_url) {
      await ctx.replyWithPhoto(data.image_url, { caption: data.text_html, parse_mode: 'HTML', protect_content: true, ...keyboard });
    } else {
      await ctx.replyWithHTML(data.text_html, { protect_content: true, ...keyboard });
    }

    const AD_REWARD = 2000;
    await updatePoints(userId, AD_REWARD);
    await pool.query('UPDATE users SET ad_views_count = ad_views_count + 1 WHERE id = $1', [userId]);
    await pool.query("INSERT INTO user_history (user_id, action_type, amount) VALUES ($1, 'ad_view', $2)", [userId, AD_REWARD]);
    
    const user = await pool.query("SELECT referrer_id FROM users WHERE id = $1", [userId]);
    if (user.rows[0].referrer_id) await updatePoints(user.rows[0].referrer_id, Math.floor(AD_REWARD * 0.1));

    await ctx.replyWithHTML(`✅ <b>Реклама просмотрена!</b>\nТебе начислено <code>${AD_REWARD} GOLD</code>.\nСледующая через 15 минут.`);
  } catch (error) {
    await ctx.reply('⚠️ Ошибка при загрузке рекламы. Попробуй позже.');
  }
});

// ==========================================
// ЗАРАБОТАТЬ
// ==========================================
bot.hears('💰 Заработать', async (ctx) => {
  const subs = await pool.query("SELECT COUNT(*) FROM tasks WHERE status = 'active' AND type = 'sub' AND current_completions < max_completions");
  const views = await pool.query("SELECT COUNT(*) FROM tasks WHERE status = 'active' AND type = 'views' AND current_completions < max_completions");
  const reactions = await pool.query("SELECT COUNT(*) FROM tasks WHERE status = 'active' AND type = 'reactions' AND current_completions < max_completions");
  const bots = await pool.query("SELECT COUNT(*) FROM tasks WHERE status = 'active' AND type = 'bot' AND current_completions < max_completions");

  ctx.replyWithHTML(`<b>💎 Выбери раздел для заработка:</b>`, Markup.inlineKeyboard([
    [Markup.button.callback(`📢 Подписки · ${subs.rows[0].count}`, 'tasks_sub'), Markup.button.callback(`👁 Просмотры · ${views.rows[0].count}`, 'tasks_views')],
    [Markup.button.callback(`🤖 Боты · ${bots.rows[0].count}`, 'tasks_bot'), Markup.button.callback(`❤️ Реакции · ${reactions.rows[0].count}`, 'tasks_reactions')],
    [Markup.button.callback(`🎬 Смотреть рекламу`, 'watch_ad')]
  ]));
});

async function showTasksList(ctx, type, page = 0) {
  const limit = 10; 
  const offset = page * limit;

  const res = await pool.query(
    "SELECT * FROM tasks WHERE status = 'active' AND type = $1 AND current_completions < max_completions LIMIT $2 OFFSET $3",
    [type, limit, offset]
  );
  const totalRes = await pool.query("SELECT COUNT(*) FROM tasks WHERE status = 'active' AND type = $1 AND current_completions < max_completions", [type]);
  const totalTasks = parseInt(totalRes.rows[0].count);
  const totalPages = Math.ceil(totalTasks / limit);

  if (res.rows.length === 0) return ctx.replyWithHTML('😔 <b>В этом разделе пока нет заданий.</b>');

  const buttons = [];
  res.rows.forEach(task => {
    buttons.push([
      Markup.button.url(`💲 +${task.price} | Подписаться`, task.link),
      Markup.button.callback(`🔄 Проверить`, `check_${task.id}`)
    ]);
  });

  if (totalPages > 1) {
    const paginationRow = [];
    if (page > 0) paginationRow.push(Markup.button.callback('⬅️', `page_${type}_${page - 1}`));
    paginationRow.push(Markup.button.callback(`${page + 1} / ${totalPages}`, 'ignore'));
    if (page < totalPages - 1) paginationRow.push(Markup.button.callback('➡️', `page_${type}_${page + 1}`));
    buttons.push(paginationRow);
  }

  const text = `📋 <b>Доступные задания (${totalTasks}):</b>\nВыбери задание, подпишись и нажми «Проверить»:`;

  if (ctx.callbackQuery) {
    await ctx.editMessageText(text, { parse_mode: 'HTML', ...Markup.inlineKeyboard(buttons) });
  } else {
    await ctx.replyWithHTML(text, Markup.inlineKeyboard(buttons));
  }
}

bot.action(/^tasks_(\w+)$/, async (ctx) => {
  await ctx.answerCbQuery();
  const type = ctx.match[1];
  await showTasksList(ctx, type, 0);
});

bot.action(/^page_(\w+)_(\d+)$/, async (ctx) => {
  await ctx.answerCbQuery();
  const type = ctx.match[1];
  const page = parseInt(ctx.match[2]);
  await showTasksList(ctx, type, page);
});

bot.action('ignore', (ctx) => ctx.answerCbQuery());

// ==========================================
// РЕКЛАМИРОВАТЬ
// ==========================================
bot.hears('📢 Рекламировать', async (ctx) => {
  ctx.replyWithHTML(`<b>📢 Выбери тип задания:</b>`, Markup.inlineKeyboard([
    [Markup.button.callback(`📢 Подписки (от 350 GOLD)`, 'create_sub')],
    [Markup.button.callback(`👁 Просмотры (от 50 GOLD)`, 'create_views')],
    [Markup.button.callback(`❤️ Реакции (от 100 GOLD)`, 'create_reactions')],
    [Markup.button.callback(`🤖 Боты (от 350 GOLD)`, 'create_bot')]
  ]));
});

bot.action(/^create_(\w+)$/, async (ctx) => {
  const type = ctx.match[1];
  const minPrice = MIN_PRICES[type] || MIN_PRICES.sub;
  userStates[ctx.from.id] = { action: 'creating', type: type, minPrice: minPrice };
  await ctx.answerCbQuery();
  await ctx.replyWithHTML(`Отправь ссылку на объект (например, <code>https://t.me/my_channel</code>).\nМинимальная цена: <b>${minPrice} GOLD</b>.`);
});

// ==========================================
// ПРОВЕРКА ПОДПИСКИ
// ==========================================
bot.action(/^check_(\d+)$/, async (ctx) => {
  const taskId = ctx.match[1];
  const userId = ctx.from.id;
  
  const res = await pool.query("SELECT * FROM tasks WHERE id = $1", [taskId]);
  if (res.rows.length === 0) return ctx.answerCbQuery('Задание не найдено.');
  const task = res.rows[0];

  const doneCheck = await pool.query("SELECT * FROM user_tasks WHERE user_id = $1 AND task_id = $2", [userId, taskId]);
  if (doneCheck.rows.length > 0) return ctx.answerCbQuery('❌ Ты уже выполнял это задание!', { show_alert: true });

  if (task.type === 'sub' || task.type === 'bot') {
    try {
      const chatUsername = '@' + task.link.replace('https://t.me/', '').replace('t.me/', '').split('/')[0];
      const chatMember = await ctx.telegram.getChatMember(chatUsername, userId);
      if (!['member', 'administrator', 'creator'].includes(chatMember.status)) {
        return ctx.answerCbQuery('❌ Ты не подписан на этот канал/бота!', { show_alert: true });
      }
    } catch (e) {
      return ctx.answerCbQuery(`⚠️ Ошибка проверки. Бот админ в канале? (${e.message})`, { show_alert: true });
    }
  }

  try {
    await updatePoints(userId, task.price);
    await pool.query("UPDATE tasks SET current_completions = current_completions + 1 WHERE id = $1", [taskId]);
    await pool.query("INSERT INTO user_tasks (user_id, task_id) VALUES ($1, $2)", [userId, taskId]);
    await pool.query("INSERT INTO user_history (user_id, action_type, amount) VALUES ($1, 'task', $2)", [userId, task.price]);

    const user = await pool.query("SELECT referrer_id FROM users WHERE id = $1", [userId]);
    if (user.rows[0].referrer_id) await updatePoints(user.rows[0].referrer_id, Math.floor(task.price * 0.1));

    await ctx.answerCbQuery(`✅ Выполнено! +${task.price} GOLD`);
    await ctx.editMessageReplyMarkup({ inline_keyboard: [] });
  } catch (e) {
    await ctx.answerCbQuery(`⚠️ Ошибка начисления: ${e.message}`, { show_alert: true });
  }
});

// ==========================================
// ОБРАБОТКА ТЕКСТА (С ВЫБОРОМ ИЗ СПИСКА ДЛЯ АДМИНА)
// ==========================================
bot.on('text', async (ctx, next) => {
  const messageText = ctx.message.text; 
  const userId = ctx.from.id;
  const state = userStates[userId];

  const menuButtons = ['💰 Заработать', '📢 Рекламировать', '🎬 Смотреть рекламу', '🛒 Магазин', '👤 Мой кабинет', '📊 Статистика', '🔍 ОП (Проверка подписки)', '👥 Рефералы', '🔗 Ссылки', 'ℹ️ Инструкция'];
  if (menuButtons.includes(messageText)) {
    delete userStates[userId];
    return next();
  }

  if (state && state.action === 'admin_check_sub') {
    const parts = messageText.split(' ');
    if (parts.length !== 2) return ctx.reply('❌ Неверный формат. Отправь ссылку и ID через пробел.');
    const [link, targetUserId] = parts;
    try {
      const chatUsername = '@' + link.replace('https://t.me/', '').replace('t.me/', '').split('/')[0];
      const chatMember = await ctx.telegram.getChatMember(chatUsername, parseInt(targetUserId));
      let statusText = 'не подписан ❌';
      if (['member', 'administrator', 'creator'].includes(chatMember.status)) statusText = 'подписан ✅';
      await ctx.replyWithHTML(`Пользователь <code>${targetUserId}</code> в канале ${link}: <b>${statusText}</b>`);
    } catch (e) {
      await ctx.replyWithHTML(`⚠️ Ошибка проверки: <code>${e.message}</code>`);
    }
    delete userStates[userId];
    return;
  }

  // Если админ нажал "выбрать из списка" (для тестового наполнения)
  if (state && state.action === 'choose_from_list') {
    const targetId = parseInt(messageText);
    const targetRes = await pool.query('SELECT * FROM targets WHERE id = $1 AND owner_id = $2', [targetId, userId]);
    if (targetRes.rows.length === 0) return ctx.reply('❌ Канал не найден.');
    const target = targetRes.rows[0];
    userStates[userId] = { action: 'creating', type: target.type, minPrice: MIN_PRICES[target.type], link: target.link };
    return ctx.replyWithHTML(`Выбран канал: ${target.title}\nСсылка: ${target.link}\n\nСколько GOLD за 1 выполнение? (Минимум <b>${MIN_PRICES[target.type]}</b>):`);
  }

  if (state && state.link && !state.price) {
    const price = parseInt(messageText);
    if (isNaN(price) || price < state.minPrice) return ctx.replyWithHTML(`❌ Минимум ${state.minPrice} GOLD.`);
    userStates[userId].price = price;
    return ctx.replyWithHTML(`Сколько человек должно выполнить? (Минимум <b>10</b>):`);
  }

  if (state && state.price && !state.max_comp) {
    const maxComp = parseInt(messageText);
    if (isNaN(maxComp) || maxComp < 10) return ctx.replyWithHTML(`❌ Минимум 10 выполнений.`);
    const totalCost = state.price * maxComp;
    const balance = await getBalance(userId);
    if (balance < totalCost) return ctx.replyWithHTML(`❌ Нужно <b>${totalCost} GOLD</b>, у тебя ${balance}.`);

    await updatePoints(userId, -totalCost);
    await pool.query('INSERT INTO tasks (creator_id, link, price, type, max_completions) VALUES ($1, $2, $3, $4, $5)', [userId, state.link, state.price, state.type, maxComp]);
    delete userStates[userId]; 
    return ctx.replyWithHTML(`✅ <b>Задание создано!</b>\nСписано <code>${totalCost} GOLD</code>.`, (userId === MY_ID) ? adminMenu : userMenu);
  }

  if (state && state.action === 'creating') {
    if (!messageText.includes('t.me/')) return ctx.replyWithHTML('❌ Это не ссылка.');
    
    if (userId !== MY_ID) {
      const chatUsername = '@' + messageText.replace('https://t.me/', '').replace('t.me/', '').split('/')[0];
      try {
        const botMember = await ctx.telegram.getChatMember(chatUsername, ctx.botInfo.id);
        if (!['administrator', 'creator'].includes(botMember.status)) {
          return ctx.replyWithHTML(`❌ <b>Ошибка!</b>\nБот не является администратором в канале ${chatUsername}.\n\nЧтобы создать задание, добавь бота в админы канала!`);
        }
      } catch (e) {
        return ctx.replyWithHTML(`❌ <b>Ошибка!</b>\nНе удалось проверить канал. Убедись, что ссылка верная и бот добавлен в администраторы.\n\nДетали: <code>${e.message}</code>`);
      }
    }
    
    userStates[userId].link = messageText;
    return ctx.replyWithHTML(`Сколько GOLD за 1 выполнение? (Минимум <b>${state.minPrice}</b>):`);
  }
  
  return next(); 
});

// ==========================================
// МАГАЗИН И КАБИНЕТ
// ==========================================
bot.hears('🛒 Магазин', async (ctx) => {
  ctx.replyWithHTML(`<b>🛒 Выбери пакет GOLD:</b>`, Markup.inlineKeyboard([
    [Markup.button.callback('🪙 180 000 GOLD = 100 ⭐', 'buy_180k')],
    [Markup.button.callback('🪙 450 000 GOLD = 250 ⭐', 'buy_450k')],
    [Markup.button.callback('🪙 1 350 000 GOLD = 750 ⭐', 'buy_1.35m')],
    [Markup.button.callback('🪙 2 700 000 GOLD = 1499 ⭐', 'buy_2.7m')],
    [Markup.button.callback('🪙 4 500 000 GOLD = 2499 ⭐', 'buy_4.5m')],
  ]));
});

bot.hears('👤 Мой кабинет', async (ctx) => {
  const balance = await getBalance(ctx.from.id);
  ctx.replyWithHTML(`<b>👤 Твой профиль</b>\n\n🆔 ID: <code>${ctx.from.id}</code>\n💎 Баланс: <code>${balance} GOLD</code>\n\nВыбери действие:`, Markup.inlineKeyboard([
    [Markup.button.callback('📋 Мои задания', 'my_tasks')],
    [Markup.button.callback('➕ Добавить канал', 'add_target')]
  ]));
});

// ДОБАВЛЕНИЕ КАНАЛА В СПИСОК
bot.action('add_target', async (ctx) => {
  await ctx.answerCbQuery();
  ctx.replyWithHTML(`Отправь ссылку на канал, который ты хочешь добавить в свой список (например, <code>https://t.me/my_channel</code>).\n\nБот должен быть в нем администратором.`);
  userStates[ctx.from.id] = { action: 'add_target_link' };
});

bot.on('text', async (ctx, next) => {
  const userId = ctx.from.id;
  const state = userStates[userId];
  if (state && state.action === 'add_target_link') {
    const link = ctx.message.text;
    if (!link.includes('t.me/')) return ctx.reply('❌ Это не ссылка.');
    const chatUsername = '@' + link.replace('https://t.me/', '').replace('t.me/', '').split('/')[0];
    try {
      const botMember = await ctx.telegram.getChatMember(chatUsername, ctx.botInfo.id);
      if (!['administrator', 'creator'].includes(botMember.status)) {
        return ctx.replyWithHTML(`❌ Бот не админ в канале ${chatUsername}.`);
      }
      const chatInfo = await ctx.telegram.getChat(chatUsername);
      const title = chatInfo.title || chatUsername;
      await pool.query('INSERT INTO targets (owner_id, link, title, type) VALUES ($1, $2, $3, $4)', [userId, link, title, 'sub']);
      delete userStates[userId];
      return ctx.replyWithHTML(`✅ Канал <b>${title}</b> добавлен в список! Теперь при создании задания ты сможешь выбрать его.`);
    } catch (e) {
      return ctx.replyWithHTML(`❌ Ошибка: ${e.message}`);
    }
  }
  return next();
});

bot.action('my_tasks', async (ctx) => {
  await ctx.answerCbQuery();
  const res = await pool.query("SELECT * FROM tasks WHERE creator_id = $1 ORDER BY id DESC LIMIT 5", [ctx.from.id]);
  if (res.rows.length === 0) return ctx.replyWithHTML('У тебя пока нет созданных заданий.');
  for (const task of res.rows) {
    const statusEmoji = task.status === 'active' ? '🟢 Активно' : '🔴 Завершено';
    await ctx.replyWithHTML(`<b>📋 Задание ID: ${task.id}</b>\n\n🔗 Ссылка: ${task.link}\n💰 Цена: <code>${task.price} GOLD</code>\n📊 Выполнено: ${task.current_completions} из ${task.max_completions}\nСтатус: ${statusEmoji}`, Markup.inlineKeyboard([[Markup.button.callback(`⚙️ Управлять`, `manage_${task.id}`)]]));
  }
});

bot.action(/^manage_(\d+)$/, async (ctx) => {
  const taskId = ctx.match[1];
  const res = await pool.query("SELECT * FROM tasks WHERE id = $1", [taskId]);
  const task = res.rows[0];
  await ctx.editMessageText(`<b>⚙️ Управление заданием ID: ${task.id}</b>\n\nСсылка: ${task.link}\nВыполнено: ${task.current_completions}/${task.max_completions}`, { parse_mode: 'HTML', ...Markup.inlineKeyboard([
    [Markup.button.callback('❌ Удалить задание', `del_${task.id}`)],
    [Markup.button.callback('➕ Добавить баланс', `add_bal_${task.id}`)],
    [Markup.button.callback('⬅️ Назад', 'my_tasks')]
  ])});
});

bot.action(/^del_(\d+)$/, async (ctx) => {
  await pool.query("DELETE FROM tasks WHERE id = $1", [ctx.match[1]]);
  await ctx.answerCbQuery('✅ Задание удалено');
  await ctx.editMessageText('Задание удалено.');
});

bot.action(/^add_bal_(\d+)$/, async (ctx) => {
  const taskId = ctx.match[1];
  userStates[ctx.from.id] = { action: 'add_balance', taskId };
  await ctx.answerCbQuery();
  await ctx.replyWithHTML(`Сколько выполнений добавить к заданию ${taskId}?`);
});

bot.action(/^buy_(.+)$/, async (ctx) => {
  const pack = ctx.match[1];
  let points = 0, stars = 0;
  if (pack === '180k') { points = 180000; stars = 100; }
  if (pack === '450k') { points = 450000; stars = 250; }
  if (pack === '1.35m') { points = 1350000; stars = 750; }
  if (pack === '2.7m') { points = 2700000; stars = 1499; }
  if (pack === '4.5m') { points = 4500000; stars = 2499; }

  await ctx.replyWithInvoice({
    title: `Пакет ${points.toLocaleString()} GOLD`,
    description: `Покупка GOLD`, payload: JSON.stringify({ userId: ctx.from.id, points }),
    provider_token: '', currency: 'XTR', prices: [{ label: `${points} GOLD`, amount: stars }],
  });
});

bot.on('pre_checkout_query', (ctx) => ctx.answerPreCheckoutQuery(true));
bot.on('successful_payment', async (ctx) => {
  const payload = JSON.parse(ctx.message.successful_payment.invoice_payload);
  await updatePoints(payload.userId, payload.points);
  ctx.replyWithHTML(`✅ <b>Успешно куплено ${payload.points.toLocaleString()} GOLD!</b>`);
});

// ==========================================
// ЗАПУСК
// ==========================================
initDB().then(() => {
  bot.launch().then(() => console.log('✅ Бот запущен!'));
  const PORT = process.env.PORT || 3000;
  http.createServer((req, res) => { res.writeHead(200); res.end('Bot is alive!\n'); }).listen(PORT, () => console.log(`✅ Сервер на порту ${PORT}`));
});