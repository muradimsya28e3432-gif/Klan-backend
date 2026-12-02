const http = require('http'); // HTTP server (socket.io üçün)
const express = require('express'); // express
const helmet = require('helmet'); // təhlükəsizlik başlıqları
const cors = require('cors'); // CORS
const rateLimit = require('express-rate-limit'); // ümumi limit
const env = require('./config/env'); // konfiqurasiya (səhv olarsa serveri dayandırır)
const { connectDB, disconnectDB } = require('./config/db'); // baza
const { notFound, errorHandler } = require('./middleware/error'); // xəta middleware-ləri
const ApiError = require('./utils/ApiError'); // xəta sinfi
const socket = require('./services/socket'); // socket
const duelService = require('./services/duelService'); // duel
const shopService = require('./services/shopService'); // YENİ: mağaza kataloqu
const scheduler = require('./services/scheduler'); // döyüş / turnir taymeri
const notificationService = require('./services/notificationService'); // YENİ: bildiriş mərkəzi
const configService = require('./services/configService'); // YENİ: xal və reytinq qaydaları
const giftCatalogService = require('./services/giftCatalogService'); // YENİ: hədiyyə kataloqu (admin dəyişiklikləri)
const monitorService = require('./services/monitorService'); // YENİ: sorğu statistikası, xəta qeydləri

notificationService.install(); // YENİ: hər canlı hadisə (dostluq istəyi, döyüş çağırışı, hədiyyə ...) bildiriş mərkəzinə də yazılır

const app = express();

app.disable('x-powered-by');
if (env.TRUST_PROXY) app.set('trust proxy', 1); // proxy arxasında düzgün IP

app.use(helmet());
app.use(cors({
  origin: (origin, cb) => {
    if (!origin || env.CORS_ORIGINS.includes(origin)) return cb(null, true); // origin yoxdursa (webhook/curl) və ya siyahıdadırsa
    return cb(new ApiError(403, 'CORS: bu ünvana icazə yoxdur'));
  },
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Signature'],
}));

app.use(rateLimit({ windowMs: 15 * 60 * 1000, limit: 600, standardHeaders: true, legacyHeaders: false, message: { success: false, message: 'Çox sorğu göndərdiniz' } }));

// Stripe webhook XAM body tələb edir: MÜTLƏQ express.json()-dan ƏVVƏL
app.use('/api/payments/stripe-webhook', express.raw({ type: 'application/json', limit: '1mb' }));

app.use(express.json({ limit: '10kb', verify: (req, res, buf) => { req.rawBody = buf; } })); // JSON + köhnə webhook imzası üçün xam body

app.use(monitorService.middleware); // YENİ: marşrut üzrə sorğu sayı, xəta və gecikmə (admin: /api/admin/system/health)

app.get('/health', (req, res) => res.json({ success: true, status: 'ok' }));

app.use('/api/auth', require('./routers/authRouter')); // giriş/qeydiyyat
app.use('/api/home', require('./routers/homeRouter')); // Ana səhifə
app.use('/api/users', require('./routers/userRouter')); // profil, axtarış, izləmə
app.use('/api/clans', require('./routers/clanRouter')); // klanlar
app.use('/api/duels', require('./routers/duelRouter')); // döyüşlər + hədiyyələr (bütün növlər)
app.use('/api/battles', require('./routers/battleRouter')); // YENİ: fərdi və klan döyüşləri (çağırış / qəbul)
app.use('/api/tournaments', require('./routers/tournamentRouter')); // YENİ: turnirlər
app.use('/api/shop', require('./routers/shopRouter')); // virtual mağaza
app.use('/api/gifts', require('./routers/giftRouter')); // YENİ: birbaşa hədiyyələr, kolleksiya, tarixçə
app.use('/api/community', require('./routers/communityRouter')); // YENİ: icma (paylaşım, şərh, reaksiya)
app.use('/api/news', require('./routers/newsRouter')); // YENİ: yeniliklər
app.use('/api/chat', require('./routers/chatRouter')); // mesajlar
app.use('/api/groups', require('./routers/groupRouter')); // qrup çatları
app.use('/api/blocks', require('./routers/blockRouter')); // bloklama
app.use('/api/wallet', require('./routers/walletRouter')); // balans və çıxarış
app.use('/api/payments', require('./routers/paymentRouter')); // ödənişlər
app.use('/api/friends', require('./routers/friendRouter')); // dostluq
app.use('/api/progress', require('./routers/progressRouter')); // XP, nailiyyət, reytinq, mövsüm
app.use('/api/clan-hub', require('./routers/clanHubRouter')); // klan çatı, üzvlər, statistika
app.use('/api/notifications', require('./routers/notificationRouter')); // YENİ: bildiriş mərkəzi
app.use('/api/support', require('./routers/supportRouter')); // YENİ: dəstək müraciətləri
app.use('/api/reports', require('./routers/reportRouter')); // YENİ: istifadəçi / klan / paylaşım / şərh şikayətləri
app.use('/api/security', require('./routers/securityRouter')); // YENİ: cihazlar, 2FA, e-poçt / telefon təsdiqi
app.use('/api/admin/seasons', require('./routers/adminSeasonRouter')); // mövsüm idarəsi ('/api/admin'-dən ƏVVƏL)
app.use('/api/admin', require('./routers/adminRouter')); // admin + moderator paneli (YENİ: səlahiyyətlərə görə)
app.use(notFound);
app.use(errorHandler); // həmişə ən sonda

async function start() {
  await connectDB();
  await duelService.ensureActiveDuel(); // aktiv şəhər dueli
  await shopService.ensureDefaults(); // boş mağazaya standart əşyalar + keş
  await configService.load(); // YENİ: admin tərəfindən dəyişdirilmiş xal qaydaları
  await giftCatalogService.load(); // YENİ: hədiyyə adları / qiymətləri / satışdan çıxarılanlar
  const server = http.createServer(app);
  socket.init(server);
  server.listen(env.PORT, () => console.log(`🚀 Server http://localhost:${env.PORT} ünvanında işləyir (${env.NODE_ENV})`));
  scheduler.start(env.SCHEDULER_INTERVAL_MS); // YENİ: vaxtı bitən döyüşlər, çağırışlar, turnirlər

  let closing = false;
  const shutdown = async (signal) => {
    if (closing) return;
    closing = true;
    console.log(`\n${signal} alındı, server bağlanır...`);
    setTimeout(() => process.exit(1), 10000).unref();
    scheduler.stop();
    await socket.close();
    server.close(async () => {
      await disconnectDB();
      process.exit(0);
    });
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

process.on('unhandledRejection', (reason) => console.error('⚠️ Tutulmayan promise xətası:', reason));
process.on('uncaughtException', (err) => { console.error('💥 Gözlənilməz xəta:', err); process.exit(1); });

if (require.main === module) {
  start().catch((err) => { console.error('❌ Server başlamadı:', err.message); process.exit(1); });
}

module.exports = { app, start };