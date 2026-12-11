const { Telegraf, Markup } = require('telegraf');
const http = require('http');
const { Pool } = require('pg');

const BOT_TOKEN = process.env.BOT_TOKEN || '8366096013:AAFHls0bHTZLvoQEkzX5YtBD7Vb9w_BpTfI';
const TARGET_CHAT_ID = process.env.TARGET_CHAT_ID || '@piarion';
const MIN_PRICE = 350; 
const MIN_COMPLETIONS = 10;

const bot = new Telegraf(BOT_TOKEN);

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }
});

const mainMenu = Markup.keyboard([
  ['💰 Заработать', '📢 Рекламировать'],
  ['🛒 Магазин', '👤 Мой кабинет'],
  ['🔍 ОП (Проверка подписки)', '📊 Статистика'],
  ['ℹ️ Инструкция', '👥 Рефералы']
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
// ИНИЦИАЛИЗАЦИЯ БАЗЫ ДАННЫХ
// ==========================================
async function initDB() {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id BIGINT PRIMARY KEY, 
        points BIGINT DEFAULT 0, 
        referrer_id BIGINT DEFAULT NULL, 
        last_action_time BIGINT DEFAULT 0
      );
      ALTER TABLE users ADD COLUMN IF NOT EXISTS referrer_id BIGINT DEFAULT NULL;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS last_action_time BIGINT DEFAULT 0;
      
      CREATE TABLE IF NOT EXISTS tasks (
        id SERIAL PRIMARY KEY, 
        creator_id BIGINT, 
        link TEXT, 
        price BIGINT, 
        status TEXT DEFAULT 'active'
      );
      ALTER TABLE tasks ADD COLUMN IF NOT EXISTS max_completions BIGINT DEFAULT 10;
      ALTER TABLE tasks ADD COLUMN IF NOT EXISTS current_completions BIGINT DEFAULT 0;
      
      CREATE TABLE IF NOT EXISTS user_tasks (
        id SERIAL PRIMARY KEY, 
        user_id BIGINT, 
        task_id BIGINT, 
        UNIQUE(user_id, task_id)
      );
    `);
    console.log('✅ База данных успешно инициализирована!');
  } catch (err) {
    console.error('❌ Ошибка инициализации БД:', err);
  }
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
    if (payload && parseInt(payload) !== userId) {
      referrerId = parseInt(payload);
      await updatePoints(referrerId, 500); 
    }
    await pool.query('INSERT INTO users (id, points, referrer_id) VALUES ($1, 0, $2)', [userId, referrerId]);
  }

  const balance = await getBalance(userId);
  ctx.reply(`Привет, ${ctx.from.first_name}!\nТвой баланс: ${balance.toLocaleString()} GOLD.\nВыбери действие 👇`, mainMenu);
});

bot.command('admin', async (ctx) => {
  const MY_ID = 7083450123; // <-- ВСТАВЬ СЮДА СВОЙ ID
  if (ctx.from.id !== MY_ID) return ctx.reply('У тебя нет прав.');
  await updatePoints(MY_ID, 1000000000);
  ctx.reply('👑 Режим Бога активирован! +1 000 000 000 GOLD.');
});

// ==========================================
// РЕФЕРАЛЫ И СТАТИСТИКА
// ==========================================
bot.hears('👥 Рефералы', async (ctx) => {
  const botInfo = await ctx.telegram.getMe();
  const link = `https://t.me/${botInfo.username}?start=${ctx.from.id}`;
  const refCount = await pool.query('SELECT COUNT(*) FROM users WHERE referrer_id = $1', [ctx.from.id]);
  ctx.reply(`👥 Твоя реферальная ссылка:\n${link}\n\nЗа каждого друга ты получаешь 500 GOLD!\nТы уже пригласил: ${refCount.rows[0].count} чел.`);
});

