const { Telegraf, Markup } = require('telegraf');
const http = require('http');
const { Pool } = require('pg');

const BOT_TOKEN = process.env.BOT_TOKEN || '8366096013:AAHLDpZpXTIar04J6_mO5P6SrBlk2OYKpls';
const TARGET_CHAT_ID = process.env.TARGET_CHAT_ID || '@piarion';
const MIN_PRICE = 10; 

const bot = new Telegraf(BOT_TOKEN);

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }
});

pool.query(`
  CREATE TABLE IF NOT EXISTS users (id BIGINT PRIMARY KEY, points BIGINT DEFAULT 0);
  CREATE TABLE IF NOT EXISTS tasks (
    id SERIAL PRIMARY KEY,
    creator_id BIGINT,
    link TEXT,
    price BIGINT,
    status TEXT DEFAULT 'active'
  );
`).catch(err => console.error('Ошибка БД:', err));

const mainMenu = Markup.keyboard([
  ['💰 Заработать', '📢 Рекламировать'],
  ['🛒 Магазин', '👤 Мой кабинет'],
  ['🔍 ОП (Проверка подписки)', '📊 Статистика'],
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

bot.start(async (ctx) => {
  const balance = await getBalance(ctx.from.id);
  ctx.reply(`Привет, ${ctx.from.first_name}!\nТвой баланс: ${balance.toLocaleString()} баллов.\nВыбери действие 👇`, mainMenu);
});

bot.command('admin', async (ctx) => {
  const MY_ID = 7083450123; // <-- ВСТАВЬ СЮДА СВОЙ ID
  if (ctx.from.id !== MY_ID) return ctx.reply('У тебя нет прав для этой команды.');
  await updatePoints(MY_ID, 1000000000);
  ctx.reply('👑 Режим Бога активирован! Тебе начислено 1 000 000 000 баллов.');
});

// ==========================================
// ОБРАБОТЧИК ТЕКСТА (С ЗАЩИТОЙ ОТ КНОПОК)
// ==========================================
bot.on('text', async (ctx, next) => {
  const text = ctx.message.text;
  const userId = ctx.from.id;
  const state = userStates[userId];

  // Если пользователь нажал кнопку меню, а не ввел текст — сбрасываем ожидание и идем дальше
  const menuButtons = ['💰 Заработать', '📢 Рекламировать', '🛒 Магазин', '👤 Мой кабинет', '🔍 ОП (Проверка подписки)', '📊 Статистика', 'ℹ️ Инструкция'];
  if (menuButtons.includes(text)) {
    delete userStates[userId]; // Сбрасываем состояние
    return next(); // Передаем управление обработчикам кнопок ниже
  }

  // Логика создания задания
  if (state === 'waiting_for_link') {
    if (!text.includes('t.me/')) {
      return ctx.reply('❌ Это не похоже на ссылку Telegram. Отправь ссылку (например, https://t.me/my_channel) или нажми другую кнопку.');
    }
    userStates[userId] = { link: text }; 
    return ctx.reply(`Сколько баллов ты готов заплатить за 1 подписку? (Минимум ${MIN_PRICE}):`);
  }

  if (state && state.link) {
    const price = parseInt(text);
    if (isNaN(price) || price < MIN_PRICE) {
      return ctx.reply(`❌ Цена должна быть числом и не меньше ${MIN_PRICE}.`);
    }
    const userBalance = await getBalance(userId);
    if (userBalance < price) {
      delete userStates[userId];
      return ctx.reply('❌ Недостаточно баллов на балансе.');
    }

    await updatePoints(userId, -price);
    await pool.query('INSERT INTO tasks (creator_id, link, price) VALUES ($1, $2, $3)', [userId, state.link, price]);
    
    const savedLink = state.link;
    delete userStates[userId]; 
    return ctx.reply(`✅ Задание создано!\nСсылка: ${savedLink}\nЦена: ${price} баллов.`, mainMenu);
  }

  return next(); // Если это просто текст без состояния — пропускаем
});

// ==========================================
// ОСТАЛЬНЫЕ КНОПКИ
// ==========================================
bot.hears('📢 Рекламировать', async (ctx) => {
  const balance = await getBalance(ctx.from.id);
  if (balance < MIN_PRICE) {
    return ctx.reply(`❌ У тебя мало баллов. Минимум: ${MIN_PRICE}. Купи их в магазине.`);
  }
  userStates[ctx.from.id] = 'waiting_for_link';
  ctx.reply('Отправь ссылку на свой канал/чат (например, https://t.me/my_channel). Бот должен быть админом там!');
});

bot.hears('💰 Заработать', async (ctx) => {
  const res = await pool.query("SELECT * FROM tasks WHERE status = 'active' LIMIT 1");
  if (res.rows.length === 0) return ctx.reply('😔 Пока нет доступных заданий. Заходи позже!');
  
  const task = res.rows[0];
  ctx.reply(
    `📋 Задание: Подписаться на ${task.link}\n💰 Награда: ${task.price} баллов`,
    Markup.inlineKeyboard([
      [Markup.button.url('🔗 Перейти', task.link)],
      [Markup.button.callback('✅ Я подписался', `check_${task.id}`)]
    ])
  );
});

bot.hears('🛒 Магазин', async (ctx) => {
  ctx.reply(
    `Выбери пакет баллов:`,
    Markup.inlineKeyboard([
      [Markup.button.callback('🪙 180 000 баллов = 100 ⭐', 'buy_180k')],
      [Markup.button.callback('🪙 450 000 баллов = 250 ⭐', 'buy_450k')],
      [Markup.button.callback('🪙 1 350 000 баллов = 750 ⭐', 'buy_1.35m')],
    ])
  );
});

bot.hears('👤 Мой кабинет', async (ctx) => {
  const balance = await getBalance(ctx.from.id);
  ctx.reply(`👤 Твой ID: ${ctx.from.id}\n💳 Баланс: ${balance.toLocaleString()} баллов`);
});

bot.hears('📊 Статистика', async (ctx) => {
  ctx.reply('Статистика бота (в разработке).');
});

bot.hears('ℹ️ Инструкция', async (ctx) => {
  ctx.reply('Этот бот помогает продвигаться в Telegram. Подробности скоро!');
});

// ==========================================
// ВЫПОЛНЕНИЕ ЗАДАНИЯ И ОПЛАТА
// ==========================================
bot.action(/^check_(\d+)$/, async (ctx) => {
  const taskId = ctx.match[1];
  const res = await pool.query("SELECT * FROM tasks WHERE id = $1", [taskId]);
  
  if (res.rows.length === 0) return ctx.answerCbQuery('Задание не найдено.');
  const task = res.rows[0];

  await updatePoints(ctx.from.id, task.price);
  await pool.query("UPDATE tasks SET status = 'done' WHERE id = $1", [taskId]);
  
  await ctx.answerCbQuery(`✅ Задание выполнено! +${task.price} баллов`);
  await ctx.editMessageText(`Ты выполнил задание и получил ${task.price} баллов!`);
});

bot.action(/^buy_(.+)$/, async (ctx) => {
  const pack = ctx.match[1];
  let points = 0, stars = 0;
  if (pack === '180k') { points = 180000; stars = 100; }
  if (pack === '450k') { points = 450000; stars = 250; }
  if (pack === '1.35m') { points = 1350000; stars = 750; }

  await ctx.replyWithInvoice({
    title: `Пакет ${points.toLocaleString()} баллов`,
    description: `Покупка баллов`,
    payload: JSON.stringify({ userId: ctx.from.id, points }),
    provider_token: '', currency: 'XTR',
    prices: [{ label: `${points} баллов`, amount: stars }],
  });
});

bot.on('pre_checkout_query', (ctx) => ctx.answerPreCheckoutQuery(true));
bot.on('successful_payment', async (ctx) => {
  const payload = JSON.parse(ctx.message.successful_payment.invoice_payload);
  await updatePoints(payload.userId, payload.points);
  ctx.reply(`✅ Успешно куплено ${payload.points.toLocaleString()} баллов!`);
});

// Запуск
bot.launch().then(() => console.log('✅ Бот запущен!'));
const PORT = process.env.PORT || 3000;
http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('Bot is alive!\n');
}).listen(PORT, () => console.log(`✅ Сервер на порту ${PORT}`));