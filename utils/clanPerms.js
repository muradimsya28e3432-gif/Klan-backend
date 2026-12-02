// Klan rolları və səlahiyyətləri
const RANK = { member: 0, officer: 1, deputy: 2, leader: 3 }; // rol dərəcəsi
const ASSIGNABLE = ['deputy', 'officer', 'member']; // təyin edilə bilən rollar (lider yalnız transfer ilə dəyişir)
const LIMITS = { deputy: 3, officer: 10 }; // klanda maksimum köməkçi / zabit sayı

const PERMS = {
  manageRequests: ['leader', 'deputy', 'officer'], // müraciətləri qəbul/rədd
  announce: ['leader', 'deputy', 'officer'], // elan yazmaq
  pin: ['leader', 'deputy'], // elanı sancmaq / başqasının elanını silmək
  invite: ['leader', 'deputy'], // dəvət kodu
  kick: ['leader', 'deputy'], // üzvü çıxarmaq (yalnız özündən aşağı rütbəni)
  battle: ['leader', 'deputy'], // YENİ: klan döyüşünə çağırmaq / qəbul etmək / turnirə yazılmaq
  setRoles: ['leader'], // rol təyin etmək
  editSettings: ['leader'], // klan parametrləri
};

// Lider klan.leader ilə təyin olunur, qalanlar user.clanRole ilə
const roleOf = (clan, user) => {
  if (String(clan.leader) === String(user._id)) return 'leader';
  return ['deputy', 'officer'].includes(user.clanRole) ? user.clanRole : 'member';
};
const can = (role, perm) => !!role && PERMS[perm].includes(role);
const outranks = (a, b) => RANK[a] > RANK[b];
const permissionsOf = (role) => Object.fromEntries(Object.keys(PERMS).map((p) => [p, can(role, p)]));

module.exports = { RANK, ASSIGNABLE, LIMITS, PERMS, roleOf, can, outranks, permissionsOf };