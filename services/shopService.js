// Virtual mağaza: fərdi kosmetika (avatar, çərçivə, nişan, ad rəngi, titul, çat balonu) və KLAN kosmetikası (çərçivə, banner, nişan, rəng).
// YENİ: kolleksiyalar (mövsümi / məhdud satış müddəti), müddətli əşyalar (N gün) və uzatma, vaxtı bitəndə avtomatik çıxarılma.
const mongoose = require('mongoose'); // ID yoxlaması
const ShopItem = require('../models/ShopItem'); // kataloq
const UserItem = require('../models/UserItem'); // fərdi inventar
const ClanItem = require('../models/ClanItem'); // YENİ: klan inventarı
const User = require('../models/User'); // istifadəçi
const Clan = require('../models/Clan'); // YENİ: klan
const walletService = require('./walletService'); // balans
const revenueService = require('./revenueService'); // platforma gəliri
const { roleOf } = require('../utils/clanPerms'); // YENİ: klan rolları
const ApiError = require('../utils/ApiError'); // xəta sinfi

const TYPES = ['avatar', 'frame', 'badge', 'nameColor', 'title', 'bubble']; // fərdi
const CLAN_TYPES = ['clanFrame', 'clanBanner', 'clanBadge', 'clanColor']; // YENİ: klan
const ALL_TYPES = [...TYPES, ...CLAN_TYPES];
const CLAN_SLOT = { clanFrame: 'frame', clanBanner: 'banner', clanBadge: 'badge', clanColor: 'color' }; // Clan.equipped sahəsi
const CLAN_MANAGERS = ['leader', 'deputy']; // klan üçün ala / geyindirə bilənlər
const DAY = 24 * 3600 * 1000;
const STYLE_RE = /^[a-z0-9_-]{2,40}$/; // frontend-də hazır üslub açarı
const HTTPS_RE = /^https:\/\/\S+$/i;
const lazyNotify = () => require('./notificationService');

function validateValue(type, value) { // növə görə dəyər yoxlaması
  const v = String(value || '').trim();
  const styleOrUrl = STYLE_RE.test(v) || (HTTPS_RE.test(v) && v.length <= 300);
  const emoji = v.length >= 1 && [...v].length <= 8;
  const hex = /^#[0-9a-fA-F]{6}$/.test(v);
  const ok = {
    avatar: styleOrUrl, frame: styleOrUrl, bubble: styleOrUrl, nameColor: hex, badge: emoji,
    title: v.length >= 2 && v.length <= 24 && !/[\u0000-\u001F\u007F<>]/.test(v),
    clanFrame: styleOrUrl, clanBanner: styleOrUrl, clanBadge: emoji, clanColor: hex,
  }[type];
  if (!ok) throw new ApiError(400, `"${type}" üçün dəyər yanlışdır`);
  return v;
}

const onSale = (i, now = new Date()) => !!i.active && (!i.availableFrom || new Date(i.availableFrom) <= now) && (!i.availableUntil || new Date(i.availableUntil) > now);
const isExpired = (row, now = new Date()) => !!(row && row.expiresAt && new Date(row.expiresAt) <= now);

// ---------- Yaddaş keşi (profil göstərmək üçün sinxron oxuma) ----------
let cache = new Map();
async function refreshCache() {
  const items = await ShopItem.find().select('name type value rarity').lean();
  cache = new Map(items.map((i) => [String(i._id), i]));
}

const short = (it) => (it ? { id: it._id, name: it.name, value: it.value, rarity: it.rarity } : null);

function cosmeticsOf(user) { // istifadəçinin geyindirdiyi əşyalar (profil, axtarış, reytinq üçün)
  const eq = (user && user.equipped) || {};
  return Object.fromEntries(TYPES.map((t) => [t, short(eq[t] ? cache.get(String(eq[t])) : null)]));
}

function clanCosmeticsOf(clan) { // YENİ: klanın vizual əşyaları
  const eq = (clan && clan.equipped) || {};
  return Object.fromEntries(Object.values(CLAN_SLOT).map((slot) => [slot, short(eq[slot] ? cache.get(String(eq[slot])) : null)]));
}

