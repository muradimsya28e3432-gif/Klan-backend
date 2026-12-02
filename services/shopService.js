// Virtual mağaza: kosmetik əşyalar (avatar, çərçivə, nişan, ad rəngi, titul, çat balonu), alış, inventar, geyindirmə
const mongoose = require('mongoose'); // ID yoxlaması
const ShopItem = require('../models/ShopItem'); // kataloq
const UserItem = require('../models/UserItem'); // inventar
const User = require('../models/User'); // istifadəçi
const walletService = require('./walletService'); // balans
const revenueService = require('./revenueService'); // platforma gəliri
const ApiError = require('../utils/ApiError'); // xəta sinfi

const TYPES = ['avatar', 'frame', 'badge', 'nameColor', 'title', 'bubble'];
const STYLE_RE = /^[a-z0-9_-]{2,40}$/; // frontend-də hazır üslub açarı
const HTTPS_RE = /^https:\/\/\S+$/i;

function validateValue(type, value) { // növə görə dəyər yoxlaması
  const v = String(value || '').trim();
  const ok = {
    avatar: STYLE_RE.test(v) || (HTTPS_RE.test(v) && v.length <= 300), // hazır avatar açarı və ya https şəkil
    nameColor: /^#[0-9a-fA-F]{6}$/.test(v),
    badge: v.length >= 1 && [...v].length <= 8,
    title: v.length >= 2 && v.length <= 24 && !/[\u0000-\u001F\u007F<>]/.test(v),
    frame: STYLE_RE.test(v) || (HTTPS_RE.test(v) && v.length <= 300),
    bubble: STYLE_RE.test(v) || (HTTPS_RE.test(v) && v.length <= 300),
  }[type];
  if (!ok) throw new ApiError(400, `"${type}" üçün dəyər yanlışdır`);
  return v;
}

// ---------- Yaddaş keşi (profil göstərmək üçün sinxron oxuma) ----------
let cache = new Map();
async function refreshCache() {
  const items = await ShopItem.find().select('name type value rarity').lean();
  cache = new Map(items.map((i) => [String(i._id), i]));
}

function cosmeticsOf(user) { // istifadəçinin geyindirdiyi əşyalar (profil, axtarış, reytinq üçün)
  const eq = (user && user.equipped) || {};
  const out = {};
  for (const t of TYPES) {
    const it = eq[t] ? cache.get(String(eq[t])) : null;
    out[t] = it ? { id: it._id, name: it.name, value: it.value, rarity: it.rarity } : null;
  }
  return out;
}

const itemDTO = (i, extra = {}) => ({
  id: i._id, code: i.code, name: i.name, description: i.description, type: i.type, value: i.value, price: i.price,
  rarity: i.rarity, minLevel: i.minLevel, stock: i.stock ?? null, left: i.stock != null ? Math.max(0, i.stock - i.sold) : null,
  active: i.active, ...extra,
});

// ---------- İstifadəçi ----------

async function catalog(userId, type) { // aktiv əşyalar + "mənimdir / geyinmişəm" bayraqları
  const [items, owned, me] = await Promise.all([
    ShopItem.find({ active: true, ...(type ? { type } : {}) }).sort({ type: 1, sort: 1, price: 1 }).lean(),
    UserItem.find({ user: userId }).select('item').lean(),
    User.findById(userId).select('equipped level').lean(),
  ]);
  const ownedSet = new Set(owned.map((o) => String(o.item)));
  const eq = (me && me.equipped) || {};
  return items.map((i) => itemDTO(i, {
    owned: ownedSet.has(String(i._id)), equipped: String(eq[i.type] || '') === String(i._id), locked: !!me && me.level < i.minLevel,
  }));
}

async function inventory(userId) {
  const [rows, me] = await Promise.all([
    UserItem.find({ user: userId }).sort({ createdAt: -1 }).populate('item').lean(),
    User.findById(userId).select('equipped').lean(),
  ]);
  const eq = (me && me.equipped) || {};
  return rows.filter((r) => r.item).map((r) => ({
    ...itemDTO(r.item), boughtAt: r.createdAt, paid: r.price, equipped: String(eq[r.item.type] || '') === String(r.item._id),
  }));
}

