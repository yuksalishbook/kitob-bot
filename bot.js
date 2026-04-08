require('dotenv').config();
const { Telegraf, Markup, session } = require('telegraf');
const fs = require('fs');
const path = require('path');

const BOT_TOKEN = process.env.BOT_TOKEN;
const SUPER_ADMIN_IDS = (process.env.ADMIN_IDS || '')
  .split(',')
  .map((id) => id.trim())
  .filter(Boolean);

if (!BOT_TOKEN) throw new Error('BOT_TOKEN topilmadi');
if (!SUPER_ADMIN_IDS.length) throw new Error('ADMIN_IDS topilmadi');

const bot = new Telegraf(BOT_TOKEN);
bot.use(session());

const DATA_DIR = path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'db.json');

function ensureDb() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }

  if (!fs.existsSync(DATA_FILE)) {
    fs.writeFileSync(
      DATA_FILE,
      JSON.stringify(
        {
          readers: [],
          books: [],
          admins: [],
          meta: { lastReaderNumber: 0 }
        },
        null,
        2
      )
    );
  }
}

function readDb() {
  ensureDb();
  return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
}

function writeDb(db) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(db, null, 2));
}

function normalizeText(text = '') {
  return String(text).trim();
}

function todayStr(date = new Date()) {
  const d = String(date.getDate()).padStart(2, '0');
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const y = date.getFullYear();
  return `${d}.${m}.${y}`;
}

function parseDateFromStore(dateStr) {
  const [d, m, y] = String(dateStr).split('.').map(Number);
  return new Date(y, m - 1, d);
}

function diffDays(from, to = new Date()) {
  const fromDate = new Date(from);
  const toDate = new Date(to);

  fromDate.setHours(0, 0, 0, 0);
  toDate.setHours(0, 0, 0, 0);

  const ms = toDate - fromDate;
  return Math.floor(ms / (1000 * 60 * 60 * 24));
}

function isSuperAdmin(userId) {
  return SUPER_ADMIN_IDS.includes(String(userId));
}

function isAdmin(userId) {
  const db = readDb();
  return isSuperAdmin(userId) || db.admins.includes(String(userId));
}

function getAllAdminIds() {
  const db = readDb();
  return [...new Set([...SUPER_ADMIN_IDS, ...db.admins])];
}

function superAdminMenu() {
  return Markup.keyboard([
    ['📥 So‘rovlar', '📚 Jami kitoblar'],
    ['👥 Jami kitobxonlar', '📖 Javondagi kitoblar'],
    ['📦 Olib ketilgan kitoblar', '🏆 Eng faol kitobxon'],
    ['➕ Kitob qoʻshish', '👑 Admin qoʻshish'],
    ['📋 Adminlarni koʻrish', '❌ Adminni oʻchirish']
  ]).resize();
}

function adminMenu() {
  return Markup.keyboard([
    ['📥 So‘rovlar', '📚 Jami kitoblar'],
    ['👥 Jami kitobxonlar', '📖 Javondagi kitoblar'],
    ['📦 Olib ketilgan kitoblar', '🏆 Eng faol kitobxon'],
    ['➕ Kitob qoʻshish']
  ]).resize();
}

function readerMenu() {
  return Markup.keyboard([
    ['📚 Kitob tanlash', '📥 Kitob topshirish'],
    ['📖 Mening kitoblarim', '⭐ Mening ballarim']
  ]).resize();
}

function takeBookMenu() {
  return Markup.keyboard([
    ['📋 Barcha kitoblar', '🔎 Qidirish'],
    ['⬅️ Orqaga']
  ]).resize();
}

function backMenu() {
  return Markup.keyboard([['⬅️ Orqaga']]).resize();
}

function getAdminMenu(userId) {
  return isSuperAdmin(userId) ? superAdminMenu() : adminMenu();
}

function generateReaderId(db) {
  db.meta.lastReaderNumber += 1;
  return `KX-${String(db.meta.lastReaderNumber).padStart(3, '0')}`;
}

function generateBookId() {
  return `${Date.now()}${Math.floor(Math.random() * 1000)}`;
}

function getReaderByTelegramId(userId) {
  const db = readDb();
  return db.readers.find((r) => String(r.telegramId) === String(userId));
}

function updateReader(userId, updater) {
  const db = readDb();
  const index = db.readers.findIndex((r) => String(r.telegramId) === String(userId));

  if (index === -1) return null;

  db.readers[index] = updater(db.readers[index]);
  writeDb(db);
  return db.readers[index];
}

