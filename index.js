const { Telegraf, Markup } = require('telegraf');
const http = require('http');
const { Pool } = require('pg');

const BOT_TOKEN = process.env.BOT_TOKEN || '8366096013:AAHLDpZpXTIar04J6_mO5P6SrBlk2OYKpls';
const TARGET_CHAT_ID = process.env.TARGET_CHAT_ID || '@piarion';
const MIN_PRICE = 10; // Минимальная ставка за подписку

const bot = new Telegraf(BOT_TOKEN);

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }
});

// Создаем таблицы (пользователи и задания)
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
// СЕКРЕТНАЯ КОМАНДА ДЛЯ АДМИНА (БЕЗЛИМИТ)
// ==========================================
bot.command('admin', async (ctx) => {
  // ЗАМЕНИ 'ТВОЙ_ID' на свой реальный ID в Telegram (узнать можно в "Мой кабинет")
  const MY_ID = 7083450123; // <-- Вставь сюда свой ID
  
  if (ctx.from.id !== MY_ID) {
    return ctx.reply('У тебя нет прав для этой команды.');
  }
  
  // Начисляем себе 1 000 000 000 баллов
  await updatePoints(MY_ID, 1000000000);
  ctx.reply('👑 Режим Бога активирован! Тебе начислено 1 000 000 000 баллов.');
});
bot.start(async (ctx) => {
  const balance = await getBalance(ctx.from.id);
  ctx.reply(`Привет, ${ctx.from.first_name}!\nТвой баланс: ${balance.toLocaleString()} баллов.\nВыбери действие 👇`, mainMenu);
});

// ==========================================
// РЕКЛАМИРОВАТЬ (Создание задания)
// ==========================================
bot.hears('📢 Рекламировать', async (ctx) => {
  const balance = await getBalance(ctx.from.id);
  if (balance < MIN_PRICE) {
    return ctx.reply(`❌ У тебя мало баллов для создания задания. Минимум: ${MIN_PRICE}. Купи их в магазине.`);
  }
  
  ctx.reply('Отправь ссылку на свой канал/чат (например, https://t.me/my_channel). Бот должен быть админом там!');
  bot.once('text', async (ctx) => {
    const link = ctx.message.text;
    if (!link.includes('t.me/')) return ctx.reply('❌ Это не похоже на ссылку Telegram.');
    
    ctx.reply(`Сколько баллов ты готов заплатить за 1 подписку? (Минимум ${MIN_PRICE}):`);
    bot.once('text', async (ctx) => {
      const price = parseInt(ctx.message.text);
      if (isNaN(price) || price < MIN_PRICE) return ctx.reply(`❌ Цена должна быть числом и не меньше ${MIN_PRICE}.`);
      
      const userBalance = await getBalance(ctx.from.id);
      if (userBalance < price) return ctx.reply('❌ Недостаточно баллов на балансе.');

      // Списываем баллы и создаем задание
      await updatePoints(ctx.from.id, -price);
      await pool.query('INSERT INTO tasks (creator_id, link, price) VALUES ($1, $2, $3)', [ctx.from.id, link, price]);
      
      ctx.reply(`✅ Задание создано!\nСсылка: ${link}\nЦена: ${price} баллов.`, mainMenu);
    });
  });
});

// ==========================================
// ЗАРАБОТАТЬ (Выполнение задания)
// ==========================================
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

// Проверка выполнения задания (упрощенно, для теста просто начисляем баллы)
bot.action(/^check_(\d+)$/, async (ctx) => {
  const taskId = ctx.match[1];
  const res = await pool.query("SELECT * FROM tasks WHERE id = $1", [taskId]);
  
  if (res.rows.length === 0) return ctx.answerCbQuery('Задание не найдено.');
  const task = res.rows[0];

  // В реальности здесь нужно проверять подписку через getChatMember
  // Сейчас для теста просто начисляем баллы и закрываем задание
  await updatePoints(ctx.from.id, task.price);
  await pool.query("UPDATE tasks SET status = 'done' WHERE id = $1", [taskId]);
  
  await ctx.answerCbQuery(`✅ Задание выполнено! +${task.price} баллов`);
  await ctx.editMessageText(`Ты выполнил задание и получил ${task.price} баллов!`);
});

// ==========================================
// МАГАЗИН И КАБИНЕТ
// ==========================================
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

// Оплата Stars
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