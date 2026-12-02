// Platforma rolları və admin panel səlahiyyətləri: user < moderator < admin
const ROLES = ['user', 'moderator', 'admin'];

const PERMS = {
  'users.view': ['moderator', 'admin'], // istifadəçi axtarışı və hesab statusu
  'users.sanction': ['moderator', 'admin'], // xəbərdarlıq, çatda susdurma, müvəqqəti dayandırma
  'users.ban': ['admin'], // daimi blok / blokdan çıxarma
  'users.role': ['admin'], // moderator təyin etmək
  reports: ['moderator', 'admin'], // şikayətlər
  community: ['moderator', 'admin'], // paylaşım / şərh / mesaj silmək
  disputes: ['moderator', 'admin'], // döyüş nəticəsinə etirazlar
  support: ['moderator', 'admin'], // dəstək müraciətləri
  abuse: ['moderator', 'admin'], // saxta hesab və manipulyasiya siqnalları
  'clans.view': ['moderator', 'admin'],
  'clans.manage': ['admin'], // klanı dağıtmaq, liderliyi dəyişmək
  finance: ['admin'], // çıxarışlar, platforma balansı, mükafat fondu
  content: ['admin'], // döyüş/turnir yaratmaq, mağaza, hədiyyə kataloqu, yeniliklər, mövsüm
  config: ['admin'], // xal və reytinq qaydaları
  audit: ['admin'], // audit jurnalı
  analytics: ['admin'], // göstəricilər (DAU, MAU ...)
  system: ['admin'], // server sağlamlığı, xəta qeydləri
};

const can = (role, perm) => !!PERMS[perm] && PERMS[perm].includes(role);
const isStaff = (role) => role === 'admin' || role === 'moderator';
const permissionsOf = (role) => Object.fromEntries(Object.keys(PERMS).map((p) => [p, can(role, p)]));

module.exports = { ROLES, PERMS, can, isStaff, permissionsOf };