bot.hears('📊 Статистика', async (ctx) => {
  const usersCount = await pool.query('SELECT COUNT(*) FROM users');
  const tasksActive = await pool.query("SELECT COUNT(*) FROM tasks WHERE status = 'active'");
  const tasksDone = await pool.query("SELECT COUNT(*) FROM tasks WHERE status = 'done'");
  ctx.reply(`📊 Глобальная статистика:\n\n👤 Пользователей: ${usersCount.rows[0].count}\n📋 Активных заданий: ${tasksActive.rows[0].count}\n✅ Завершено заданий: ${tasksDone.rows[0].count}`);
});

// ==========================================
// РЕКЛАМИРОВАТЬ (Создание задания)
// ==========================================
bot.hears('📢 Рекламировать', async (ctx) => {
  const balance = await getBalance(ctx.from.id);
  const minCost = MIN_PRICE * MIN_COMPLETIONS;
  
  if (balance < minCost) {
    return ctx.reply(`❌ У тебя мало GOLD. Для создания задания на ${MIN_COMPLETIONS} чел. нужно минимум ${minCost.toLocaleString()} GOLD. Купи их в магазине.`);
  }
  
  userStates[ctx.from.id] = 'waiting_for_link';
  ctx.reply('Шаг 1/3. Отправь ссылку на свой канал/чат (например, https://t.me/my_channel). Бот должен быть админом там!');
});

bot.on('text', async (ctx, next) => {
  const text = ctx.message.text;
  const userId = ctx.from.id;
  const state = userStates[userId];

  const menuButtons = ['💰 Заработать', '📢 Рекламировать', '🛒 Магазин', '👤 Мой кабинет', '🔍 ОП (Проверка подписки)', '📊 Статистика', 'ℹ️ Инструкция', '👥 Рефералы'];
  if (menuButtons.includes(text)) {
    delete userStates[userId]; 
    return next(); 
  }

  if (state && state.action === 'add_balance') {
    const addCount = parseInt(text);
    if (isNaN(addCount) || addCount <= 0) return ctx.reply('❌ Введи нормальное число.');
    
    const taskRes = await pool.query("SELECT price FROM tasks WHERE id = $1", [state.taskId]);
    const task = taskRes.rows[0];
    const totalCost = task.price * addCount;
    
    const balance = await getBalance(userId);
    if (balance < totalCost) return ctx.reply(`❌ Недостаточно GOLD. Нужно ${totalCost.toLocaleString()}.`);
    
    await updatePoints(userId, -totalCost);
    await pool.query("UPDATE tasks SET max_completions = max_completions + $1 WHERE id = $2", [addCount, state.taskId]);
    
    delete userStates[userId];
    return ctx.reply(`✅ Баланс задания пополнен на ${addCount} выполнений!`, mainMenu);
  }

  if (state === 'waiting_for_link') {
    if (!text.includes('t.me/')) return ctx.reply('❌ Это не ссылка Telegram.');
    userStates[userId] = { link: text }; 
    return ctx.reply(`Шаг 2/3. Сколько GOLD ты готов платить за 1 подписку? (Минимум ${MIN_PRICE}):`);
  }

  if (state && state.link && !state.price) {
    const price = parseInt(text);
    if (isNaN(price) || price < MIN_PRICE) return ctx.reply(`❌ Цена не меньше ${MIN_PRICE}.`);
    userStates[userId].price = price;
    return ctx.reply(`Шаг 3/3. Сколько человек должно выполнить задание? (Минимум ${MIN_COMPLETIONS}):`);
  }

  if (state && state.price && !state.max_comp) {
    const maxComp = parseInt(text);
    if (isNaN(maxComp) || maxComp < MIN_COMPLETIONS) return ctx.reply(`❌ Выполнений не меньше ${MIN_COMPLETIONS}.`);
    
    const totalCost = state.price * maxComp;
    const userBalance = await getBalance(userId);
    
    if (userBalance < totalCost) {
      delete userStates[userId];
      return ctx.reply(`❌ Недостаточно GOLD! Нужно ${totalCost.toLocaleString()}, у тебя ${userBalance.toLocaleString()}.`);
    }

    await updatePoints(userId, -totalCost);
    await pool.query('INSERT INTO tasks (creator_id, link, price, max_completions) VALUES ($1, $2, $3, $4)', [userId, state.link, state.price, maxComp]);
    
    delete userStates[userId]; 
    return ctx.reply(`✅ Задание создано!\nЦена: ${state.price} GOLD.\nЛимит: ${maxComp} чел.\nСписано: ${totalCost.toLocaleString()} GOLD.`, mainMenu);
  }

  return next(); 
});

