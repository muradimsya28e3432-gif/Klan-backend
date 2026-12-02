const ApiError = require('../utils/ApiError'); // xəta sinfi
const { can, isStaff } = require('../utils/permissions'); // YENİ: rollar və səlahiyyətlər

const requireAdmin = (req, res, next) => { // yalnız adminlərə icazə
  if (!req.user || req.user.role !== 'admin') return next(new ApiError(403, 'Bu əməliyyat üçün icazəniz yoxdur')); // admin deyilsə rədd
  next(); // adminsə davam
};

const requireStaff = (req, res, next) => { // YENİ: moderator və ya admin
  if (!req.user || !isStaff(req.user.role)) return next(new ApiError(403, 'Bu əməliyyat üçün icazəniz yoxdur'));
  next();
};

const requirePerm = (perm) => (req, res, next) => { // YENİ: konkret səlahiyyət (utils/permissions.js)
  if (!req.user || !can(req.user.role, perm)) return next(new ApiError(403, 'Bu əməliyyat üçün icazəniz yoxdur'));
  next();
};

module.exports = requireAdmin; // köhnə istifadə: require('../middleware/admin') → requireAdmin
module.exports.requireAdmin = requireAdmin;
module.exports.requireStaff = requireStaff;
module.exports.requirePerm = requirePerm;