function getReaderBalance(reader) {
  return (reader.depositedCount || 0) - (reader.takenCount || 0);
}

function buildBookLabel(book, index) {
  return `${index + 1}. ${book.title} - ${book.author}`;
}

function ensureApprovedReader(ctx) {
  const reader = getReaderByTelegramId(ctx.from.id);

  if (!reader) {
    ctx.reply('Avval /start bosib roʻyxatdan oʻting.');
    return null;
  }

  if (reader.status === 'pending') {
    ctx.reply('Arizangiz yuborilgan. Admin ruxsatini kuting.', Markup.removeKeyboard());
    return null;
  }

  if (reader.status === 'blocked') {
    ctx.reply('Sizning so‘rovingiz rad etilgan.', Markup.removeKeyboard());
    return null;
  }

  return reader;
}

async function sendAdminInfo(text) {
  const allAdmins = getAllAdminIds();

  for (const adminId of allAdmins) {
    try {
      await bot.telegram.sendMessage(adminId, text);
    } catch (e) {
      console.error('Adminga yuborishda xato:', adminId, e.message);
    }
  }
}

async function sendReaderRequestToAdmins(newReader) {
  const allAdmins = getAllAdminIds();

  for (const adminId of allAdmins) {
    try {
      await bot.telegram.sendMessage(
        adminId,
        `🆕 Yangi kitobxon ruxsat so‘rayapti\n\n` +
          `Kitobxon ID: ${newReader.readerId}\n` +
          `Ism: ${newReader.firstName}\n` +
          `Familiya: ${newReader.lastName}\n` +
          `Telefon: ${newReader.phone}\n` +
          `Telegram ID: ${newReader.telegramId}\n` +
          `Sana: ${newReader.joinedDate}\n\n` +
          `Quyidagilardan birini tanlang:`,
        Markup.inlineKeyboard([
          [
            Markup.button.callback('✅ Ruxsat berish', `approve_reader_${newReader.telegramId}`),
            Markup.button.callback('❌ Rad etish', `reject_reader_${newReader.telegramId}`)
          ]
        ])
      );
    } catch (e) {
      console.error('Adminga so‘rov yuborishda xato:', adminId, e.message);
    }
  }
}

async function checkOverdueBooks() {
  const db = readDb();
  let changed = false;

  for (const book of db.books) {
    if (book.status !== 'taken' || !book.takenDate || book.overdueNotified) continue;

    const takenAt = parseDateFromStore(book.takenDate);
    const passedDays = diffDays(takenAt, new Date());

    if (passedDays > 20) {
      const reader = db.readers.find(
        (r) => String(r.telegramId) === String(book.takenByTelegramId)
      );

      if (reader) {
        await sendAdminInfo(
          `⏰ Qaytarilmagan kitob haqida eslatma\n\n` +
            `Kitobxon: ${reader.firstName} ${reader.lastName}\n` +
            `Kitobxon ID: ${reader.readerId}\n` +
            `Telefon: ${reader.phone}\n` +
            `Kitob: ${book.title}\n` +
            `Olingan sana: ${book.takenDate}\n` +
            `${passedDays} kundan beri qaytarilmagan.`
        );
      }

      book.overdueNotified = true;
      changed = true;
    }
  }

  if (changed) writeDb(db);
}

async function showAvailableBooks(ctx, books) {
  if (!books.length) {
    await ctx.reply('Mos kitob topilmadi.', takeBookMenu());
    return;
  }

  const buttons = books.map((book, index) => [
    Markup.button.callback(buildBookLabel(book, index), `take_book_${book.id}`)
  ]);

  await ctx.reply('Kerakli kitobni tanlang:', Markup.inlineKeyboard(buttons));
}

