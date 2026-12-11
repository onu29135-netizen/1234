const { Telegraf, Markup } = require('telegraf');
const http = require('http');

// ==========================================
// ВСТАВЬ СВОИ ДАННЫЕ ЗДЕСЬ (ВМЕСТО КАВЫЧЕК):
const BOT_TOKEN = process.env.BOT_TOKEN || '8366096013:AAHLDpZpXTIar04J6_mO5P6SrBlk2OYKpls';
const TARGET_CHAT_ID = process.env.TARGET_CHAT_ID || '@piarion';
// ==========================================

const bot = new Telegraf(BOT_TOKEN);
const users = {};

bot.start((ctx) => {
  const userId = ctx.from.id;
    if (!users[userId]) users[userId] = { points: 0 };

      ctx.reply(
          `Привет, ${ctx.from.first_name}!\nТвой баланс: ${users[userId].points} баллов.`,
              Markup.inlineKeyboard([
                    [Markup.button.callback('💰 Заработать', 'earn')],
                          [Markup.button.callback('💎 Купить баллы', 'buy_points')],
                              ])
                                );
                                });

                                bot.action('earn', async (ctx) => {
                                  try {
                                      const chatMember = await ctx.telegram.getChatMember(TARGET_CHAT_ID, ctx.from.id);
                                          if (['member', 'administrator', 'creator'].includes(chatMember.status)) {
                                                users[ctx.from.id].points += 10;
                                                      await ctx.answerCbQuery('✅ Подписка подтверждена! +10 баллов');
                                                            await ctx.editMessageText(`Твой баланс: ${users[ctx.from.id].points} баллов.`);
                                                                } else {
                                                                      await ctx.answerCbQuery('❌ Ты не подписан на чат!', { show_alert: true });
                                                                          }
                                                                            } catch (e) {
                                                                                await ctx.answerCbQuery('⚠️ Ошибка. Бот не админ в чате?', { show_alert: true });
                                                                                  }
                                                                                  });

                                                                                  bot.action('buy_points', async (ctx) => {
                                                                                    await ctx.replyWithInvoice({
                                                                                        title: 'Пакет 500 баллов',
                                                                                            description: 'Покупка баллов для продвижения',
                                                                                                payload: JSON.stringify({ userId: ctx.from.id, points: 500 }),
                                                                                                    provider_token: '', 
                                                                                                        currency: 'XTR',    
                                                                                                            prices: [{ label: '500 баллов', amount: 50 }], 
                                                                                                              });
                                                                                                              });

                                                                                                              bot.on('pre_checkout_query', (ctx) => ctx.answerPreCheckoutQuery(true));

                                                                                                              bot.on('successful_payment', (ctx) => {
                                                                                                                const payment = ctx.message.successful_payment;
                                                                                                                  const payload = JSON.parse(payment.invoice_payload);
                                                                                                                    users[payload.userId].points += payload.points;
                                                                                                                      ctx.reply(`✅ Успешно! Ты купил ${payload.points} баллов за ${payment.total_amount} ⭐`);
                                                                                                                      });

                                                                                                                      // Запуск бота
                                                                                                                      bot.launch()
                                                                                                                        .then(() => console.log('✅ Бот успешно запущен!'))
                                                                                                                          .catch((err) => console.error('❌ Ошибка запуска бота:', err));

                                                                                                                          // ==========================================
                                                                                                                          // ЗАГЛУШКА ДЛЯ RAILWAY (чтобы не выключал)
                                                                                                                          // ==========================================
                                                                                                                          const PORT = process.env.PORT || 3000;
                                                                                                                          http.createServer((req, res) => {
                                                                                                                            res.writeHead(200, { 'Content-Type': 'text/plain' });
                                                                                                                              res.end('Bot is alive!\n');
                                                                                                                              }).listen(PORT, () => {
                                                                                                                                console.log(`✅ Сайт-заглушка запущен на порту ${PORT}`);
                                                                                                                                });