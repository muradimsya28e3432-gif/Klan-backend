const crypto = require('crypto'); // HMAC imza yoxlaması
const Stripe = require('stripe'); // Stripe SDK
const env = require('../config/env'); // konfiqurasiya
const PaymentOrder = require('../models/PaymentOrder'); // sifariş modeli
const walletService = require('./walletService'); // balans əməliyyatları
const ApiError = require('../utils/ApiError'); // xəta sinfi

const notifyTopup = (userId, amount, ok, orderId) => require('./notificationService').notify(userId, { // YENİ: bildiriş mərkəzi
  category: 'transaction', type: ok ? 'topup_paid' : 'topup_failed',
  title: ok ? `Balans artırıldı: +${(amount / 100).toFixed(2)} AZN` : 'Ödəniş alınmadı',
  data: { orderId },
}).catch(() => {});

const ID_RE = /^[a-f\d]{24}$/i;
let stripeClient = null;
const getStripe = () => {
  if (!env.STRIPE_SECRET_KEY) throw new ApiError(503, 'Stripe qurulmayıb');
  if (!stripeClient) stripeClient = new Stripe(env.STRIPE_SECRET_KEY, { maxNetworkRetries: 2 });
  return stripeClient;
};

async function createTopUp(userId, amount) { // balans artırma sifarişi
  if (!Number.isSafeInteger(amount) || amount < env.MIN_TOPUP || amount > env.MAX_TOPUP) {
    throw new ApiError(400, `Məbləğ ${env.MIN_TOPUP / 100} - ${env.MAX_TOPUP / 100} AZN arasında olmalıdır`);
  }
  if (env.STRIPE_SECRET_KEY) return createStripeTopUp(userId, amount);
  if (!env.PAYMENT_PAGE_URL) throw new ApiError(503, 'Ödəniş sistemi hələ qurulmayıb'); // YENİ: saxta səhifəyə yönləndirmə olmasın
  const order = await PaymentOrder.create({ user: userId, amount });
  const paymentUrl = `${env.PAYMENT_PAGE_URL}?order=${order._id}&amount=${order.amount}`;
  return { orderId: order._id, amount: order.amount, paymentUrl };
}

async function createStripeTopUp(userId, amount) { // Stripe Checkout sessiyası (kart məlumatı bizə gəlmir)
  if (!env.CLIENT_URL) throw new ApiError(500, 'CLIENT_URL / CORS_ORIGINS təyin olunmayıb');
  const order = await PaymentOrder.create({ user: userId, amount, provider: 'stripe' });
  try {
    const session = await getStripe().checkout.sessions.create({
      mode: 'payment',
      client_reference_id: String(order._id),
      line_items: [{ quantity: 1, price_data: { currency: env.STRIPE_CURRENCY, unit_amount: amount, product_data: { name: 'Balans artırma' } } }],
      metadata: { orderId: String(order._id), userId: String(userId) },
      success_url: `${env.CLIENT_URL}/wallet?payment=success&order=${order._id}`,
      cancel_url: `${env.CLIENT_URL}/wallet?payment=cancel&order=${order._id}`,
      expires_at: Math.floor(Date.now() / 1000) + 30 * 60,
    }, { idempotencyKey: `topup-${order._id}` });
    await PaymentOrder.updateOne({ _id: order._id }, { $set: { providerRef: session.id } });
    return { orderId: order._id, amount, paymentUrl: session.url };
  } catch (e) {
    await PaymentOrder.updateOne({ _id: order._id, status: 'pending' }, { $set: { status: 'failed' } });
    console.error('❌ Stripe sessiya xətası:', e.message);
    throw new ApiError(502, 'Ödəniş sistemi ilə əlaqə qurulmadı');
  }
}

function constructStripeEvent(rawBody, signature) {
  if (!Buffer.isBuffer(rawBody) || typeof signature !== 'string') throw new Error('Yanlış sorğu');
  return getStripe().webhooks.constructEvent(rawBody, signature, env.STRIPE_WEBHOOK_SECRET);
}

async function handleStripeEvent(event) {
  const types = ['checkout.session.completed', 'checkout.session.async_payment_succeeded', 'checkout.session.async_payment_failed', 'checkout.session.expired'];
  if (!types.includes(event.type)) return { ignored: true };
  const s = event.data.object;
  const orderId = s.metadata && s.metadata.orderId;
  if (!orderId || !ID_RE.test(orderId)) return { ignored: true };

  if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
    if (s.payment_status !== 'paid') return { ignored: true };
    if (String(s.currency).toLowerCase() !== env.STRIPE_CURRENCY) { console.error(`⚠️ Valyuta uyğunsuzluğu: ${orderId}`); return { ignored: true }; }
    const ref = typeof s.payment_intent === 'string' ? s.payment_intent : s.id;
    return processPaid(orderId, s.amount_total, ref);
  }
  await processFailed(orderId);
  return { processed: true };
}

function verifySignature(rawBody, signature) { // köhnə ümumi webhook imzası
  if (!Buffer.isBuffer(rawBody) || typeof signature !== 'string') return false;
  const expected = crypto.createHmac('sha256', env.PAYMENT_WEBHOOK_SECRET).update(rawBody).digest();
  const given = Buffer.from(signature, 'hex');
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

async function processPaid(orderId, amount, providerRef) {
  const order = await PaymentOrder.findOneAndUpdate(
    { _id: orderId, status: 'pending', amount },
    { $set: { status: 'paid', paidAt: new Date(), providerRef: String(providerRef || '').slice(0, 100) } },
    { new: true },
  );
  if (!order) {
    const done = await PaymentOrder.findOne({ _id: orderId, status: 'paid', amount });
    if (done) await walletService.credit(done.user, done.amount, 'topup', { refId: String(done._id), key: `topup:${done._id}` });
    return { processed: false };
  }
  const r = await walletService.credit(order.user, order.amount, 'topup', { refId: String(order._id), key: `topup:${order._id}` });
  if (!r.duplicate) notifyTopup(order.user, order.amount, true, order._id);
  return { processed: true };
}

async function processFailed(orderId) {
  const o = await PaymentOrder.findOneAndUpdate({ _id: orderId, status: 'pending' }, { $set: { status: 'failed' } }, { new: true });
  if (o) notifyTopup(o.user, o.amount, false, o._id);
}

async function devConfirm(orderId, userId) { // yalnız test
  if (!env.ALLOW_DEV_PAYMENTS) throw new ApiError(403, 'Test ödənişi söndürülüb');
  const order = await PaymentOrder.findOne({ _id: orderId, user: userId, status: 'pending' });
  if (!order) throw new ApiError(404, 'Sifariş tapılmadı');
  return processPaid(order._id, order.amount, 'dev-test');
}

const listOrders = (userId, limit = 20) => PaymentOrder.find({ user: userId }).sort({ createdAt: -1 }).limit(limit).select('amount status provider paidAt createdAt').lean();

module.exports = { createTopUp, verifySignature, constructStripeEvent, handleStripeEvent, processPaid, processFailed, devConfirm, listOrders };