const itemDTO = (i, extra = {}) => ({
  id: i._id, code: i.code, name: i.name, description: i.description, type: i.type, scope: CLAN_TYPES.includes(i.type) ? 'clan' : 'user',
  value: i.value, price: i.price, rarity: i.rarity, minLevel: i.minLevel, stock: i.stock ?? null, left: i.stock != null ? Math.max(0, i.stock - i.sold) : null,
  collection: i.collectionName || null, season: i.season ?? null, availableFrom: i.availableFrom || null, availableUntil: i.availableUntil || null,
  durationDays: i.durationDays || null, onSale: onSale(i), active: i.active, ...extra,
});

// ---------- İstifadəçi ----------

async function catalog(userId, type, collection) { // satışda olan əşyalar + "mənimdir / geyinmişəm / bitmə vaxtı" bayraqları
  const now = new Date();
  const filter = {
    active: true, type: type ? type : { $in: TYPES },
    $and: [{ $or: [{ availableFrom: null }, { availableFrom: { $lte: now } }] }, { $or: [{ availableUntil: null }, { availableUntil: { $gt: now } }] }],
    ...(collection ? { collectionName: collection } : {}),
  };
  if (type && CLAN_TYPES.includes(type)) throw new ApiError(400, 'Klan əşyaları üçün /api/shop/clan istifadə edin');
  const [items, owned, me] = await Promise.all([
    ShopItem.find(filter).sort({ type: 1, sort: 1, price: 1 }).lean(),
    UserItem.find({ user: userId }).select('item expiresAt').lean(),
    User.findById(userId).select('equipped level').lean(),
  ]);
  const ownedMap = new Map(owned.map((o) => [String(o.item), o]));
  const eq = (me && me.equipped) || {};
  return items.map((i) => {
    const o = ownedMap.get(String(i._id));
    const active = !!o && !isExpired(o, now);
    return itemDTO(i, {
      owned: active, expiresAt: o ? o.expiresAt || null : null, renewable: !!i.durationDays && !!o,
      equipped: String(eq[i.type] || '') === String(i._id), locked: !!me && me.level < i.minLevel,
    });
  });
}

async function collections() { // YENİ: kolleksiyalar (mövsümi / məhdud)
  const now = new Date();
  const rows = await ShopItem.aggregate([
    { $match: { active: true, collectionName: { $nin: ['', null] } } },
    { $group: { _id: '$collectionName', items: { $sum: 1 }, season: { $max: '$season' }, from: { $min: '$availableFrom' }, until: { $max: '$availableUntil' } } },
    { $sort: { until: -1, _id: 1 } },
  ]);
  return rows.map((r) => ({ name: r._id, items: r.items, season: r.season ?? null, availableFrom: r.from || null, availableUntil: r.until || null, onSale: (!r.from || r.from <= now) && (!r.until || r.until > now) }));
}

async function inventory(userId) {
  const now = new Date();
  const [rows, me] = await Promise.all([
    UserItem.find({ user: userId }).sort({ createdAt: -1 }).populate('item').lean(),
    User.findById(userId).select('equipped').lean(),
  ]);
  const eq = (me && me.equipped) || {};
  return rows.filter((r) => r.item).map((r) => ({
    ...itemDTO(r.item), boughtAt: r.createdAt, paid: r.price, expiresAt: r.expiresAt || null, expired: isExpired(r, now),
    equipped: String(eq[r.item.type] || '') === String(r.item._id),
  }));
}

async function reserveStock(item) { // atomik stok rezervi (limitlidirsə)
  if (item.stock == null) return false;
  const r = await ShopItem.updateOne({ _id: item._id, active: true, $expr: { $lt: ['$sold', '$stock'] } }, { $inc: { sold: 1 } });
  if (r.modifiedCount !== 1) throw new ApiError(409, 'Əşya tükənib');
  return true;
}

const newExpiry = (item, current) => { // müddətli əşya: aktivdirsə üstünə gəlir (uzatma), bitibsə indidən sayılır
  if (!item.durationDays) return null;
  const base = current && new Date(current) > new Date() ? new Date(current).getTime() : Date.now();
  return new Date(base + item.durationDays * DAY);
};

async function loadForSale(itemId) {
  if (!mongoose.isValidObjectId(itemId)) throw new ApiError(400, 'Yanlış ID');
  const item = await ShopItem.findOne({ _id: itemId, active: true }).lean();
  if (!item) throw new ApiError(404, 'Əşya tapılmadı');
  if (!onSale(item)) throw new ApiError(409, item.availableFrom && new Date(item.availableFrom) > new Date() ? 'Bu əşyanın satışı hələ başlamayıb' : 'Bu əşyanın satış müddəti bitib');
  return item;
}

