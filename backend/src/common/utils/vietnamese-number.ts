const DIGITS = ['không', 'một', 'hai', 'ba', 'bốn', 'năm', 'sáu', 'bảy', 'tám', 'chín'];
const GROUP_UNITS = ['', 'nghìn', 'triệu', 'tỷ'];

function readThreeDigits(num: number, readZeroHundred: boolean): string {
  const hundreds = Math.floor(num / 100);
  const tens = Math.floor((num % 100) / 10);
  const ones = num % 10;
  const parts: string[] = [];

  if (hundreds > 0 || readZeroHundred) {
    parts.push(`${DIGITS[hundreds]} trăm`);
  }

  if (tens > 1) {
    parts.push(`${DIGITS[tens]} mươi`);
    if (ones === 1) {
      parts.push('mốt');
    } else if (ones === 5) {
      parts.push('lăm');
    } else if (ones > 0) {
      parts.push(DIGITS[ones]);
    }
  } else if (tens === 1) {
    parts.push('mười');
    if (ones === 5) {
      parts.push('lăm');
    } else if (ones > 0) {
      parts.push(DIGITS[ones]);
    }
  } else if (ones > 0) {
    if (hundreds > 0 || readZeroHundred) {
      parts.push('lẻ');
    }
    parts.push(DIGITS[ones]);
  }

  return parts.join(' ');
}

/**
 * Convert an integer amount in VND to accurate Vietnamese words.
 * Examples:
 *  - 0 -> "không"
 *  - 150000 -> "một trăm năm mươi nghìn"
 *  - 1250000 -> "một triệu hai trăm năm mươi nghìn"
 *  - 1005 -> "một nghìn không trăm lẻ năm"
 */
export function numberToVietnameseWords(value: number): string {
  if (!Number.isFinite(value)) {
    throw new Error('Invalid number');
  }
  const rounded = Math.trunc(value);
  if (rounded === 0) return 'không';

  const isNegative = rounded < 0;
  let remaining = Math.abs(rounded);

  const groups: number[] = [];
  while (remaining > 0) {
    groups.push(remaining % 1000);
    remaining = Math.floor(remaining / 1000);
  }

  const parts: string[] = [];
  for (let i = groups.length - 1; i >= 0; i--) {
    const groupVal = groups[i];
    if (groupVal === 0) {
      // Handle billion boundary (e.g. 1_000_000_000_000 -> một nghìn tỷ)
      if (i > 0 && i % 3 === 0 && parts.length > 0) {
        parts.push('tỷ');
      }
      continue;
    }

    const isHighestGroup = i === groups.length - 1;
    const text = readThreeDigits(groupVal, !isHighestGroup);
    const unitIndex = i % 3;
    const unit = unitIndex === 0 && i > 0 ? 'tỷ' : GROUP_UNITS[unitIndex];

    if (unit) {
      parts.push(`${text} ${unit}`);
    } else {
      parts.push(text);
    }
  }

  const result = parts.join(' ').replace(/\s+/g, ' ').trim();
  return isNegative ? `âm ${result}` : result;
}

/**
 * Build accurate Vietnamese payment speaker announcement for Quan Thit POS.
 */
export function buildPaymentSpeechText(amount: number): string {
  return `Đã nhận ${numberToVietnameseWords(amount)} đồng`;
}
