const { Telegraf, Markup } = require('telegraf');
const http = require('http');
const { Pool } = require('pg');

// ==========================================
// ВСТАВЬ СВОИ ДАННЫЕ ЗДЕСЬ:
// ==========================================
const BOT_TOKEN = process.env.BOT_TOKEN || '8366096013:AAH1S1NceTeuIq2rrBXsBN3NKH53paYyrIM';
const TARGET_CHAT_ID = process.env.TARGET_CHAT_ID || '@piarion'; 
const MY_ID = 7083450123; // <-- ВСТАВЬ СЮДА СВОЙ ID В TELEGRAM
// ==========================================

const MIN_PRICES = { sub: 350, views: 50, reactions: 100, bot: 350 };
const bot = new Telegraf(BOT_TOKEN);
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });

const mainMenu = Markup.keyboard([
  ['💰 Заработать', '📢 Рекламировать'],
  ['🎬 Смотреть рекламу', '🛒 Магазин'],
  ['👤 Мой кабинет', '📊 Статистика'],
  ['🔍 ОП (Проверка подписки)', '👥 Рефералы'],
  ['ℹ️ Инструкция']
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

async function initDB() {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id BIGINT PRIMARY KEY, points BIGINT DEFAULT 0, referrer_id BIGINT DEFAULT NULL, last_action_time BIGINT DEFAULT 0, ad_views_count INT DEFAULT 0
      );
      ALTER TABLE users ADD COLUMN IF NOT EXISTS ad_views_count INT DEFAULT 0;
      CREATE TABLE IF NOT EXISTS tasks (
        id SERIAL PRIMARY KEY, creator_id BIGINT, link TEXT, price BIGINT, status TEXT DEFAULT 'active'
      );
      ALTER TABLE tasks ADD COLUMN IF NOT EXISTS type TEXT DEFAULT 'sub';
      ALTER TABLE tasks ADD COLUMN IF NOT EXISTS max_completions BIGINT DEFAULT 10;
      ALTER TABLE tasks ADD COLUMN IF NOT EXISTS current_completions BIGINT DEFAULT 0;
      CREATE TABLE IF NOT EXISTS user_tasks (
        id SERIAL PRIMARY KEY, user_id BIGINT, task_id BIGINT, UNIQUE(user_id, task_id)
      );
      CREATE TABLE IF NOT EXISTS user_history (
        id SERIAL PRIMARY KEY, user_id BIGINT, action_type TEXT, amount BIGINT, created_at TIMESTAMP DEFAULT NOW()
      );
    `);
    console.log('✅ База данных инициализирована!');
  } catch (err) { console.error('❌ Ошибка БД:', err); }
}

// ==========================================
// СТАРТ И РЕФЕРАЛЫ
// ==========================================
bot.start(async (ctx) => {
  const userId = ctx.from.id;
  const payload = ctx.startPayload; 
  const userExists = await pool.query('SELECT id FROM users WHERE id = $1', [userId]);
  
  if (userExists.rows.length === 0) {
    let referrerId = null;
    if (payload && parseInt(payload) !== userId) referrerId = parseInt(payload);
    await pool.query('INSERT INTO users (id, points, referrer_id) VALUES ($1, 0, $2)', [userId, referrerId]);
  }
  const balance = await getBalance(userId);
  ctx.reply(`Привет, ${ctx.from.first_name}!\nТвой баланс: ${balance.toLocaleString()} GOLD.\nВыбери действие 👇`, mainMenu);
});

bot.command('admin', async (ctx) => {
  if (ctx.from.id !== MY_ID) return ctx.reply('У тебя нет прав.');
  await updatePoints(MY_ID, 1000000000);
  ctx.reply('👑 Режим Бога активирован! +1 000 000 000 GOLD.');
});

bot.hears('👥 Рефералы', async (ctx) => {
  const botInfo = await ctx.telegram.getMe();
  const link = `https://t.me/${botInfo.username}?start=${ctx.from.id}`;
  const refCount = await pool.query('SELECT COUNT(*) FROM users WHERE referrer_id = $1', [ctx.from.id]);
  ctx.reply(`👥 Твоя ссылка:\n${link}\n\nЗа друга дают 35 000 GOLD. +10% от его действий!\nПриглашено: ${refCount.rows[0].count} чел.`);
});