// ümumi alış axını: stok → balans → inventar; xəta olarsa hamısı geri qaytarılır
async function purchase({ payerId, item, existing, write }) {
  const renew = !!existing;
  if (renew && !item.durationDays && !isExpired(existing)) throw new ApiError(409, 'Bu əşya artıq sizindir');
  const limited = renew ? false : await reserveStock(item); // uzatma stokdan yer tutmur
  let debited = false;
  let balance = null;
  try {
    if (item.price > 0) {
      balance = await walletService.debit(payerId, item.price, 'shop', { itemName: item.name, refId: String(item._id) });
      debited = true;
    }
    await write(newExpiry(item, existing && existing.expiresAt));
  } catch (e) {
    if (debited) await walletService.credit(payerId, item.price, 'refund', { itemName: item.name, refId: String(item._id), key: walletService.newKey('shoprefund') });
    if (limited) await ShopItem.updateOne({ _id: item._id, sold: { $gt: 0 } }, { $inc: { sold: -1 } });
    if (e.code === 11000) throw new ApiError(409, 'Bu əşya artıq sizindir');
    throw e;
  }
  if (!limited && !renew) await ShopItem.updateOne({ _id: item._id }, { $inc: { sold: 1 } }); // statistika
  if (item.price > 0) await revenueService.addRevenue(item.price); // tam məbləğ platforma gəliridir
  if (balance === null) balance = (await User.findById(payerId).select('balance').lean()).balance;
  return { balance, renewed: renew };
}

async function buy(userId, itemId) { // fərdi əşya: alış və ya uzatma
  const item = await loadForSale(itemId);
  if (CLAN_TYPES.includes(item.type)) throw new ApiError(400, 'Bu klan əşyasıdır: /api/shop/clan/items/:id/buy');
  const me = await User.findById(userId).select('level').lean();
  if (!me) throw new ApiError(404, 'İstifadəçi tapılmadı');
  if (me.level < item.minLevel) throw new ApiError(403, `Bu əşya üçün ən az ${item.minLevel}-ci səviyyə lazımdır`);
  const existing = await UserItem.findOne({ user: userId, item: item._id }).lean();
  let expiresAt = null;
  const r = await purchase({
    payerId: userId, item, existing,
    write: async (exp) => {
      expiresAt = exp;
      if (existing) await UserItem.updateOne({ _id: existing._id }, { $set: { expiresAt: exp, expiredProcessed: false, price: item.price } });
      else await UserItem.create({ user: userId, item: item._id, price: item.price, expiresAt: exp });
    },
  });
  return { item: itemDTO(item), balance: r.balance, renewed: r.renewed, expiresAt };
}

async function equip(userId, type, itemId) { // geyindir / çıxar (itemId = null)
  if (!TYPES.includes(type)) throw new ApiError(400, 'Növ yanlışdır');
  if (itemId) {
    const owned = await UserItem.findOne({ user: userId, item: itemId }).populate('item', 'type').lean();
    if (!owned || !owned.item) throw new ApiError(404, 'Bu əşya sizdə yoxdur');
    if (owned.item.type !== type) throw new ApiError(400, 'Əşyanın növü uyğun deyil');
    if (isExpired(owned)) throw new ApiError(410, 'Əşyanın müddəti bitib, uzadın');
  }
  const user = await User.findByIdAndUpdate(userId, { $set: { [`equipped.${type}`]: itemId || null } }, { new: true }).select('equipped');
  return { equipped: cosmeticsOf(user) };
}

// ---------- YENİ: klan kosmetikası ----------

async function myManagedClan(user) {
  if (!user.clan) throw new ApiError(403, 'Klanda deyilsiniz');
  const clan = await Clan.findById(user.clan).select('leader name level totalPoints equipped');
  if (!clan) throw new ApiError(404, 'Klan tapılmadı');
  return { clan, canManage: CLAN_MANAGERS.includes(roleOf(clan, user)) };
}