bot.start(async (ctx) => {
  await checkOverdueBooks();

  if (isAdmin(ctx.from.id)) {
    ctx.session = null;
    await ctx.reply(
      `📚 Yuksalish kitoblari do'koni boshqaruv paneli\n\nKerakli bo‘limni tanlang:`,
      getAdminMenu(ctx.from.id)
    );
    return;
  }

  const reader = getReaderByTelegramId(ctx.from.id);

  if (reader && reader.status === 'approved') {
    ctx.session = null;
    await ctx.reply(
      `📚 Yuksalish kitoblari do'koniga xush kelibsiz!\n\nKerakli bo‘limni tanlang:`,
      readerMenu()
    );
    return;
  }

  if (reader && reader.status === 'pending') {
    ctx.session = null;
    await ctx.reply(
      'Arizangiz yuborilgan. Admin ruxsatini kuting.',
      Markup.removeKeyboard()
    );
    return;
  }

  if (reader && reader.status === 'blocked') {
    ctx.session = null;
    await ctx.reply(
      'Sizning so‘rovingiz rad etilgan.',
      Markup.removeKeyboard()
    );
    return;
  }

  ctx.session = { flow: 'register_first_name', registerData: {} };
  await ctx.reply('Ismingizni kiriting:', backMenu());
});

bot.hears('⬅️ Orqaga', async (ctx) => {
  ctx.session = null;

  if (isAdmin(ctx.from.id)) {
    await ctx.reply(
      `📚 Yuksalish kitoblari do'koni boshqaruv paneli\n\nKerakli bo‘limni tanlang:`,
      getAdminMenu(ctx.from.id)
    );
    return;
  }

  const reader = getReaderByTelegramId(ctx.from.id);

  if (reader && reader.status === 'approved') {
    await ctx.reply(
      `📚 Yuksalish kitoblari do'koniga xush kelibsiz!\n\nKerakli bo‘limni tanlang:`,
      readerMenu()
    );
    return;
  }

  if (reader && reader.status === 'pending') {
    await ctx.reply(
      'Arizangiz yuborilgan. Admin ruxsatini kuting.',
      Markup.removeKeyboard()
    );
    return;
  }

  await ctx.reply('Asosiy menyuga qaytildi.', Markup.removeKeyboard());
});

bot.hears('📥 So‘rovlar', async (ctx) => {
  if (!isAdmin(ctx.from.id)) return;

  ctx.session = null;
  const db = readDb();
  const pendingReaders = db.readers.filter((r) => r.status === 'pending');

  if (!pendingReaders.length) {
    await ctx.reply('📥 Hozircha kutilayotgan so‘rovlar yo‘q.', getAdminMenu(ctx.from.id));
    return;
  }

  for (const reader of pendingReaders) {
    await ctx.reply(
      `🆕 Kutilayotgan so‘rov\n\n` +
        `Kitobxon ID: ${reader.readerId}\n` +
        `Ism: ${reader.firstName}\n` +
        `Familiya: ${reader.lastName}\n` +
        `Telefon: ${reader.phone}\n` +
        `Telegram ID: ${reader.telegramId}`,
      Markup.inlineKeyboard([
        [
          Markup.button.callback('✅ Ruxsat berish', `approve_reader_${reader.telegramId}`),
          Markup.button.callback('❌ Rad etish', `reject_reader_${reader.telegramId}`)
        ]
      ])
    );
  }
});

bot.hears('📚 Kitob tanlash', async (ctx) => {
  const reader = ensureApprovedReader(ctx);
  if (!reader) return;

  if ((reader.depositedCount || 0) === 0) {
    await ctx.reply('Kitob olish uchun avval kamida 1 ta kitob topshiring.', readerMenu());
    return;
  }

  if (getReaderBalance(reader) <= 0) {
    await ctx.reply(
      'Balansingiz yetarli emas. Avval kitob topshiring.',
      readerMenu()
    );
    return;
  }

  ctx.session = { flow: 'take_book_menu' };
  await ctx.reply('Kitobni qanday tanlaysiz?', takeBookMenu());
});

bot.hears('📋 Barcha kitoblar', async (ctx) => {
  const reader = ensureApprovedReader(ctx);
  if (!reader) return;

  if (getReaderBalance(reader) <= 0) {
    await ctx.reply('Balansingiz yetarli emas.', readerMenu());
    return;
  }

  const db = readDb();
  const availableBooks = db.books.filter((b) => b.status === 'available');
  await showAvailableBooks(ctx, availableBooks);
});

bot.hears('🔎 Qidirish', async (ctx) => {
  const reader = ensureApprovedReader(ctx);
  if (!reader) return;

  if (getReaderBalance(reader) <= 0) {
    await ctx.reply('Balansingiz yetarli emas.', readerMenu());
    return;
  }

  ctx.session = { flow: 'search_book_query' };
  await ctx.reply('Kitob nomidan biror soʻz yozing:', backMenu());
});

