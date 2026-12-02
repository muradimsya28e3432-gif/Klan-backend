// Hədiyyə kataloqu: 10 kateqoriya × 10 növ. Qiymətlər SERVERDƏ təyin olunur, istifadəçi dəyişə bilməz.
// YENİ: admin hər hədiyyənin adını, təsvirini, qiymətini dəyişə və ya söndürə bilər (GiftItem modeli → setOverrides)
const CATEGORIES = [
  { icon: '🌹', name: 'Gül', description: 'Diqqət və rəğbət nişanı' }, // 0
  { icon: '❤️', name: 'Ürək', description: 'Sevgi və dəstək' }, // 1
  { icon: '⭐', name: 'Ulduz', description: 'Parlaq çıxış üçün təşəkkür' }, // 2
  { icon: '🔥', name: 'Alov', description: 'Döyüş ruhunu qızışdırır' }, // 3
  { icon: '👑', name: 'Tac', description: 'Liderə layiq hədiyyə' }, // 4
  { icon: '💎', name: 'Almaz', description: 'Qiymətli və nadir dəstək' }, // 5
  { icon: '🏎️', name: 'Maşın', description: 'Sürətli irəliləyiş arzusu' }, // 6
  { icon: '🏰', name: 'Qəsr', description: 'Güclü qala, möhkəm dəstək' }, // 7
  { icon: '🚀', name: 'Raket', description: 'Zirvəyə doğru!' }, // 8
  { icon: '🌍', name: 'Kainat', description: 'Ən böyük dəstək nişanı' }, // 9
];
const SUB_COUNT = 10; // hər kateqoriyada 10 alt növ (cəmi 100 hədiyyə)
const BASE_PRICE = 10; // baza qiymət: 10 qəpik = 0.10 AZN

let overrides = new Map(); // "kateqoriya:növ" → { name, description, price, active }
const setOverrides = (list) => { overrides = new Map((list || []).map((o) => [`${o.category}:${o.sub}`, o])); };

const valid = (category, sub) => Number.isInteger(category) && Number.isInteger(sub) && category >= 0 && category < CATEGORIES.length && sub >= 0 && sub < SUB_COUNT;

function baseGift(category, sub) { // dəyişdirilməmiş standart hədiyyə
  const c = CATEGORIES[category];
  return { category, sub, icon: c.icon, name: `${c.icon} ${c.name} Növ ${sub + 1}`, description: c.description, price: (sub + 1) * BASE_PRICE, active: true };
}

function fullGift(category, sub) { // admin dəyişiklikləri ilə (aktiv olmasa da qaytarır — admin üçün)
  if (!valid(category, sub)) return null;
  const b = baseGift(category, sub);
  const o = overrides.get(`${category}:${sub}`);
  if (!o) return b;
  return {
    ...b,
    name: o.name || b.name,
    description: o.description != null && o.description !== '' ? o.description : b.description,
    price: Number.isInteger(o.price) && o.price > 0 ? o.price : b.price,
    active: o.active !== false,
  };
}

function getGift(category, sub) { // göndərmə üçün: yalnız aktiv hədiyyə
  const g = fullGift(category, sub);
  return g && g.active ? g : null;
}

function listGifts({ includeInactive = false } = {}) { // frontend-ə göstərmək üçün bütün hədiyyələr
  return CATEGORIES.map((c, ci) => ({
    category: ci, icon: c.icon, name: c.name, description: c.description,
    subs: Array.from({ length: SUB_COUNT }, (_, si) => fullGift(ci, si))
      .filter((g) => includeInactive || g.active)
      .map((g) => ({ sub: g.sub, name: g.name, description: g.description, price: g.price, ...(includeInactive ? { active: g.active } : {}) })),
  }));
}

module.exports = { getGift, fullGift, listGifts, setOverrides, CATEGORIES, SUB_COUNT, BASE_PRICE };