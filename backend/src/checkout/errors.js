'use strict';

class CheckoutError extends Error {
  constructor(code, message, options = {}) {
    super(message);
    this.name = 'CheckoutError';
    this.code = code;
    this.status = Number.isInteger(options.status) ? options.status : 400;
    if (options.field !== undefined) this.field = options.field;
    if (options.details !== undefined) this.details = options.details;
    if (Error.captureStackTrace) {
      Error.captureStackTrace(this, CheckoutError);
    }
  }

  toJSON() {
    const payload = {
      code: this.code,
      message: this.message,
    };
    if (this.field !== undefined) payload.field = this.field;
    if (this.details !== undefined) payload.details = this.details;
    return payload;
  }
}

function isCheckoutError(error) {
  return error instanceof CheckoutError;
}

module.exports = {
  CheckoutError,
  isCheckoutError,
};