// ==========================================
// ЗАРАБОТОК ЗА РЕКЛАМУ (2000 GOLD, КД 15 МИНУТ)
// ==========================================
bot.hears('🎬 Смотреть рекламу', async (ctx) => {
  const userId = ctx.from.id;
  const userRes = await pool.query('SELECT last_action_time FROM users WHERE id = $1', [userId]);
  const lastAction = parseInt(userRes.rows[0].last_action_time);
  const now = Date.now();
  
  // Кулдаун: 15 минут (900 000 миллисекунд)
  const COOLDOWN = 15 * 60 * 1000; 

  if (now - lastAction < COOLDOWN) {
    const timeLeft = Math.ceil((COOLDOWN - (now - lastAction)) / 60000);
    return ctx.reply(`⏳ Следующая реклама будет доступна через ${timeLeft} мин.`);
  }

  await pool.query('UPDATE users SET last_action_time = $1 WHERE id = $2', [now, userId]);
  const msg = await ctx.reply('🎬 Загрузка рекламы... Пожалуйста, подожди 5 секунд.');

  setTimeout(async () => {
    const AD_REWARD = 2000; // <-- Изменено на 2000 GOLD
    await updatePoints(userId, AD_REWARD);
    await pool.query('UPDATE users SET ad_views_count = ad_views_count + 1 WHERE id = $1', [userId]);
    await pool.query("INSERT INTO user_history (user_id, action_type, amount) VALUES ($1, 'ad_view', $2)", [userId, AD_REWARD]);
    
    // Бонус рефереру за просмотр (10%)
    const user = await pool.query("SELECT referrer_id FROM users WHERE id = $1", [userId]);
    if (user.rows[0].referrer_id) {
      const refBonus = Math.floor(AD_REWARD * 0.1);
      await updatePoints(user.rows[0].referrer_id, refBonus);
    }

    await ctx.telegram.editMessageText(
      ctx.chat.id, msg.message_id, null, 
      `✅ Реклама просмотрена! Тебе начислено ${AD_REWARD} GOLD.\nСледующая через 15 минут.`
    );
  }, 5000);
});

bot.action('watch_ad', async (ctx) => {
  await ctx.answerCbQuery();
  await ctx.reply('Нажми кнопку «🎬 Смотреть рекламу» в главном меню!', mainMenu);
});

// ==========================================
// МЕНЮ «ЗАРАБОТАТЬ»
// ==========================================
bot.hears('💰 Заработать', async (ctx) => {
  const subs = await pool.query("SELECT COUNT(*) FROM tasks WHERE status = 'active' AND type = 'sub' AND current_completions < max_completions");
  const views = await pool.query("SELECT COUNT(*) FROM tasks WHERE status = 'active' AND type = 'views' AND current_completions < max_completions");
  const reactions = await pool.query("SELECT COUNT(*) FROM tasks WHERE status = 'active' AND type = 'reactions' AND current_completions < max_completions");
  const bots = await pool.query("SELECT COUNT(*) FROM tasks WHERE status = 'active' AND type = 'bot' AND current_completions < max_completions");

  ctx.reply(`Выбери раздел для заработка:`, Markup.inlineKeyboard([
    [Markup.button.callback(`📢 Подписки · ${subs.rows[0].count}`, 'tasks_sub'), Markup.button.callback(`👁 Просмотры · ${views.rows[0].count}`, 'tasks_views')],
    [Markup.button.callback(`🤖 Боты · ${bots.rows[0].count}`, 'tasks_bot'), Markup.button.callback(`❤️ Реакции · ${reactions.rows[0].count}`, 'tasks_reactions')],
    [Markup.button.callback(`🎬 Смотреть рекламу`, 'watch_ad')]
  ]));
});

