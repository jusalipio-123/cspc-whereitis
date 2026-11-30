const qr = require('./qr');

const TYPES = Object.freeze({
  qr_code: 'QR code',
  paper_receipt: 'Paper receipt',
});

function validate(type, rawReference, expectedCode) {
  if (!Object.prototype.hasOwnProperty.call(TYPES, type)) {
    return { ok: false, error: 'Choose a QR code or paper receipt.' };
  }

  const reference = String(rawReference || '').trim();
  if (!reference || reference.length > 120) {
    return { ok: false, error: 'Enter the QR code or paper receipt number.' };
  }

  if (type === 'qr_code') {
    const code = qr.normalizeCode(reference);
    const expected = qr.normalizeCode(expectedCode);
    const matches = code === expected || (expected && code === 'CSPC-' + expected);
    if (!matches) {
      return { ok: false, error: 'The QR code does not match this item or report.' };
    }
    return { ok: true, value: code };
  }

  return { ok: true, value: reference };
}

module.exports = { TYPES, validate };