bot.hears('📥 Kitob topshirish', async (ctx) => {
  const reader = ensureApprovedReader(ctx);
  if (!reader) return;

  ctx.session = { flow: 'deposit_title', depositData: {} };
  await ctx.reply('Topshirayotgan kitob nomini kiriting:', backMenu());
});

bot.hears('📖 Mening kitoblarim', async (ctx) => {
  const reader = ensureApprovedReader(ctx);
  if (!reader) return;

  const db = readDb();
  const depositedBooks = db.books.filter((b) => String(b.ownerTelegramId) === String(ctx.from.id));
  const takenBooks = db.books.filter((b) => String(b.takenByTelegramId) === String(ctx.from.id));

  let text = '📖 Mening kitoblarim\n\n';

  text += 'Topshirgan kitoblarim:\n';
  if (depositedBooks.length) {
    depositedBooks.forEach((book, i) => {
      text += `${i + 1}. ${book.title} - ${book.author}\n`;
    });
  } else {
    text += 'Yoʻq\n';
  }

  text += '\nOlgan kitoblarim:\n';
  if (takenBooks.length) {
    takenBooks.forEach((book, i) => {
      text += `${i + 1}. ${book.title} - ${book.author}`;
      if (book.takenDate) text += ` - ${book.takenDate}`;
      text += '\n';
    });
  } else {
    text += 'Yoʻq\n';
  }

  await ctx.reply(text, readerMenu());
});

bot.hears('⭐ Mening ballarim', async (ctx) => {
  const reader = ensureApprovedReader(ctx);
  if (!reader) return;

  await ctx.reply(
    `⭐ Mening ballarim\n\n` +
      `Topshirgan kitoblar: ${reader.depositedCount || 0}\n` +
      `Olgan kitoblar: ${reader.takenCount || 0}\n` +
      `Balans: ${getReaderBalance(reader)}\n` +
      `Ballar: ${reader.points || 0}`,
    readerMenu()
  );
});

bot.hears('➕ Kitob qoʻshish', async (ctx) => {
  if (!isAdmin(ctx.from.id)) return;

  ctx.session = { flow: 'admin_book_title', adminBook: {} };
  await ctx.reply('Qoʻshiladigan kitob nomini kiriting:', backMenu());
});

bot.hears('📚 Jami kitoblar', async (ctx) => {
  if (!isAdmin(ctx.from.id)) return;

  ctx.session = null;
  const db = readDb();

  if (!db.books.length) {
    await ctx.reply('Jami kitoblar hozircha yoʻq.', getAdminMenu(ctx.from.id));
    return;
  }

  let text = '📚 Jami kitoblar:\n\n';
  db.books.forEach((book, i) => {
    text += `${i + 1}. ${book.title} - ${book.author}\n`;
  });

  await ctx.reply(text, getAdminMenu(ctx.from.id));
});

bot.hears('👥 Jami kitobxonlar', async (ctx) => {
  if (!isAdmin(ctx.from.id)) return;

  ctx.session = null;
  const db = readDb();

  if (!db.readers.length) {
    await ctx.reply('Kitobxonlar hozircha yoʻq.', getAdminMenu(ctx.from.id));
    return;
  }

  let text = '👥 Jami kitobxonlar:\n\n';
  db.readers.forEach((reader) => {
    text += `${reader.readerId} - ${reader.firstName} ${reader.lastName} - ${reader.phone}\n`;
  });

  await ctx.reply(text, getAdminMenu(ctx.from.id));
});

bot.hears('📖 Javondagi kitoblar', async (ctx) => {
  if (!isAdmin(ctx.from.id)) return;

  ctx.session = null;
  const db = readDb();
  const books = db.books.filter((b) => b.status === 'available');

  if (!books.length) {
    await ctx.reply('Javondagi kitoblar yoʻq.', getAdminMenu(ctx.from.id));
    return;
  }

  let text = '📖 Javondagi kitoblar:\n\n';
  books.forEach((book, i) => {
    text += `${i + 1}. ${book.title} - ${book.author}\n`;
  });

  await ctx.reply(text, getAdminMenu(ctx.from.id));
});

