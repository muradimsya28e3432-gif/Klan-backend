const path = require('path'); // fayl yollarını əməliyyat sistemindən asılı olmadan birləşdirir
const dotenv = require('dotenv'); // config.env faylındakı dəyişənləri process.env-ə yükləyir

dotenv.config({ path: path.join(__dirname, 'config.env') }); // config.env faylını bu qovluqdan oxuyuruq

const REQUIRED = ['MONGO_URI', 'JWT_SECRET', 'CARD_ENC_KEY', 'PAYMENT_WEBHOOK_SECRET']; // mütləq olmalı dəyişənlər
const missing = REQUIRED.filter((key) => !process.env[key]); // çatışmayanları tapırıq
if (missing.length > 0) { // əgər çatışan varsa
  console.error(`❌ config.env-də çatışmayan dəyişənlər: ${missing.join(', ')}`);
  process.exit(1); // serveri işə salmırıq (təhlükəsiz başlanğıc üçün)
}

if (process.env.JWT_SECRET.length < 32) { // zəif JWT açarının qarşısını alırıq
  console.error('❌ JWT_SECRET ən azı 32 simvol olmalıdır!');
  process.exit(1);
}

if (!/^[0-9a-fA-F]{64}$/.test(process.env.CARD_ENC_KEY)) { // AES-256 üçün düz 32 bayt (64 hex) lazımdır
  console.error('❌ CARD_ENC_KEY 64 simvolluq hex olmalıdır!');
  process.exit(1);
}

const toInt = (value, fallback) => { const n = parseInt(value, 10); return Number.isFinite(n) ? n : fallback; }; // mətn → tam ədəd
const toFloat = (value, fallback) => { const n = parseFloat(value); return Number.isFinite(n) ? n : fallback; }; // mətn → onluq ədəd
const toBool = (value) => String(value).toLowerCase() === 'true'; // "true" → true

// Nümunə dəyərlər ("BURA_YAZIN", "example.com") real açar kimi qəbul olunmur: yoxsa server saxta açarla ödəniş açmağa çalışar
const PLACEHOLDER_RE = /BURA_YAZIN|CHANGE_ME|example\.com/i;
const optional = (key) => {
  const v = String(process.env[key] || '').trim();
  if (v && PLACEHOLDER_RE.test(v)) { console.warn(`⚠️ ${key} nümunə dəyərdir, nəzərə alınmır`); return ''; }
  return v;
};

const NODE_ENV = process.env.NODE_ENV || 'development'; // cari mühit
const CORS_ORIGINS = (process.env.CORS_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean); // icazəli saytlar

const STRIPE_SECRET_KEY = optional('STRIPE_SECRET_KEY'); // Stripe gizli açarı (sk_test_... / sk_live_...)
const STRIPE_WEBHOOK_SECRET = optional('STRIPE_WEBHOOK_SECRET'); // Stripe webhook imza açarı (whsec_...)
if (STRIPE_SECRET_KEY && !STRIPE_WEBHOOK_SECRET) { // açar var, webhook açarı yoxdur → pul balansa düşməz
  console.error('❌ STRIPE_SECRET_KEY verilib, amma STRIPE_WEBHOOK_SECRET yoxdur!');
  process.exit(1);
}
if (NODE_ENV === 'production' && STRIPE_SECRET_KEY.startsWith('sk_test_')) { // test açarı ilə canlı işləməsin
  console.error('❌ Production-da sk_test_ açarı işlədilə bilməz!');
  process.exit(1);
}
const PAYMENT_PAGE_URL = optional('PAYMENT_PAGE_URL'); // köhnə ödəniş səhifəsi (Stripe yoxdursa)
if (!STRIPE_SECRET_KEY && !PAYMENT_PAGE_URL) console.warn('⚠️ Ödəniş provayderi qurulmayıb: balans artırma 503 qaytaracaq');

// YENİ: döyüşlərdə pul modeli
//  support (standart) — hədiyyələr yalnız dəstəkdir: xal qazandırır, platforma gəliri olur, dəstəkçilərə pul ödənmir.
//                       Pul mükafatı yalnız turnirin əvvəlcədən açıqlanan sabit fondundan verilir.
//  pool   (köhnə)     — qalib tərəfin dəstəkçiləri fondu bölüşür. ⚠️ Mərc kimi qiymətləndirilə bilər, hüquqşünasla yoxlayın.
const BATTLE_PAYOUT_MODE = String(process.env.BATTLE_PAYOUT_MODE || 'support').trim().toLowerCase() === 'pool' ? 'pool' : 'support';
if (BATTLE_PAYOUT_MODE === 'pool') console.warn('⚠️ BATTLE_PAYOUT_MODE=pool: dəstəkçilərə pul ödənişi aktivdir');