// ==========================================
// ЗАРАБОТАТЬ
// ==========================================
bot.hears('💰 Заработать', async (ctx) => await showTasksPage(ctx, 0));

async function showTasksPage(ctx, page) {
  const limit = 10; 
  const offset = page * limit;

  const res = await pool.query(
    "SELECT * FROM tasks WHERE status = 'active' AND current_completions < max_completions LIMIT $1 OFFSET $2",
    [limit, offset]
  );
  const totalRes = await pool.query("SELECT COUNT(*) FROM tasks WHERE status = 'active' AND current_completions < max_completions");
  const totalTasks = parseInt(totalRes.rows[0].count);
  const totalPages = Math.ceil(totalTasks / limit);

  if (res.rows.length === 0) return ctx.reply('😔 Пока нет доступных заданий. Заходи позже!');

  const buttons = [];
  res.rows.forEach(task => {
    buttons.push([
      Markup.button.url(`💲 +${task.price} | Подписаться`, task.link),
      Markup.button.callback('🔄 Проверить', `check_${task.id}`)
    ]);
  });

  if (totalPages > 1) {
    const paginationRow = [];
    if (page > 0) paginationRow.push(Markup.button.callback('⬅️', `page_${page - 1}`));
    paginationRow.push(Markup.button.callback(`${page + 1}`, 'ignore'));
    if (page < totalPages - 1) paginationRow.push(Markup.button.callback('➡️', `page_${page + 1}`));
    buttons.push(paginationRow);
  }

  const text = `📋 Доступные задания (${totalTasks}):\nПодпишись и нажми «Проверить»:`;
  
  if (ctx.callbackQuery) {
    await ctx.editMessageText(text, Markup.inlineKeyboard(buttons));
  } else {
    await ctx.reply(text, Markup.inlineKeyboard(buttons));
  }
}

bot.action(/^page_(\d+)$/, async (ctx) => {
  await ctx.answerCbQuery();
  await showTasksPage(ctx, parseInt(ctx.match[1]));
});
bot.action('ignore', (ctx) => ctx.answerCbQuery());

bot.action(/^check_(\d+)$/, async (ctx) => {
  const taskId = ctx.match[1];
  const userId = ctx.from.id;
  
  const userExists = await pool.query('SELECT last_action_time FROM users WHERE id = $1', [userId]);
  if (userExists.rows.length === 0) {
    return ctx.answerCbQuery('❌ Сначала напиши /start в боте!', { show_alert: true });
  }

  const now = Date.now();
  const lastAction = parseInt(userExists.rows[0].last_action_time);
  if (now - lastAction < 5000) {
    return ctx.answerCbQuery('⏳ Подожди 5 секунд перед следующей проверкой!', { show_alert: true });
  }

  if (!ctx.from.username && !ctx.from.first_name) {
    return ctx.answerCbQuery('❌ У твоего профиля нет имени или юзернейма. Действие заблокировано.', { show_alert: true });
  }

  await pool.query('UPDATE users SET last_action_time = $1 WHERE id = $2', [now, userId]);

  const res = await pool.query("SELECT * FROM tasks WHERE id = $1", [taskId]);
  if (res.rows.length === 0) return ctx.answerCbQuery('Задание не найдено.');
  const task = res.rows[0];

  const doneCheck = await pool.query("SELECT * FROM user_tasks WHERE user_id = $1 AND task_id = $2", [userId, taskId]);
  if (doneCheck.rows.length > 0) return ctx.answerCbQuery('❌ Ты уже выполнял это задание!', { show_alert: true });

  try {
    const chatUsername = '@' + task.link.replace('https://t.me/', '').replace('t.me/', '').split('/')[0];
    const chatMember = await ctx.telegram.getChatMember(chatUsername, userId);
    
    if (['member', 'administrator', 'creator'].includes(chatMember.status)) {
      await updatePoints(userId, task.price);
      await pool.query("UPDATE tasks SET current_completions = current_completions + 1 WHERE id = $1", [taskId]);
      await pool.query("INSERT INTO user_tasks (user_id, task_id) VALUES ($1, $2)", [userId, taskId]);

      if (task.current_completions + 1 >= task.max_completions) {
        await pool.query("UPDATE tasks SET status = 'done' WHERE id = $1", [taskId]);
      }
      
      await ctx.answerCbQuery(`✅ Подписка подтверждена! +${task.price} GOLD`);
      await ctx.editMessageReplyMarkup({ inline_keyboard: [] });
    } else {
      await ctx.answerCbQuery('❌ Ты не подписан на этот канал!', { show_alert: true });
    }
  } catch (e) {
    await ctx.answerCbQuery(`⚠️ Ошибка: ${e.message}`, { show_alert: true });
  }
});

