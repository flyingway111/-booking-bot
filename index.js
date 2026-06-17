require('dotenv').config()
const { Telegraf, Markup, session } = require('telegraf')
const { createClient } = require('@supabase/supabase-js')

const bot = new Telegraf(process.env.BOT_TOKEN)
const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_KEY)

const ADMIN_ID = Number(process.env.ADMIN_ID)

// ── Session ──────────────────────────────────────────────────────────────────
bot.use(session({ defaultSession: () => ({ step: null, booking: {} }) }))

// ── Helpers ──────────────────────────────────────────────────────────────────
const mainMenu = Markup.keyboard([
  ['📋 Записаться', '📅 Мои записи'],
  ['ℹ️ О нас', '📞 Контакты']
]).resize()

const adminMenu = Markup.keyboard([
  ['📋 Все записи', '➕ Добавить услугу'],
  ['🗑 Удалить услугу', '📊 Статистика'],
  ['👤 Режим клиента']
]).resize()

function isAdmin(ctx) {
  return ADMIN_ID && ctx.from.id === ADMIN_ID
}

function formatDate(dateStr) {
  const [y, m, d] = dateStr.split('-')
  return `${d}.${m}.${y}`
}

function getNextDays(n = 14) {
  const days = []
  const now = new Date()
  for (let i = 1; i <= n; i++) {
    const d = new Date(now)
    d.setDate(now.getDate() + i)
    const weekdays = ['Вс','Пн','Вт','Ср','Чт','Пт','Сб']
    const label = `${weekdays[d.getDay()]} ${String(d.getDate()).padStart(2,'0')}.${String(d.getMonth()+1).padStart(2,'0')}`
    const value = d.toISOString().split('T')[0]
    days.push({ label, value })
  }
  return days
}

// ── /start ───────────────────────────────────────────────────────────────────
bot.start(async ctx => {
  ctx.session.step = null
  ctx.session.booking = {}

  const name = ctx.from.first_name || 'друг'
  const menu = isAdmin(ctx) ? adminMenu : mainMenu

  await ctx.replyWithPhoto(
    { url: 'https://images.unsplash.com/photo-1521590832167-7bcbfaa6381f?w=800&q=80' },
    {
      caption: `✨ *Добро пожаловать, ${name}!*\n\nЯ помогу вам быстро записаться на нужную услугу.\n\nВыберите действие 👇`,
      parse_mode: 'Markdown',
      ...menu
    }
  )
})

// ── Записаться ───────────────────────────────────────────────────────────────
bot.hears('📋 Записаться', async ctx => {
  ctx.session.booking = {}
  const { data: services } = await supabase.from('services').select('*').order('id')

  if (!services || services.length === 0) {
    return ctx.reply('😔 Услуги ещё не добавлены. Загляните позже!')
  }

  const buttons = services.map(s =>
    [Markup.button.callback(`${s.name} — ${s.price}₽ (${s.duration} мин)`, `service_${s.id}`)]
  )

  await ctx.reply('💆 *Выберите услугу:*', {
    parse_mode: 'Markdown',
    ...Markup.inlineKeyboard(buttons)
  })
})

bot.action(/service_(.+)/, async ctx => {
  const id = ctx.match[1]
  const { data: service } = await supabase.from('services').select('*').eq('id', id).single()
  if (!service) return ctx.answerCbQuery('Услуга не найдена')

  ctx.session.booking.service = service
  await ctx.answerCbQuery()
  await ctx.editMessageText(
    `✅ Выбрано: *${service.name}*\n💰 Цена: ${service.price}₽\n⏱ Длительность: ${service.duration} мин\n\n📅 *Выберите дату:*`,
    { parse_mode: 'Markdown', ...Markup.inlineKeyboard(
      getNextDays().map(d => [Markup.button.callback(d.label, `date_${d.value}`)])
    )}
  )
})