async function buy(userId, itemId) { // alış: stok rezervi → balansdan çıxma → inventar; xəta olarsa hamısı geri qaytarılır
  if (!mongoose.isValidObjectId(itemId)) throw new ApiError(400, 'Yanlış ID');
  const item = await ShopItem.findOne({ _id: itemId, active: true }).lean();
  if (!item) throw new ApiError(404, 'Əşya tapılmadı');
  const me = await User.findById(userId).select('level').lean();
  if (!me) throw new ApiError(404, 'İstifadəçi tapılmadı');
  if (me.level < item.minLevel) throw new ApiError(403, `Bu əşya üçün ən az ${item.minLevel}-ci səviyyə lazımdır`);
  if (await UserItem.exists({ user: userId, item: item._id })) throw new ApiError(409, 'Bu əşya artıq sizindir');

  const limited = item.stock != null;
  if (limited) { // atomik stok rezervi
    const r = await ShopItem.updateOne({ _id: item._id, active: true, $expr: { $lt: ['$sold', '$stock'] } }, { $inc: { sold: 1 } });
    if (r.modifiedCount !== 1) throw new ApiError(409, 'Əşya tükənib');
  }
  let debited = false;
  let balance = null;
  try {
    if (item.price > 0) {
      balance = await walletService.debit(userId, item.price, 'shop', { itemName: item.name, refId: String(item._id) });
      debited = true;
    }
    await UserItem.create({ user: userId, item: item._id, price: item.price });
  } catch (e) {
    if (debited) await walletService.credit(userId, item.price, 'refund', { itemName: item.name, refId: String(item._id), key: walletService.newKey('shoprefund') });
    if (limited) await ShopItem.updateOne({ _id: item._id, sold: { $gt: 0 } }, { $inc: { sold: -1 } });
    if (e.code === 11000) throw new ApiError(409, 'Bu əşya artıq sizindir');
    throw e;
  }
  if (!limited) await ShopItem.updateOne({ _id: item._id }, { $inc: { sold: 1 } }); // statistika
  if (item.price > 0) await revenueService.addRevenue(item.price); // tam məbləğ platforma gəliridir
  if (balance === null) balance = (await User.findById(userId).select('balance').lean()).balance;
  return { item: itemDTO(item), balance };
}

async function equip(userId, type, itemId) { // geyindir / çıxar (itemId = null)
  if (!TYPES.includes(type)) throw new ApiError(400, 'Növ yanlışdır');
  if (itemId) {
    const owned = await UserItem.findOne({ user: userId, item: itemId }).populate('item', 'type').lean();
    if (!owned || !owned.item) throw new ApiError(404, 'Bu əşya sizdə yoxdur');
    if (owned.item.type !== type) throw new ApiError(400, 'Əşyanın növü uyğun deyil');
  }
  const user = await User.findByIdAndUpdate(userId, { $set: { [`equipped.${type}`]: itemId || null } }, { new: true }).select('equipped');
  return { equipped: cosmeticsOf(user) };
}

// ---------- Admin ----------

async function adminList() {
  const items = await ShopItem.find().sort({ active: -1, type: 1, sort: 1, price: 1 }).lean();
  return items.map((i) => itemDTO(i, { sold: i.sold }));
}

async function adminCreate(body) {
  const value = validateValue(body.type, body.value);
  try {
    const item = await ShopItem.create({ ...body, value });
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
];

async function ensureDefaults() { // yalnız olmayan kodları əlavə edir
  for (let i = 0; i < DEFAULTS.length; i += 1) {
    await ShopItem.updateOne({ code: DEFAULTS[i].code }, { $setOnInsert: { ...DEFAULTS[i], sort: i } }, { upsert: true })
      .catch((e) => { if (e.code !== 11000) throw e; });
  }
  await refreshCache();
}

module.exports = { TYPES, validateValue, refreshCache, cosmeticsOf, catalog, inventory, buy, equip, adminList, adminCreate, adminUpdate, ensureDefaults };