// YENİ: e-poçt (SMTP) və SMS təsdiqi. Açar yoxdursa funksiya söndürülü qalır (server işləməyə davam edir)
const SMTP_HOST = optional('SMTP_HOST');
const MAIL_FROM = optional('MAIL_FROM') || optional('SMTP_USER');
const SMS_PROVIDER = optional('SMS_PROVIDER').toLowerCase(); // hazırda: twilio
if (!SMTP_HOST) console.warn('⚠️ SMTP qurulmayıb: e-poçt təsdiqi söndürülüb');

module.exports = Object.freeze({ // dəyişdirilə bilməyən konfiqurasiya obyekti
  NODE_ENV,
  isProd: NODE_ENV === 'production',
  PORT: toInt(process.env.PORT, 5000),
  MONGO_URI: process.env.MONGO_URI,
  JWT_SECRET: process.env.JWT_SECRET,
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN || '7d',
  CORS_ORIGINS,
  TRUST_PROXY: toBool(process.env.TRUST_PROXY),
  CARD_ENC_KEY: Buffer.from(process.env.CARD_ENC_KEY, 'hex'),
  PAYMENT_WEBHOOK_SECRET: process.env.PAYMENT_WEBHOOK_SECRET,
  PAYMENT_PAGE_URL,
  STRIPE_SECRET_KEY,
  STRIPE_WEBHOOK_SECRET,
  STRIPE_CURRENCY: (process.env.STRIPE_CURRENCY || 'azn').toLowerCase(),
  CLIENT_URL: (process.env.CLIENT_URL || CORS_ORIGINS[0] || '').replace(/\/$/, ''),
  ALLOW_DEV_PAYMENTS: toBool(process.env.ALLOW_DEV_PAYMENTS) && NODE_ENV !== 'production',
  COMMISSION_PERCENT: Math.min(Math.max(toFloat(process.env.COMMISSION_PERCENT, 20), 0), 100),
  PAYOUT_FEE_PERCENT: Math.min(Math.max(toFloat(process.env.PAYOUT_FEE_PERCENT, 2), 0), 100),
  MIN_TOPUP: Math.round(toFloat(process.env.MIN_TOPUP_AZN, 1) * 100),
  MAX_TOPUP: Math.round(toFloat(process.env.MAX_TOPUP_AZN, 500) * 100),
  MIN_PAYOUT: Math.round(toFloat(process.env.MIN_PAYOUT_AZN, 10) * 100),
  SCHEDULER_INTERVAL_MS: Math.max(toInt(process.env.SCHEDULER_INTERVAL_MS, 15000), 5000), // döyüş/turnir taymeri
  BATTLE_PAYOUT_MODE, // YENİ: support | pool
  DISPUTE_WINDOW_MIN: Math.min(Math.max(toInt(process.env.DISPUTE_WINDOW_MIN, 15), 0), 1440), // YENİ: nəticəyə etiraz müddəti (0 = dərhal yekunlaşır)
  CITY_CHANGE_DAYS: Math.min(Math.max(toInt(process.env.CITY_CHANGE_DAYS, 30), 0), 365), // profil şəhərini neçə gündən bir dəyişmək olar
  // ---------- YENİ: təhlükəsizlik ----------
  APP_NAME: process.env.APP_NAME || 'KLAn.AZ', // 2FA tətbiqində və məktublarda görünən ad
  MAX_ACCOUNTS_PER_IP: Math.min(Math.max(toInt(process.env.MAX_ACCOUNTS_PER_IP, 3), 1), 100), // bir IP-dən 24 saatda qeydiyyat limiti
  LOGIN_MAX_FAILS: Math.min(Math.max(toInt(process.env.LOGIN_MAX_FAILS, 5), 3), 20), // bu qədər səhv şifrədən sonra hesab müvəqqəti kilidlənir
  LOGIN_LOCK_MIN: Math.min(Math.max(toInt(process.env.LOGIN_LOCK_MIN, 15), 1), 1440), // kilid müddəti (dəqiqə)
  REQUIRE_VERIFIED_FOR_PAYOUT: toBool(process.env.REQUIRE_VERIFIED_FOR_PAYOUT), // pul çıxarmaq üçün təsdiqlənmiş e-poçt/telefon
  SMTP: Object.freeze({
    host: SMTP_HOST,
    port: toInt(process.env.SMTP_PORT, 587),
    secure: toBool(process.env.SMTP_SECURE), // 465 portu üçün true
    user: optional('SMTP_USER'),
    pass: optional('SMTP_PASS'),
  }),
  MAIL_FROM,
  SMS_PROVIDER,
  TWILIO_ACCOUNT_SID: optional('TWILIO_ACCOUNT_SID'),
  TWILIO_AUTH_TOKEN: optional('TWILIO_AUTH_TOKEN'),
  TWILIO_FROM: optional('TWILIO_FROM'),
});