bot.hears('📦 Olib ketilgan kitoblar', async (ctx) => {
  if (!isAdmin(ctx.from.id)) return;

  ctx.session = null;
  const db = readDb();
  const books = db.books.filter((b) => b.status === 'taken');

  if (!books.length) {
    await ctx.reply('Olib ketilgan kitoblar yoʻq.', getAdminMenu(ctx.from.id));
    return;
  }

  let text = '📦 Olib ketilgan kitoblar:\n\n';
  books.forEach((book, i) => {
    const reader = db.readers.find((r) => String(r.telegramId) === String(book.takenByTelegramId));
    const readerName = reader ? `${reader.firstName} ${reader.lastName}` : 'Nomaʼlum';
    text += `${i + 1}. ${book.title} - ${readerName} - ${book.takenDate || '-'}\n`;
  });

  await ctx.reply(text, getAdminMenu(ctx.from.id));
});

bot.hears('🏆 Eng faol kitobxon', async (ctx) => {
  if (!isAdmin(ctx.from.id)) return;

  ctx.session = null;
  const db = readDb();

  if (!db.readers.length) {
    await ctx.reply('Kitobxonlar yoʻq.', getAdminMenu(ctx.from.id));
    return;
  }

  const topReader = [...db.readers].sort((a, b) => (b.points || 0) - (a.points || 0))[0];

  await ctx.reply(
    `🏆 Eng faol kitobxon:\n\n${topReader.firstName} ${topReader.lastName} - ${topReader.points || 0} ball`,
    getAdminMenu(ctx.from.id)
  );
});

bot.hears('👑 Admin qoʻshish', async (ctx) => {
  if (!isSuperAdmin(ctx.from.id)) return;

  ctx.session = { flow: 'add_admin' };
  await ctx.reply('Admin qilinadigan Telegram ID ni kiriting:', backMenu());
});

bot.hears('📋 Adminlarni koʻrish', async (ctx) => {
  if (!isSuperAdmin(ctx.from.id)) return;

  ctx.session = null;
  const db = readDb();

  if (!db.admins.length) {
    await ctx.reply('Qoʻshilgan adminlar yoʻq.', superAdminMenu());
    return;
  }

  let text = '📋 Adminlar:\n\n';
  db.admins.forEach((adminId, i) => {
    text += `${i + 1}. ${adminId}\n`;
  });

  await ctx.reply(text, superAdminMenu());
});

bot.hears('❌ Adminni oʻchirish', async (ctx) => {
  if (!isSuperAdmin(ctx.from.id)) return;

  ctx.session = { flow: 'remove_admin' };
  await ctx.reply('Oʻchiriladigan admin Telegram ID sini kiriting:', backMenu());
});

bot.action(/^approve_reader_(\d+)$/, async (ctx) => {
  if (!isAdmin(ctx.from.id)) {
    await ctx.answerCbQuery('Sizda ruxsat yo‘q');
    return;
  }

  const telegramId = ctx.match[1];

  const updated = updateReader(telegramId, (reader) => {
    if (!reader) return reader;
    return { ...reader, status: 'approved' };
  });

  if (!updated) {
    await ctx.answerCbQuery('Kitobxon topilmadi');
    return;
  }

  try {
    await bot.telegram.sendMessage(
      updated.telegramId,
      `📚 Yuksalish kitoblari do'koniga xush kelibsiz!\n\n` +
        `Siz muvaffaqiyatli qoʻshildingiz.\n` +
        `Kerakli bo‘limni tanlang:`,
      readerMenu()
    );
  } catch (e) {
    console.error('Kitobxonga xabar yuborishda xato:', e.message);
  }

  await ctx.editMessageText(
    `✅ Kitobxonga ruxsat berildi\n\n` +
      `Kitobxon ID: ${updated.readerId}\n` +
      `Ism: ${updated.firstName}\n` +
      `Familiya: ${updated.lastName}\n` +
      `Telefon: ${updated.phone}`
  );

  await ctx.answerCbQuery('Ruxsat berildi');
});

