'use strict';
/** Kesalahan yang aman ditampilkan ke pengguna. */
class AppError extends Error {
  constructor(message, status = 400, code = 'APP_ERROR', extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    Object.assign(this, extra);
  }
}
const fail = (msg, status, code, extra) => { throw new AppError(msg, status, code, extra); };
module.exports = { AppError, fail };