async function clanCatalog(user, type) {
  const now = new Date();
  if (type && !CLAN_TYPES.includes(type)) throw new ApiError(400, 'Növ yanlışdır');
  const filter = {
    active: true, type: type || { $in: CLAN_TYPES },
    $and: [{ $or: [{ availableFrom: null }, { availableFrom: { $lte: now } }] }, { $or: [{ availableUntil: null }, { availableUntil: { $gt: now } }] }],
  };
  const items = await ShopItem.find(filter).sort({ type: 1, sort: 1, price: 1 }).lean();
  let clan = null; let canManage = false; let owned = new Map();
  if (user.clan) {
    ({ clan, canManage } = await myManagedClan(user));
    owned = new Map((await ClanItem.find({ clan: clan._id }).select('item expiresAt').lean()).map((o) => [String(o.item), o]));
  }
  const eq = (clan && clan.equipped) || {};
  return {
    canManage,
    items: items.map((i) => {
      const o = owned.get(String(i._id));
      return itemDTO(i, { owned: !!o && !isExpired(o, now), expiresAt: o ? o.expiresAt || null : null, equipped: String(eq[CLAN_SLOT[i.type]] || '') === String(i._id) });
    }),
  };
}

async function clanInventory(clanId) {
  if (!mongoose.isValidObjectId(clanId)) throw new ApiError(400, 'Yanlış ID');
  const [rows, clan] = await Promise.all([
    ClanItem.find({ clan: clanId }).sort({ createdAt: -1 }).populate('item').populate('buyer', 'username').lean(),
    Clan.findById(clanId).select('equipped').lean(),
  ]);
  if (!clan) throw new ApiError(404, 'Klan tapılmadı');
  const eq = clan.equipped || {};
  return rows.filter((r) => r.item).map((r) => ({
    ...itemDTO(r.item), boughtAt: r.createdAt, buyer: r.buyer ? { id: r.buyer._id, username: r.buyer.username } : null,
    expiresAt: r.expiresAt || null, expired: isExpired(r), equipped: String(eq[CLAN_SLOT[r.item.type]] || '') === String(r.item._id),
  }));
}

async function buyForClan(user, itemId) { // lider / köməkçi öz balansından klan üçün alır
  const { clan, canManage } = await myManagedClan(user);
  if (!canManage) throw new ApiError(403, 'Klan üçün yalnız lider və köməkçi əşya ala bilər');
  const item = await loadForSale(itemId);
  if (!CLAN_TYPES.includes(item.type)) throw new ApiError(400, 'Bu fərdi əşyadır');
  const level = require('./clanService').clanLevel(clan.totalPoints || 0);
  if (level < item.minLevel) throw new ApiError(403, `Klanın ən az ${item.minLevel}-ci səviyyəsi olmalıdır`);
  const existing = await ClanItem.findOne({ clan: clan._id, item: item._id }).lean();
  let expiresAt = null;
  const r = await purchase({
    payerId: user._id, item, existing,
    write: async (exp) => {
      expiresAt = exp;
      if (existing) await ClanItem.updateOne({ _id: existing._id }, { $set: { expiresAt: exp, expiredProcessed: false, buyer: user._id, price: item.price } });
      else await ClanItem.create({ clan: clan._id, item: item._id, buyer: user._id, price: item.price, expiresAt: exp });
    },
  });
  return { item: itemDTO(item), balance: r.balance, renewed: r.renewed, expiresAt };
}

async function equipClan(user, type, itemId) {
  if (!CLAN_TYPES.includes(type)) throw new ApiError(400, 'Növ yanlışdır');
  const { clan, canManage } = await myManagedClan(user);
  if (!canManage) throw new ApiError(403, 'Yalnız lider və köməkçi dəyişə bilər');
  if (itemId) {
    const owned = await ClanItem.findOne({ clan: clan._id, item: itemId }).populate('item', 'type').lean();
    if (!owned || !owned.item) throw new ApiError(404, 'Bu əşya klanda yoxdur');
    if (owned.item.type !== type) throw new ApiError(400, 'Əşyanın növü uyğun deyil');
    if (isExpired(owned)) throw new ApiError(410, 'Əşyanın müddəti bitib, uzadın');
  }
  const updated = await Clan.findByIdAndUpdate(clan._id, { $set: { [`equipped.${CLAN_SLOT[type]}`]: itemId || null } }, { new: true }).select('equipped');
  return { equipped: clanCosmeticsOf(updated) };
}