bot.action(/date_(.+)/, async ctx => {
  ctx.session.booking.date = ctx.match[1]
  await ctx.answerCbQuery()

  const times = ['09:00','10:00','11:00','12:00','13:00','14:00','15:00','16:00','17:00','18:00','19:00','20:00']
  const { data: booked } = await supabase.from('bookings')
    .select('time').eq('date', ctx.session.booking.date).eq('status', 'confirmed')

  const bookedTimes = (booked || []).map(b => b.time)
  const available = times.filter(t => !bookedTimes.includes(t))

  if (available.length === 0) {
    return ctx.editMessageText('😔 На этот день нет свободных мест. Выберите другой день.', {
      ...Markup.inlineKeyboard(
        getNextDays().map(d => [Markup.button.callback(d.label, `date_${d.value}`)])
      )
    })
  }

  const rows = []
  for (let i = 0; i < available.length; i += 3) {
    rows.push(available.slice(i, i+3).map(t => Markup.button.callback(t, `time_${t}`)))
  }

  await ctx.editMessageText(
    `📅 Дата: *${formatDate(ctx.session.booking.date)}*\n\n⏰ *Выберите время:*`,
    { parse_mode: 'Markdown', ...Markup.inlineKeyboard(rows) }
  )
})

bot.action(/time_(.+)/, async ctx => {
  ctx.session.booking.time = ctx.match[1]
  ctx.session.step = 'name'
  await ctx.answerCbQuery()
  await ctx.editMessageText(
    `⏰ Время: *${ctx.session.booking.time}*\n\n👤 Введите ваше *имя:*`,
    { parse_mode: 'Markdown' }
  )
})

// ── Мои записи ───────────────────────────────────────────────────────────────
bot.hears('📅 Мои записи', async ctx => {
  const { data } = await supabase.from('bookings')
    .select('*, services(name)')
    .eq('user_id', ctx.from.id)
    .eq('status', 'confirmed')
    .order('date', { ascending: true })

  if (!data || data.length === 0) {
    return ctx.reply('📭 У вас нет активных записей.', mainMenu)
  }

  const text = data.map(b =>
    `📌 *${b.services?.name}*\n📅 ${formatDate(b.date)} в ${b.time}\n👤 ${b.name} · ${b.phone}`
  ).join('\n\n')

  await ctx.reply(`📋 *Ваши записи:*\n\n${text}`, { parse_mode: 'Markdown', ...mainMenu })
})

// ── О нас / Контакты ─────────────────────────────────────────────────────────
bot.hears('ℹ️ О нас', ctx => ctx.reply(
  '🏢 *О нас*\n\nМы рады видеть вас! Профессиональные услуги, удобная запись онлайн.\n\n⭐️ Работаем каждый день с 9:00 до 21:00',
  { parse_mode: 'Markdown', ...mainMenu }
))

bot.hears('📞 Контакты', ctx => ctx.reply(
  '📞 *Контакты*\n\nТелефон: —\nАдрес: —\nInstagram: —',
  { parse_mode: 'Markdown', ...mainMenu }
))

// ── ADMIN ─────────────────────────────────────────────────────────────────────
bot.hears('📋 Все записи', async ctx => {
  if (!isAdmin(ctx)) return
  const { data } = await supabase.from('bookings')
    .select('*, services(name)')
    .eq('status', 'confirmed')
    .order('date').order('time')

  if (!data || data.length === 0) return ctx.reply('📭 Записей нет', adminMenu)

  const grouped = {}
  data.forEach(b => {
    if (!grouped[b.date]) grouped[b.date] = []
    grouped[b.date].push(b)
  })

  let text = '📋 *Все записи:*\n\n'
  for (const date in grouped) {
    text += `📅 *${formatDate(date)}*\n`
    grouped[date].forEach(b => {
      text += `  ${b.time} — ${b.name} (${b.phone}) · ${b.services?.name}\n`
    })
    text += '\n'
  }

  await ctx.reply(text, { parse_mode: 'Markdown', ...adminMenu })
})

bot.hears('➕ Добавить услугу', ctx => {
  if (!isAdmin(ctx)) return
  ctx.session.step = 'add_service_name'
  ctx.reply('✏️ Введите *название* услуги:', { parse_mode: 'Markdown' })
})

