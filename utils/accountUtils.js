const crypto = require('crypto');

// 绿洲・Handle 规则：6-20 位，字母开头，仅允许字母、数字、下划线
const ACCOUNT_REGEX = /^[A-Za-z][A-Za-z0-9_]{5,19}$/;

const validateAccount = (account) => {
  if (!account || typeof account !== 'string') {
    return { valid: false, msg: '绿洲・Handle不能为空' };
  }
  if (!ACCOUNT_REGEX.test(account)) {
    return {
      valid: false,
      msg: '绿洲・Handle需为6-20位，以字母开头，只能包含字母、数字和下划线',
    };
  }
  return { valid: true, msg: '' };
};

const FIRST_CHARS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
const REST_CHARS = `${FIRST_CHARS}0123456789_`;

const generateAccount = (length = 10) => {
  let account = FIRST_CHARS[crypto.randomInt(FIRST_CHARS.length)];
  for (let i = 1; i < length; i += 1) {
    account += REST_CHARS[crypto.randomInt(REST_CHARS.length)];
  }
  return account;
};

// isTaken 为异步判定函数，重复时重新生成
const createUniqueAccount = async (isTaken) => {
  for (let i = 0; i < 30; i += 1) {
    const account = generateAccount();
    // eslint-disable-next-line no-await-in-loop
    if (!(await isTaken(account))) {
      return account;
    }
  }
  throw new Error('生成唯一绿洲・Handle失败');
};

module.exports = {
  ACCOUNT_REGEX,
  validateAccount,
  generateAccount,
  createUniqueAccount,
};