// ---------- YENİ: müddəti bitən əşyalar (taymer) ----------
async function expireItems(limit = 200) {
  const now = new Date();
  let n = 0;
  const users = await UserItem.find({ expiresAt: { $ne: null, $lte: now }, expiredProcessed: { $ne: true } }).limit(limit).populate('item', 'type name').lean();
  for (const r of users) {
    const claim = await UserItem.updateOne({ _id: r._id, expiredProcessed: { $ne: true }, expiresAt: { $lte: now } }, { $set: { expiredProcessed: true } });
    if (claim.modifiedCount !== 1 || !r.item) continue;
    await User.updateOne({ _id: r.user, [`equipped.${r.item.type}`]: r.item._id }, { $set: { [`equipped.${r.item.type}`]: null } });
    lazyNotify().notify(r.user, { category: 'system', type: 'item_expired', title: `"${r.item.name}" əşyasının müddəti bitdi`, body: 'Mağazadan uzada bilərsiniz', data: { itemId: r.item._id } }).catch(() => {});
    n += 1;
  }
  const clans = await ClanItem.find({ expiresAt: { $ne: null, $lte: now }, expiredProcessed: { $ne: true } }).limit(limit).populate('item', 'type name').lean();
  for (const r of clans) {
    const claim = await ClanItem.updateOne({ _id: r._id, expiredProcessed: { $ne: true }, expiresAt: { $lte: now } }, { $set: { expiredProcessed: true } });
    if (claim.modifiedCount !== 1 || !r.item) continue;
    const slot = CLAN_SLOT[r.item.type];
    if (slot) await Clan.updateOne({ _id: r.clan, [`equipped.${slot}`]: r.item._id }, { $set: { [`equipped.${slot}`]: null } });
    n += 1;
  }
  return n;
}

// ---------- Admin ----------

async function adminList() {
  const items = await ShopItem.find().sort({ active: -1, type: 1, sort: 1, price: 1 }).lean();
  return items.map((i) => itemDTO(i, { sold: i.sold }));
}

function checkWindow(from, until) {
  if (from && until && new Date(from) >= new Date(until)) throw new ApiError(400, 'Satış başlanğıcı sonundan əvvəl olmalıdır');
}

async function adminCreate(body) {
  if (!ALL_TYPES.includes(body.type)) throw new ApiError(400, 'Növ yanlışdır');
  const value = validateValue(body.type, body.value);
  checkWindow(body.availableFrom, body.availableUntil);
  const { collection, ...rest } = body; // API-də "collection", bazada "collectionName"
  try {
    const item = await ShopItem.create({
      ...rest, value, collectionName: collection || '',
      availableFrom: body.availableFrom ? new Date(body.availableFrom) : null,
      availableUntil: body.availableUntil ? new Date(body.availableUntil) : null,
    });
    await refreshCache();
    return itemDTO(item);
  } catch (e) {
    if (e.code === 11000) throw new ApiError(409, 'Bu kod artıq mövcuddur');
    throw e;
  }
}

async function adminUpdate(id, patch) {
  const item = await ShopItem.findById(id);
  if (!item) throw new ApiError(404, 'Əşya tapılmadı');
  if (patch.type && patch.type !== item.type) throw new ApiError(400, 'Növ dəyişdirilə bilməz (geyindirilmiş əşyalar pozular)');
  if (patch.value !== undefined) patch.value = validateValue(item.type, patch.value);
  if (patch.stock != null && patch.stock < item.sold) throw new ApiError(400, `Stok satılmış saydan (${item.sold}) az ola bilməz`);
  if (patch.collection !== undefined) { patch.collectionName = patch.collection || ''; delete patch.collection; }
  for (const k of ['availableFrom', 'availableUntil']) if (patch[k] !== undefined) patch[k] = patch[k] ? new Date(patch[k]) : null;
  checkWindow(patch.availableFrom !== undefined ? patch.availableFrom : item.availableFrom, patch.availableUntil !== undefined ? patch.availableUntil : item.availableUntil);
  Object.assign(item, patch);
  await item.save();
  await refreshCache();
  return itemDTO(item, { sold: item.sold });
}

