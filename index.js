const { Telegraf, Markup } = require('telegraf');
const http = require('http');

const BOT_TOKEN = process.env.BOT_TOKEN || '8366096013:AAHLDpZpXTIar04J6_mO5P6SrBlk2OYKpls';
const TARGET_CHAT_ID = process.env.TARGET_CHAT_ID || '@piarion';

const bot = new Telegraf(BOT_TOKEN);
const users = {};

// ==========================================
// ГЛАВНОЕ МЕНЮ (Кнопки внизу экрана)
// ==========================================
const mainMenu = Markup.keyboard([
  ['💰 Заработать', '📢 Рекламировать'],
    ['🛒 Магазин', '👤 Мой кабинет'],
      ['🔍 ОП (Проверка подписки)', '📊 Статистика'],
        ['ℹ️ Инструкция']
        ]).resize();

        bot.start((ctx) => {
          const userId = ctx.from.id;
            if (!users[userId]) users[userId] = { points: 0 };

              ctx.reply(
                  `Привет, ${ctx.from.first_name}!\nТвой баланс: ${users[userId].points} баллов.\nВыбери действие на клавиатуре ниже 👇`,
                      mainMenu
                        );
                        });

                        // ==========================================
                        // ОБРАБОТКА ТЕКСТОВЫХ КНОПОК
                        // ==========================================
                        bot.hears('💰 Заработать', async (ctx) => {
                          ctx.reply('Тут будут задания на подписку (в разработке).');
                          });

                          bot.hears('📢 Рекламировать', async (ctx) => {
                            ctx.reply('Тут ты сможешь создать свое задание для продвижения (в разработке).');
                            });

                            // Перенесли магазин сюда
                            bot.hears('🛒 Магазин', async (ctx) => {
                              ctx.reply(
                                  `Выбери пакет баллов для покупки за Telegram Stars ⭐:`,
                                      Markup.inlineKeyboard([
                                            [Markup.button.callback('🪙 180 000 баллов = 100 ⭐', 'buy_180k')],
                                                  [Markup.button.callback('🪙 450 000 баллов = 250 ⭐', 'buy_450k')],
                                                        [Markup.button.callback('🪙 1 350 000 баллов = 750 ⭐', 'buy_1.35m')],
                                                              [Markup.button.callback('🪙 2 700 000 баллов = 1499 ⭐', 'buy_2.7m')],
                                                                    [Markup.button.callback('🪙 4 500 000 баллов = 2499 ⭐', 'buy_4.5m')],
                                                                        ])
                                                                          );
                                                                          });

                                                                          bot.hears('👤 Мой кабинет', (ctx) => {
                                                                            const userId = ctx.from.id;
                                                                              const balance = users[userId] ? users[userId].points : 0;
                                                                                ctx.reply(`👤 Твой ID: ${userId}\n💳 Баланс: ${balance.toLocaleString()} баллов`);
                                                                                });

                                                                                bot.hears('📊 Статистика', (ctx) => {
                                                                                  ctx.reply('Статистика бота (в разработке).');
                                                                                  });

                                                                                  bot.hears('ℹ️ Инструкция', (ctx) => {
                                                                                    ctx.reply('Этот бот помогает продвигаться в Telegram. Подробности скоро!');
                                                                                    });

                                                                                    // ==========================================
                                                                                    // МАГАЗИН (Обработка кнопок оплаты)
                                                                                    // ==========================================
                                                                                    bot.action(/^buy_(.+)$/, async (ctx) => {
                                                                                      const pack = ctx.match[1];
                                                                                        let points = 0;
                                                                                          let stars = 0;

                                                                                            if (pack === '180k') { points = 180000; stars = 100; }
                                                                                              if (pack === '450k') { points = 450000; stars = 250; }
                                                                                                if (pack === '1.35m') { points = 1350000; stars = 750; }
                                                                                                  if (pack === '2.7m') { points = 2700000; stars = 1499; }
                                                                                                    if (pack === '4.5m') { points = 4500000; stars = 2499; }

                                                                                                      await ctx.replyWithInvoice({
                                                                                                          title: `Пакет ${points.toLocaleString()} баллов`,
                                                                                                              description: `Покупка баллов для продвижения`,
                                                                                                                  payload: JSON.stringify({ userId: ctx.from.id, points: points }),
                                                                                                                      provider_token: '', 
                                                                                                                          currency: 'XTR',    
                                                                                                                              prices: [{ label: `${points.toLocaleString()} баллов`, amount: stars }], 
                                                                                                                                });
                                                                                                                                });

                                                                                                                                bot.on('pre_checkout_query', (ctx) => ctx.answerPreCheckoutQuery(true));

                                                                                                                                bot.on('successful_payment', (ctx) => {
                                                                                                                                  const payment = ctx.message.successful_payment;
                                                                                                                                    const payload = JSON.parse(payment.invoice_payload);
                                                                                                                                      users[payload.userId].points += payload.points;
                                                                                                                                        ctx.reply(`✅ Успешно! Ты купил ${payload.points.toLocaleString()} баллов за ${payment.total_amount} ⭐\nТвой новый баланс: ${users[payload.userId].points.toLocaleString()} баллов.`);
                                                                                                                                        });

                                                                                                                                        // Запуск
                                                                                                                                        bot.launch().then(() => console.log('✅ Бот запущен!'));
                                                                                                                                        const PORT = process.env.PORT || 3000;
                                                                                                                                        http.createServer((req, res) => {
                                                                                                                                          res.writeHead(200, { 'Content-Type': 'text/plain' });
                                                                                                                                            res.end('Bot is alive!\n');
                                                                                                                                            }).listen(PORT, () => console.log(`✅ Сервер на порту ${PORT}`));