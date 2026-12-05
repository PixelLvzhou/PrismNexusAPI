const { recordUserActivity } = require('../config/redis');

const trackUserActivity = async (req, res, next) => {
  try {
    if (req.user && req.user.id) {
      await recordUserActivity(req.user.id);
    }
    next();
  } catch (error) {
    console.error('User activity tracking error:', error.message);
    next();
  }
};

module.exports = {
  trackUserActivity
};