bot.action(/^tasks_(\w+)$/, async (ctx) => {
  await ctx.answerCbQuery();
  const type = ctx.match[1];
  const res = await pool.query("SELECT * FROM tasks WHERE status = 'active' AND type = $1 AND current_completions < max_completions LIMIT 10", [type]);
  
  if (res.rows.length === 0) return ctx.reply('😔 В этом разделе пока нет заданий.');
  
  for (const task of res.rows) {
    await ctx.reply(`📋 Задание: ${task.link}\n💰 Награда: ${task.price} GOLD`, Markup.inlineKeyboard([
      [Markup.button.url('🔗 Перейти', task.link)],
      [Markup.button.callback('✅ Проверить', `check_${task.id}`)]
    ]));
  }
});

// ==========================================
// РЕКЛАМИРОВАТЬ
// ==========================================
bot.hears('📢 Рекламировать', async (ctx) => {
  ctx.reply(`Выбери тип задания:`, Markup.inlineKeyboard([
    [Markup.button.callback(`📢 Подписки (от 350)`, 'create_sub')],
    [Markup.button.callback(`👁 Просмотры (от 50)`, 'create_views')],
    [Markup.button.callback(`❤️ Реакции (от 100)`, 'create_reactions')],
    [Markup.button.callback(`🤖 Боты (от 350)`, 'create_bot')]
  ]));
});

bot.action(/^create_(\w+)$/, async (ctx) => {
  const type = ctx.match[1];
  const minPrice = MIN_PRICES[type] || MIN_PRICES.sub;
  userStates[ctx.from.id] = { action: 'creating', type: type, minPrice: minPrice };
  await ctx.answerCbQuery();
  await ctx.reply(`Отправь ссылку на объект (например, https://t.me/my_channel). Минимальная цена: ${minPrice} GOLD.`);
});

// ==========================================
// ВЫПОЛНЕНИЕ (10% РЕФЕРАЛУ)
// ==========================================
bot.action(/^check_(\d+)$/, async (ctx) => {
  const taskId = ctx.match[1];
  const userId = ctx.from.id;
  
  const res = await pool.query("SELECT * FROM tasks WHERE id = $1", [taskId]);
  if (res.rows.length === 0) return ctx.answerCbQuery('Задание не найдено.');
  const task = res.rows[0];

  const doneCheck = await pool.query("SELECT * FROM user_tasks WHERE user_id = $1 AND task_id = $2", [userId, taskId]);
  if (doneCheck.rows.length > 0) return ctx.answerCbQuery('❌ Ты уже выполнял это задание!', { show_alert: true });

  try {
    await updatePoints(userId, task.price);
    await pool.query("UPDATE tasks SET current_completions = current_completions + 1 WHERE id = $1", [taskId]);
    await pool.query("INSERT INTO user_tasks (user_id, task_id) VALUES ($1, $2)", [userId, taskId]);
    await pool.query("INSERT INTO user_history (user_id, action_type, amount) VALUES ($1, 'task', $2)", [userId, task.price]);

    const user = await pool.query("SELECT referrer_id FROM users WHERE id = $1", [userId]);
    if (user.rows[0].referrer_id) {
      const refBonus = Math.floor(task.price * 0.1);
      await updatePoints(user.rows[0].referrer_id, refBonus);
    }

    await ctx.answerCbQuery(`✅ Выполнено! +${task.price} GOLD`);
    await ctx.editMessageReplyMarkup({ inline_keyboard: [] });
  } catch (e) {
    await ctx.answerCbQuery(`⚠️ Ошибка: ${e.message}`, { show_alert: true });
  }
});

// ==========================================
// ОБРАБОТКА ТЕКСТА
// ==========================================
bot.on('text', async (ctx, next) => {
  const text = ctx.message.text;
  const userId = ctx.from.id;
  const state = userStates[userId];
  
  if (state && state.action === 'creating') {
    if (!text.includes('t.me/')) return ctx.reply('❌ Это не ссылка.');
    userStates[userId].link = text;
    return ctx.reply(`Сколько GOLD за 1 выполнение? (Минимум ${state.minPrice}):`);
  }

  if (state && state.link && !state.price) {
    const price = parseInt(text);
    if (isNaN(price) || price < state.minPrice) return ctx.reply(`❌ Минимум ${state.minPrice} GOLD.`);
    userStates[userId].price = price;
    return ctx.reply(`Сколько человек должно выполнить? (Минимум 10):`);
  }

  if (state && state.price && !state.max_comp) {
    const maxComp = parseInt(text);
    if (isNaN(maxComp) || maxComp < 10) return ctx.reply(`❌ Минимум 10 выполнений.`);
    
    const totalCost = state.price * maxComp;
    const balance = await getBalance(userId);
    if (balance < totalCost) return ctx.reply(`❌ Нужно ${totalCost} GOLD, у тебя ${balance}.`);

    await updatePoints(userId, -totalCost);
    await pool.query('INSERT INTO tasks (creator_id, link, price, type, max_completions) VALUES ($1, $2, $3, $4, $5)', [userId, state.link, state.price, state.type, maxComp]);
    
    delete userStates[userId]; 
    return ctx.reply(`✅ Задание создано! Списано ${totalCost} GOLD.`, mainMenu);
  }
  return next(); 
});

