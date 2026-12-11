import { compass8, normalizeDeg } from './geometry.js';

const DIGIT_WORDS = ['ZERO', 'ONE', 'TWO', 'THREE', 'FOUR', 'FIVE', 'SIX', 'SEVEN', 'EIGHT', 'NINE'];
const SMALL_WORDS = [
  'ZERO',
  'ONE',
  'TWO',
  'THREE',
  'FOUR',
  'FIVE',
  'SIX',
  'SEVEN',
  'EIGHT',
  'NINE',
  'TEN',
  'ELEVEN',
  'TWELVE',
  'THIRTEEN',
  'FOURTEEN',
  'FIFTEEN',
  'SIXTEEN',
  'SEVENTEEN',
  'EIGHTEEN',
  'NINETEEN',
];
const TENS_WORDS = ['', '', 'TWENTY', 'THIRTY', 'FORTY', 'FIFTY', 'SIXTY', 'SEVENTY', 'EIGHTY', 'NINETY'];

export function integerToWords(value) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return String(value);
  if (n < 0) return `MINUS ${integerToWords(-n)}`;
  if (n < 20) return SMALL_WORDS[n];
  if (n < 100) {
    const tens = Math.floor(n / 10);
    const ones = n % 10;
    return ones === 0 ? TENS_WORDS[tens] : `${TENS_WORDS[tens]}-${SMALL_WORDS[ones]}`;
  }
  if (n < 1000) {
    const hundreds = Math.floor(n / 100);
    const rest = n % 100;
    return rest === 0
      ? `${SMALL_WORDS[hundreds]} HUNDRED`
      : `${SMALL_WORDS[hundreds]} HUNDRED ${integerToWords(rest)}`;
  }
  return String(n);
}

export function roundedBearing(bearing) {
  return Math.round(normalizeDeg(bearing)) % 360;
}

export function formatBearing3(bearing) {
  return String(roundedBearing(bearing)).padStart(3, '0');
}

export function formatBullseyeDigits(bearing, range) {
  const digits = formatBearing3(bearing);
  const roundedRange = Math.max(1, Math.round(range));
  return `${digits[0]}-${digits[1]}-${digits[2]}/${roundedRange}`;
}

export function formatBullseyeShort(bearing, range) {
  return `${formatBearing3(bearing)}/${Math.max(1, Math.round(range))}`;
}

export function formatBullseyeForSpeech(bearing, range) {
  const digits = formatBearing3(bearing);
  const spokenDigits = [...digits]
    .map((digit) => DIGIT_WORDS[Number(digit)].toLowerCase())
    .join(' ');
  return `${spokenDigits}, ${integerToWords(Math.max(1, Math.round(range))).toLowerCase()}`;
}

export function formatAltitudeWords(altitudeFeet) {
  return `${integerToWords(Math.round(altitudeFeet / 1000))} THOUSAND`;
}

export function formatAltitudeShort(altitudeFeet) {
  return `${Math.round(altitudeFeet / 1000)}K`;
}

export function formatAltitudeHafu(altitudeFeet) {
  return `${Math.round(altitudeFeet / 1000)}`;
}

export function formatAltitudeFull(altitudeFeet) {
  return `${Math.round(altitudeFeet).toLocaleString('en-US')}`;
}

export function formatMach(speedKnots) {
  return (speedKnots / 661.5).toFixed(1);
}

export function formatTrackDirection(bearing) {
  return `TRACK ${compass8(bearing)}`;
}

export function formatCallsignForSpeech(callsign) {
  return callsign
    .replace(/-/g, ' ')
    .replace(/\d/g, (digit) => ` ${DIGIT_WORDS[Number(digit)].toLowerCase()} `)
    .replace(/\s+/g, ' ')
    .trim();
}

export function formatSigned(value) {
  const rounded = Math.round(value);
  return `${rounded >= 0 ? '+' : ''}${rounded}`;
}

export function formatGroupCount(count) {
  return integerToWords(count);
}