bot.hears('🗑 Удалить услугу', async ctx => {
  if (!isAdmin(ctx)) return
  const { data } = await supabase.from('services').select('*')
  if (!data?.length) return ctx.reply('Услуг нет', adminMenu)

  await ctx.reply('Выберите услугу для удаления:', {
    ...Markup.inlineKeyboard(data.map(s => [Markup.button.callback(`❌ ${s.name}`, `del_service_${s.id}`)]))
  })
})

bot.action(/del_service_(.+)/, async ctx => {
  if (!isAdmin(ctx)) return
  await supabase.from('services').delete().eq('id', ctx.match[1])
  await ctx.answerCbQuery('Удалено ✅')
  await ctx.editMessageText('✅ Услуга удалена')
})

bot.hears('📊 Статистика', async ctx => {
  if (!isAdmin(ctx)) return
  const { count: total } = await supabase.from('bookings').select('*', { count: 'exact', head: true })
  const { count: today } = await supabase.from('bookings').select('*', { count: 'exact', head: true })
    .eq('date', new Date().toISOString().split('T')[0])

  ctx.reply(`📊 *Статистика*\n\nВсего записей: ${total || 0}\nСегодня: ${today || 0}`, {
    parse_mode: 'Markdown', ...adminMenu
  })
})

bot.hears('👤 Режим клиента', ctx => {
  if (!isAdmin(ctx)) return
  ctx.reply('Переключился в режим клиента', mainMenu)
})

// ── Text input handler ────────────────────────────────────────────────────────
bot.on('text', async ctx => {
  const step = ctx.session.step
  const text = ctx.message.text

  if (step === 'name') {
    ctx.session.booking.name = text
    ctx.session.step = 'phone'
    return ctx.reply('📞 Введите ваш *номер телефона:*', { parse_mode: 'Markdown' })
  }

  if (step === 'phone') {
    ctx.session.booking.phone = text
    ctx.session.step = null

    const b = ctx.session.booking
    const { error } = await supabase.from('bookings').insert({
      user_id: ctx.from.id,
      service_id: b.service.id,
      date: b.date,
      time: b.time,
      name: b.name,
      phone: b.phone,
      status: 'confirmed'
    })

    if (error) return ctx.reply('❌ Ошибка при записи. Попробуйте снова.')

    await ctx.reply(
      `✅ *Запись подтверждена!*\n\n💆 Услуга: ${b.service.name}\n📅 Дата: ${formatDate(b.date)}\n⏰ Время: ${b.time}\n👤 Имя: ${b.name}\n📞 Телефон: ${b.phone}\n\nДо встречи! 🙌`,
      { parse_mode: 'Markdown', ...mainMenu }
    )

    if (ADMIN_ID) {
      await bot.telegram.sendMessage(ADMIN_ID,
        `🔔 *Новая запись!*\n\n💆 ${b.service.name}\n📅 ${formatDate(b.date)} в ${b.time}\n👤 ${b.name}\n📞 ${b.phone}`,
        { parse_mode: 'Markdown' }
      ).catch(() => {})
    }
    return
  }

  if (step === 'add_service_name') {
    ctx.session.booking.serviceName = text
    ctx.session.step = 'add_service_price'
    return ctx.reply('💰 Введите *цену* (только цифры):', { parse_mode: 'Markdown' })
  }

  if (step === 'add_service_price') {
    ctx.session.booking.servicePrice = Number(text)
    ctx.session.step = 'add_service_duration'
    return ctx.reply('⏱ Введите *длительность* в минутах:', { parse_mode: 'Markdown' })
  }

  if (step === 'add_service_duration') {
    ctx.session.step = null
    await supabase.from('services').insert({
      name: ctx.session.booking.serviceName,
      price: ctx.session.booking.servicePrice,
      duration: Number(text)
    })
    ctx.session.booking = {}
    return ctx.reply('✅ Услуга добавлена!', adminMenu)
  }
})

// ── Launch ────────────────────────────────────────────────────────────────────
bot.launch().then(() => console.log('✅ Bot started'))
process.once('SIGINT', () => bot.stop('SIGINT'))
process.once('SIGTERM', () => bot.stop('SIGTERM'))
