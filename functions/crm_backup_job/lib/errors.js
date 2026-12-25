'use strict';

// An error that this code wrote itself, so its message is safe to log and to send back.
class AppError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

// Any other error may contain a token, request headers or a phone number, for example an SDK
// error that quotes a whole reply. So this keeps the code and the status, and drops the message.
function safeToLog(err) {
  if (err instanceof AppError) return { code: err.code, message: err.message };
  const code = /^[\w/-]{1,60}$/.test(String(err?.code)) ? String(err.code) : 'unknown_error';
  return { code, status: Number(err?.statusCode) || undefined };
}

module.exports = { AppError, safeToLog };
