import {decimalToMinor} from './vendor/game-display.mjs';
// Bridge existing native presentation numbers only. Never construct a stake,
// callback or ledger value from display text or display conversion.
export function nativeMinor(value, scale) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 ||
      !Number.isInteger(scale) || scale < 0 || scale > 8) throw Error('INVALID_NATIVE_AMOUNT');
  const factor = 10 ** scale;
  const minor = Math.round(value * factor);
  if (!Number.isSafeInteger(minor)) throw Error('UNSAFE_NATIVE_AMOUNT');
  const fixed = value.toFixed(scale);
  // Tolerate binary representation noise, never a fractional native minor unit.
  const tolerance = Number.EPSILON * Math.abs(value) * 2;
  if (tolerance >= 1 / factor / 8) throw Error('UNSAFE_NATIVE_AMOUNT');
  if (Math.abs(value - Number(fixed)) > tolerance) throw Error('INEXACT_NATIVE_AMOUNT');
  return decimalToMinor(fixed, scale);
}
