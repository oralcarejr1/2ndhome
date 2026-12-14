/** A small expression grammar for property fields. No identifiers, script execution or implicit multiplication. */
export type NumericOptions = { unit?: string; min?: number; max?: number };
export type ParsedNumber = { value: number; error?: never } | { error: string; value?: never };

export function parseNumber(input: string, { unit, min, max }: NumericOptions = {}): ParsedNumber {
  // A comma followed by exactly three digits groups thousands (120,000원); any other comma is a decimal point (1,5m).
  const text = input.trim().toLowerCase().replace(/[−–]/g, '-').replace(/×/g, '*').replace(/÷/g, '/')
    .replace(/(\d),(?=\d{3}(?!\d))/g, '$1').replace(/,/g, '.');
  if (!text) return { error: '값을 입력하세요' };
  if (text.length > 100) return { error: '수식이 너무 깁니다' };
  const scales: Record<string, number> = { mm: 0.1, cm: 1, m: 100 };
  const syntax = '수식을 확인하세요';
  let pos = 0;
  function take(pattern: RegExp) {
    while (/\s/.test(text.charAt(pos))) pos++;
    const token = text.slice(pos).match(pattern)?.[0] || '';
    pos += token.length;
    return token;
  }
  function factor(): number {
    if (take(/^-/)) return -factor();
    if (take(/^\+/)) return factor();
    let n: number;
    if (take(/^\(/)) {
      n = sum();
      if (!take(/^\)/)) throw new Error('괄호를 확인하세요');
    } else {
      const number = take(/^(?:\d+(?:\.\d*)?|\.\d+)/);
      if (!number) throw new Error(syntax);
      n = Number(number);
    }
    const suffix = take(/^(?:[a-z]+|°|원|개)/);
    if (suffix && suffix !== unit) {
      if (!unit || !scales[unit] || !scales[suffix]) throw new Error('단위를 확인하세요');
      n *= scales[suffix] / scales[unit];
    }
    return n;
  }
  function product(): number {
    let n = factor();
    for (let op; (op = take(/^[*/]/)); ) {
      const rhs = factor();
      if (op === '/' && !rhs) throw new Error('0으로 나눌 수 없습니다');
      n = op === '*' ? n * rhs : n / rhs;
    }
    return n;
  }
  function sum(): number {
    let n = product();
    for (let op; (op = take(/^[+-]/)); ) n += (op === '-' ? -1 : 1) * product();
    return n;
  }
  try {
    const value = Number(sum().toFixed(6));
    if (pos !== text.length) return { error: syntax };
    if (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER) return { error: '값이 너무 큽니다' };
    if (min != null && value < min) return { error: min + (unit ?? '') + ' 이상' };
    if (max != null && value > max) return { error: max + (unit ?? '') + ' 이하' };
    if ((unit === '개' || unit === '원') && !Number.isInteger(value)) return { error: '정수를 입력하세요' };
    return { value };
  } catch (e) {
    return { error: e instanceof Error ? e.message : syntax };
  }
}