bot.action(/^reject_reader_(\d+)$/, async (ctx) => {
  if (!isAdmin(ctx.from.id)) {
    await ctx.answerCbQuery('Sizda ruxsat yo‘q');
    return;
  }

  const telegramId = ctx.match[1];

  const updated = updateReader(telegramId, (reader) => {
    if (!reader) return reader;
    return { ...reader, status: 'blocked' };
  });

  if (!updated) {
    await ctx.answerCbQuery('Kitobxon topilmadi');
    return;
  }

  try {
    await bot.telegram.sendMessage(
      updated.telegramId,
      `❌ So‘rovingiz rad etildi.\n\nBatafsil ma’lumot uchun admin bilan bog‘laning.`,
      Markup.removeKeyboard()
    );
  } catch (e) {
    console.error('Kitobxonga rad etish xabarini yuborishda xato:', e.message);
  }

  await ctx.editMessageText(
    `❌ Kitobxon so‘rovi rad etildi\n\n` +
      `Kitobxon ID: ${updated.readerId}\n` +
      `Ism: ${updated.firstName}\n` +
      `Familiya: ${updated.lastName}\n` +
      `Telefon: ${updated.phone}`
  );

  await ctx.answerCbQuery('Rad etildi');
});

bot.action(/^take_book_(.+)$/, async (ctx) => {
  const reader = ensureApprovedReader(ctx);
  if (!reader) return;

  const bookId = ctx.match[1];
  const db = readDb();

  const bookIndex = db.books.findIndex(
    (b) => String(b.id) === String(bookId) && b.status === 'available'
  );

  if (bookIndex === -1) {
    await ctx.answerCbQuery('Kitob mavjud emas');
    return;
  }

  if (getReaderBalance(reader) <= 0) {
    await ctx.answerCbQuery('Balans yetarli emas');
    return;
  }

  const book = db.books[bookIndex];

  db.books[bookIndex].status = 'taken';
  db.books[bookIndex].takenByTelegramId = ctx.from.id;
  db.books[bookIndex].takenDate = todayStr();
  db.books[bookIndex].overdueNotified = false;

  const readerIndex = db.readers.findIndex((r) => String(r.telegramId) === String(ctx.from.id));
  db.readers[readerIndex].takenCount = (db.readers[readerIndex].takenCount || 0) + 1;
  db.readers[readerIndex].points = (db.readers[readerIndex].points || 0) + 100;

  writeDb(db);

  await sendAdminInfo(
    `📚 Kitob olindi\n\n` +
      `Kitobxon: ${reader.firstName} ${reader.lastName}\n` +
      `Kitobxon ID: ${reader.readerId}\n` +
      `Telefon: ${reader.phone}\n` +
      `Kitob: ${book.title}\n` +
      `Sana: ${todayStr()}`
  );

  ctx.session = null;
  await ctx.answerCbQuery('Kitob olindi');
  await ctx.reply(
    `Siz kitob oldingiz: ${book.title}\nSizga 100 ball berildi.`,
    readerMenu()
  );
});

bot.command('myid', async (ctx) => {
  await ctx.reply(`Sizning Telegram ID raqamingiz: ${ctx.from.id}`);
});

bot.hears('/myid', async (ctx) => {
  await ctx.reply(`Sizning Telegram ID raqamingiz: ${ctx.from.id}`);
});