// ==========================================
// МАГАЗИН, КАБИНЕТ И СТАТИСТИКА
// ==========================================
bot.hears('🛒 Магазин', async (ctx) => {
  ctx.reply(`Выбери пакет GOLD:`, Markup.inlineKeyboard([
    [Markup.button.callback('🪙 180 000 GOLD = 100 ⭐', 'buy_180k')],
    [Markup.button.callback('🪙 450 000 GOLD = 250 ⭐', 'buy_450k')],
    [Markup.button.callback('🪙 1 350 000 GOLD = 750 ⭐', 'buy_1.35m')],
    [Markup.button.callback('🪙 2 700 000 GOLD = 1499 ⭐', 'buy_2.7m')],
    [Markup.button.callback('🪙 4 500 000 GOLD = 2499 ⭐', 'buy_4.5m')],
  ]));
});

bot.hears('👤 Мой кабинет', async (ctx) => {
  const balance = await getBalance(ctx.from.id);
  ctx.reply(`👤 ID: ${ctx.from.id}\n💳 Баланс: ${balance} GOLD\n\nВыбери действие:`, Markup.inlineKeyboard([[Markup.button.callback('📋 Мои задания', 'my_tasks')]]));
});

bot.action('my_tasks', async (ctx) => {
  await ctx.answerCbQuery();
  const res = await pool.query("SELECT * FROM tasks WHERE creator_id = $1 ORDER BY id DESC LIMIT 5", [ctx.from.id]);
  if (res.rows.length === 0) return ctx.reply('У тебя пока нет созданных заданий.');

  for (const task of res.rows) {
    const statusEmoji = task.status === 'active' ? '🟢 Активно' : '🔴 Завершено';
    await ctx.reply(`📋 Задание ID: ${task.id}\n\n🔗 Ссылка: ${task.link}\n💰 Цена: ${task.price} GOLD\n📊 Выполнено: ${task.current_completions} из ${task.max_completions}\nСтатус: ${statusEmoji}`, Markup.inlineKeyboard([[Markup.button.callback(`⚙️ Управлять`, `manage_${task.id}`)]]));
  }
});

bot.action(/^manage_(\d+)$/, async (ctx) => {
  const taskId = ctx.match[1];
  const res = await pool.query("SELECT * FROM tasks WHERE id = $1", [taskId]);
  const task = res.rows[0];
  await ctx.editMessageText(`⚙️ Управление заданием ID: ${task.id}\n\nСсылка: ${task.link}\nВыполнено: ${task.current_completions}/${task.max_completions}`, Markup.inlineKeyboard([
    [Markup.button.callback('❌ Удалить задание', `del_${task.id}`)],
    [Markup.button.callback('➕ Добавить баланс', `add_bal_${task.id}`)],
    [Markup.button.callback('⬅️ Назад', 'my_tasks')]
  ]));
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
  await ctx.reply(`Сколько выполнений добавить к заданию ${taskId}?`);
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
  ctx.reply(`✅ Успешно куплено ${payload.points.toLocaleString()} GOLD!`);
});

// ==========================================
// ЗАПУСК
// ==========================================
initDB().then(() => {
  bot.launch().then(() => console.log('✅ Бот запущен!'));
  const PORT = process.env.PORT || 3000;
  http.createServer((req, res) => { res.writeHead(200); res.end('Bot is alive!\n'); }).listen(PORT, () => console.log(`✅ Сервер на порту ${PORT}`));
});