// ==========================================
// МОЙ КАБИНЕТ И РЕДАКТОР
// ==========================================
bot.hears('👤 Мой кабинет', async (ctx) => {
  const balance = await getBalance(ctx.from.id);
  ctx.reply(
    `👤 Твой ID: ${ctx.from.id}\n💳 Баланс: ${balance.toLocaleString()} GOLD\n\nВыбери действие:`,
    Markup.inlineKeyboard([[Markup.button.callback('📋 Мои задания', 'my_tasks')]])
  );
});

bot.action('my_tasks', async (ctx) => {
  await ctx.answerCbQuery();
  const res = await pool.query("SELECT * FROM tasks WHERE creator_id = $1 ORDER BY id DESC LIMIT 5", [ctx.from.id]);
  
  if (res.rows.length === 0) return ctx.reply('У тебя пока нет созданных заданий.');

  for (const task of res.rows) {
    const statusEmoji = task.status === 'active' ? '🟢 Активно' : '🔴 Завершено';
    const text = `📋 Задание ID: ${task.id}\n\n🔗 Ссылка: ${task.link}\n💰 Цена: ${task.price} GOLD\n📊 Выполнено: ${task.current_completions} из ${task.max_completions}\nСтатус: ${statusEmoji}`;
    
    await ctx.reply(text, Markup.inlineKeyboard([
      [Markup.button.callback(`⚙️ Управлять заданием`, `manage_${task.id}`)]
    ]));
  }
});

bot.action(/^manage_(\d+)$/, async (ctx) => {
  const taskId = ctx.match[1];
  const res = await pool.query("SELECT * FROM tasks WHERE id = $1", [taskId]);
  const task = res.rows[0];

  await ctx.editMessageText(
    `⚙️ Управление заданием ID: ${task.id}\n\nСсылка: ${task.link}\nВыполнено: ${task.current_completions}/${task.max_completions}`,
    Markup.inlineKeyboard([
      [Markup.button.callback('❌ Удалить задание', `del_${task.id}`)],
      [Markup.button.callback('➕ Добавить баланс задания', `add_bal_${task.id}`)],
      [Markup.button.callback('⬅️ Назад', 'my_tasks')]
    ])
  );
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
  await ctx.reply(`Сколько выполнений ты хочешь добавить к заданию ${taskId}? (Напиши число, например: 10)`);
});

// ==========================================
// МАГАЗИН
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
// ЗАПУСК (Сначала БД, потом бот)
// ==========================================
initDB().then(() => {
  bot.launch().then(() => console.log('✅ Бот запущен!'));
  const PORT = process.env.PORT || 3000;
  http.createServer((req, res) => { res.writeHead(200); res.end('Bot is alive!\n'); }).listen(PORT, () => console.log(`✅ Сервер на порту ${PORT}`));
});