bot.on('text', async (ctx) => {
  const flow = ctx.session?.flow;
  const text = normalizeText(ctx.message.text);

  if (!flow) return;

  if (flow === 'register_first_name') {
    ctx.session.registerData.firstName = text;
    ctx.session.flow = 'register_last_name';
    await ctx.reply('Familiyangizni kiriting:', backMenu());
    return;
  }

  if (flow === 'register_last_name') {
    ctx.session.registerData.lastName = text;
    ctx.session.flow = 'register_phone';
    await ctx.reply('Telefon raqamingizni kiriting:', backMenu());
    return;
  }

  if (flow === 'register_phone') {
    const db = readDb();

    const newReader = {
      readerId: generateReaderId(db),
      telegramId: ctx.from.id,
      username: ctx.from.username || '',
      firstName: ctx.session.registerData.firstName,
      lastName: ctx.session.registerData.lastName,
      phone: text,
      status: 'pending',
      depositedCount: 0,
      takenCount: 0,
      points: 0,
      joinedDate: todayStr()
    };

    db.readers.push(newReader);
    writeDb(db);
    ctx.session = null;

    await sendReaderRequestToAdmins(newReader);

    await ctx.reply(
      'Arizangiz yuborildi. Admin ruxsatini kuting.',
      Markup.removeKeyboard()
    );
    return;
  }

  if (flow === 'deposit_title') {
    ctx.session.depositData.title = text;
    ctx.session.flow = 'deposit_author';
    await ctx.reply('Muallifini kiriting:', backMenu());
    return;
  }

  if (flow === 'deposit_author') {
    ctx.session.depositData.author = text;
    ctx.session.flow = 'deposit_condition';
    await ctx.reply('Kitob holatini kiriting:', backMenu());
    return;
  }

  if (flow === 'deposit_condition') {
    const reader = ensureApprovedReader(ctx);
    if (!reader) return;

    const title = ctx.session.depositData.title;
    const author = ctx.session.depositData.author;
    const condition = text;
    const db = readDb();

    db.books.push({
      id: generateBookId(),
      title,
      author,
      condition,
      status: 'available',
      ownerTelegramId: ctx.from.id,
      addedDate: todayStr(),
      takenByTelegramId: null,
      takenDate: null,
      overdueNotified: false
    });

    const readerIndex = db.readers.findIndex((r) => String(r.telegramId) === String(ctx.from.id));
    db.readers[readerIndex].depositedCount = (db.readers[readerIndex].depositedCount || 0) + 1;

    writeDb(db);
    ctx.session = null;

    await sendAdminInfo(
      `📥 Kitob topshirildi\n\n` +
        `Kitobxon: ${reader.firstName} ${reader.lastName}\n` +
        `Kitobxon ID: ${reader.readerId}\n` +
        `Telefon: ${reader.phone}\n` +
        `Kitob: ${title}\n` +
        `Muallif: ${author}\n` +
        `Holati: ${condition}`
    );

    await ctx.reply('Kitob muvaffaqiyatli topshirildi.', readerMenu());
    return;
  }

  if (flow === 'search_book_query') {
    const reader = ensureApprovedReader(ctx);
    if (!reader) return;

    const query = text.toLowerCase();
    const db = readDb();

    const matchedBooks = db.books.filter((b) => {
      if (b.status !== 'available') return false;
      const title = String(b.title || '').toLowerCase();
      const author = String(b.author || '').toLowerCase();
      return title.includes(query) || author.includes(query);
    });

    await showAvailableBooks(ctx, matchedBooks);
    return;
  }

  if (flow === 'admin_book_title') {
    ctx.session.adminBook.title = text;
    ctx.session.flow = 'admin_book_author';
    await ctx.reply('Muallifini kiriting:', backMenu());
    return;
  }

  if (flow === 'admin_book_author') {
    ctx.session.adminBook.author = text;
    ctx.session.flow = 'admin_book_condition';
    await ctx.reply('Kitob holatini kiriting:', backMenu());
    return;
  }

  if (flow === 'admin_book_condition') {
    const db = readDb();

    db.books.push({
      id: generateBookId(),
      title: ctx.session.adminBook.title,
      author: ctx.session.adminBook.author,
      condition: text,
      status: 'available',
      ownerTelegramId: null,
      addedDate: todayStr(),
      takenByTelegramId: null,
      takenDate: null,
      overdueNotified: false
    });

    writeDb(db);
    ctx.session = null;

    await ctx.reply('Kitob javonga qoʻshildi.', getAdminMenu(ctx.from.id));
    return;
  }

  if (flow === 'add_admin') {
    if (!isSuperAdmin(ctx.from.id)) return;

    const db = readDb();

    if (SUPER_ADMIN_IDS.includes(text)) {
      ctx.session = null;
      await ctx.reply('Bu ID allaqachon super admin.', superAdminMenu());
      return;
    }

    if (!db.admins.includes(text)) db.admins.push(text);
    writeDb(db);
    ctx.session = null;

    await ctx.reply(`Admin qoʻshildi: ${text}`, superAdminMenu());
    return;
  }

  if (flow === 'remove_admin') {
    if (!isSuperAdmin(ctx.from.id)) return;

    const db = readDb();
    db.admins = db.admins.filter((id) => String(id) !== text);
    writeDb(db);
    ctx.session = null;

    await ctx.reply(`Admin oʻchirildi: ${text}`, superAdminMenu());
    return;
  }
});

bot.catch((err, ctx) => {
  console.error('Bot xatosi:', err);
  ctx.reply('Xatolik yuz berdi.').catch(() => {});
});

bot.launch().then(async () => {
  await checkOverdueBooks();
  console.log("Yuksalish kitoblari boti ishga tushdi.");
});

setInterval(() => {
  checkOverdueBooks().catch((e) => {
    console.error('Overdue check xato:', e.message);
  });
}, 1000 * 60 * 60 * 6);

process.once('SIGINT', () => bot.stop('SIGINT'));
process.once('SIGTERM', () => bot.stop('SIGTERM'));