const DEFAULTS = [ // standart kataloq: çatışmayan kodlar hər işə salınmada əlavə olunur (admin dəyişiklikləri toxunulmur)
  { code: 'avatar_knight', name: 'Cəngavər avatarı', type: 'avatar', value: 'knight', price: 300, rarity: 'rare' },
  { code: 'avatar_wolf', name: 'Qurd avatarı', type: 'avatar', value: 'wolf', price: 300, rarity: 'rare' },
  { code: 'avatar_dragon', name: 'Əjdaha avatarı', type: 'avatar', value: 'dragon', price: 1200, rarity: 'epic', minLevel: 5 },
  { code: 'avatar_phoenix', name: 'Feniks avatarı', type: 'avatar', value: 'phoenix', price: 2500, rarity: 'legendary', minLevel: 10, stock: 100 },
  { code: 'frame_bronze', name: 'Bürünc çərçivə', type: 'frame', value: 'bronze', price: 100, rarity: 'common' },
  { code: 'frame_silver', name: 'Gümüş çərçivə', type: 'frame', value: 'silver', price: 300, rarity: 'rare', minLevel: 3 },
  { code: 'frame_gold', name: 'Qızıl çərçivə', type: 'frame', value: 'gold', price: 800, rarity: 'epic', minLevel: 5 },
  { code: 'frame_flame', name: 'Alovlu çərçivə', type: 'frame', value: 'flame', price: 2000, rarity: 'legendary', minLevel: 10, stock: 100 },
  { code: 'badge_star', name: 'Ulduz nişanı', type: 'badge', value: '⭐', price: 50, rarity: 'common' },
  { code: 'badge_crown', name: 'Tac nişanı', type: 'badge', value: '👑', price: 500, rarity: 'epic', minLevel: 5 },
  { code: 'badge_fire', name: 'Alov nişanı', type: 'badge', value: '🔥', price: 200, rarity: 'rare' },
  { code: 'color_ruby', name: 'Yaqut ad', type: 'nameColor', value: '#E0115F', price: 300, rarity: 'rare' },
  { code: 'color_emerald', name: 'Zümrüd ad', type: 'nameColor', value: '#2ECC71', price: 300, rarity: 'rare' },
  { code: 'color_gold', name: 'Qızılı ad', type: 'nameColor', value: '#F1C40F', price: 1000, rarity: 'epic', minLevel: 5 },
  { code: 'title_warrior', name: 'Döyüşçü titulu', type: 'title', value: 'Döyüşçü', price: 200, rarity: 'common' },
  { code: 'title_legend', name: 'Əfsanə titulu', type: 'title', value: 'Əfsanə', price: 1500, rarity: 'legendary', minLevel: 10 },
  { code: 'bubble_neon', name: 'Neon balon', type: 'bubble', value: 'neon', price: 250, rarity: 'rare' },
  // YENİ: müddətli əşyalar (Neon kolleksiyası, 30 gün)
  { code: 'frame_neon_30d', name: 'Neon çərçivə (30 gün)', type: 'frame', value: 'neon', price: 150, rarity: 'rare', durationDays: 30, collectionName: 'Neon' },
  { code: 'color_neon_30d', name: 'Neon ad (30 gün)', type: 'nameColor', value: '#39FF14', price: 120, rarity: 'rare', durationDays: 30, collectionName: 'Neon' },
  // YENİ: klan kosmetikası
  { code: 'clan_frame_silver', name: 'Klan gümüş çərçivəsi', type: 'clanFrame', value: 'silver', price: 1000, rarity: 'rare' },
  { code: 'clan_frame_gold', name: 'Klan qızıl çərçivəsi', type: 'clanFrame', value: 'gold', price: 3000, rarity: 'epic', minLevel: 3 },
  { code: 'clan_banner_fire', name: 'Alovlu klan banneri', type: 'clanBanner', value: 'fire', price: 1500, rarity: 'rare' },
  { code: 'clan_banner_storm', name: 'Fırtına banneri (30 gün)', type: 'clanBanner', value: 'storm', price: 500, rarity: 'epic', durationDays: 30 },
  { code: 'clan_badge_shield', name: 'Qalxan nişanı', type: 'clanBadge', value: '🛡️', price: 800, rarity: 'rare' },
  { code: 'clan_badge_dragon', name: 'Əjdaha nişanı', type: 'clanBadge', value: '🐉', price: 2500, rarity: 'legendary', minLevel: 5 },
  { code: 'clan_color_royal', name: 'Kral bənövşəyi', type: 'clanColor', value: '#7D3C98', price: 1200, rarity: 'epic' },
];

async function ensureDefaults() { // yalnız olmayan kodları əlavə edir
  for (let i = 0; i < DEFAULTS.length; i += 1) {
    await ShopItem.updateOne({ code: DEFAULTS[i].code }, { $setOnInsert: { ...DEFAULTS[i], sort: i } }, { upsert: true })
      .catch((e) => { if (e.code !== 11000) throw e; });
  }
  await refreshCache();
}

module.exports = {
  TYPES, CLAN_TYPES, ALL_TYPES, validateValue, refreshCache, cosmeticsOf, clanCosmeticsOf,
  catalog, collections, inventory, buy, equip, clanCatalog, clanInventory, buyForClan, equipClan, expireItems,
  adminList, adminCreate, adminUpdate, ensureDefaults,
};