import type { JscppRt, JscppType, JscppVal } from './cppExtRuntime';

export const I64_MIN = -9223372036854775808n;
export const I64_MAX = 9223372036854775807n;
export const U64_MAX = 18446744073709551615n;

export const INT64_TYPE_NAMES = [
  'long long',
  'long long int',
  'signed long long',
  'signed long long int',
  'unsigned long long',
  'unsigned long long int',
] as const;

const INT64_NAME_SET = new Set<string>(INT64_TYPE_NAMES);

const SMALL_INT_TYPE_NAMES = [
  'bool',
  'char',
  'signed char',
  'unsigned char',
  'short',
  'short int',
  'signed short',
  'signed short int',
  'unsigned short',
  'unsigned short int',
  'int',
  'signed int',
  'unsigned',
  'unsigned int',
  'long',
  'long int',
  'signed long',
  'signed long int',
  'unsigned long',
  'unsigned long int',
];

const INT64_PATCHED = Symbol('cf_int64_bigint_patched');

export function is64BitTypeName(name?: string): boolean {
  return Boolean(name && INT64_NAME_SET.has(name));
}

export function is64BitUnsignedName(name?: string): boolean {
  return Boolean(name && INT64_NAME_SET.has(name) && name.startsWith('unsigned'));
}

export function is64BitType(t?: JscppType | string | null): boolean {
  if (!t) return false;
  if (typeof t === 'string') return INT64_NAME_SET.has(t);
  return t.type === 'primitive' && is64BitTypeName(t.name);
}

export function parseBigIntLiteral(raw: string): bigint {
  const s = raw.trim().replace(/'/g, '');
  if (!s) return 0n;
  const neg = s.startsWith('-');
  const body = s.startsWith('-') || s.startsWith('+') ? s.slice(1) : s;
  let value: bigint;
  if (/^0[xX][0-9a-fA-F]+$/.test(body) || /^0[bB][01]+$/.test(body)) {
    value = BigInt(body);
  } else if (/^0[0-7]+$/.test(body)) {
    value = BigInt(`0o${body.slice(1)}`);
  } else {
    value = BigInt(body);
  }
  return neg ? -value : value;
}

export function parseBigIntPrefix(raw: string, base = 10): bigint {
  const s = raw.trim();
  if (!s) return 0n;
  const neg = s.startsWith('-');
  let body = s.startsWith('-') || s.startsWith('+') ? s.slice(1) : s;
  if (base === 16) {
    body = body.replace(/^0[xX]/, '');
    const m = /^[0-9a-fA-F]+/.exec(body);
    if (!m) throw new Error(`invalid_argument: "${raw}"`);
    const v = BigInt(`0x${m[0]}`);
    return neg ? -v : v;
  }
  if (base === 8) {
    const m = /^[0-7]+/.exec(body);
    if (!m) throw new Error(`invalid_argument: "${raw}"`);
    const v = BigInt(`0o${m[0]}`);
    return neg ? -v : v;
  }
  if (base === 2) {
    body = body.replace(/^0[bB]/, '');
    const m = /^[01]+/.exec(body);
    if (!m) throw new Error(`invalid_argument: "${raw}"`);
    const v = BigInt(`0b${m[0]}`);
    return neg ? -v : v;
  }
  const m = /^\d+/.exec(body);
  if (!m) throw new Error(`invalid_argument: "${raw}"`);
  const v = BigInt(m[0]);
  return neg ? -v : v;
}

export function toBigIntExact(raw: unknown): bigint {
  if (typeof raw === 'bigint') return raw;
  if (typeof raw === 'boolean') return raw ? 1n : 0n;
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return 0n;
    return BigInt(Math.trunc(raw));
  }
  if (typeof raw === 'string') {
    try {
      return parseBigIntLiteral(raw);
    } catch {
      return 0n;
    }
  }
  return 0n;
}

export function wrap64(t: JscppType, raw: unknown): bigint {
  const bi = toBigIntExact(raw);
  return is64BitUnsignedName(t.name) ? BigInt.asUintN(64, bi) : BigInt.asIntN(64, bi);
}

export function bigIntToSafeNumber(raw: unknown): number {
  return typeof raw === 'bigint' ? Number(raw) : Number(raw ?? 0);
}

function asFloat(raw: unknown): number {
  if (typeof raw === 'bigint') return Number(raw);
  if (typeof raw === 'boolean') return raw ? 1 : 0;
  return Number(raw ?? 0);
}

export function installExactInt64Runtime(rt: JscppRt): void {
  const flagged = rt as JscppRt & { [INT64_PATCHED]?: boolean };
  if (flagged[INT64_PATCHED]) return;
  flagged[INT64_PATCHED] = true;

  const rtAny = rt as unknown as {
    config: {
      limits: Record<string, { min: number; max: number }>;
      unsigned_overflow?: string;
    };
    booleanToNumber: (b: unknown) => number | bigint;
    inrange: (type: JscppType, value: unknown, errorMsg?: string) => boolean;
    ensureUnsigned: (type: JscppType, value: unknown) => number | bigint;
    promoteNumeric: (t1: JscppType, t2: JscppType) => JscppType;
    isUnsignedType: (t: JscppType | string) => boolean;
    isFloatType: (t: JscppType | string) => boolean;
    isIntegerType: (t: JscppType | string) => boolean;
    val: (t: JscppType, v: unknown, left?: boolean, isInit?: boolean) => JscppVal;
    cast: (t: JscppType, v: JscppVal) => JscppVal;
    defaultValue: (t: JscppType, left?: boolean) => JscppVal;
    makeValString?: (v: JscppVal) => string;
  };

  // Ensure exact 64-bit checks in `inrange`
  const origInrange = rtAny.inrange.bind(rtAny);
  rtAny.inrange = function patchedInrange(type: JscppType, value: unknown, errorMsg?: string): boolean {
    if (is64BitType(type)) {
      const bi = toBigIntExact(value);
      const isU = is64BitUnsignedName(type.name);
      const overflow = isU ? bi < 0n || bi > U64_MAX : bi < I64_MIN || bi > I64_MAX;
      if (overflow && errorMsg) {
        if (isU) {
          if (rtAny.config?.unsigned_overflow === 'error') {
            rt.raiseException(errorMsg);
            return false;
          }
          return true;
        }
        return true;
      }
      return !overflow;
    }
    if (typeof value === 'bigint') {
      if (rtAny.isUnsignedType?.(type) && errorMsg && rtAny.config?.unsigned_overflow !== 'error') {
        return true;
      }
      return origInrange(type, Number(value), errorMsg);
    }
    if (rtAny.isUnsignedType?.(type) && errorMsg && rtAny.config?.unsigned_overflow !== 'error') {
      return true;
    }
    return origInrange(type, value, errorMsg);
  };

  // Exact unsigned wrapping for 64-bit types (and exact period for <=32-bit types)
  const origEnsureUnsigned = rtAny.ensureUnsigned?.bind(rtAny);
  rtAny.ensureUnsigned = function patchedEnsureUnsigned64(
    type: JscppType,
    value: unknown,
  ): number | bigint {
    if (is64BitType(type)) {
      return wrap64(type, value);
    }
    const numVal = typeof value === 'bigint' ? Number(value) : value;
    return origEnsureUnsigned ? origEnsureUnsigned(type, numVal) : Number(numVal);
  };

  // Store exact BigInt inside `val.v` for all 64-bit primitive types
  const origVal = rtAny.val;
  rtAny.val = function patchedVal64(
    t: JscppType,
    v: unknown,
    left?: boolean,
    isInit?: boolean,
  ): JscppVal {
    if (is64BitType(t)) {
      const bi = wrap64(t, v);
      return { t, v: bi, left: Boolean(left) };
    }
    if (
      t === rt.unsignedintTypeLiteral &&
      typeof v === 'bigint'
    ) {
      const targetType =
        v > I64_MAX || v < 0n
          ? rt.primitiveType('unsigned long long')
          : rt.primitiveType('long long');
      return { t: targetType, v: wrap64(targetType, v), left: Boolean(left) };
    }
    if (typeof v === 'bigint' && t?.type === 'primitive') {
      return origVal.call(this, t, Number(v), left, isInit);
    }
    return origVal.call(this, t, v, left, isInit);
  };

  // Exact defaultValue (0n for 64-bit types)
  const origDefaultValue = rtAny.defaultValue.bind(rtAny);
  rtAny.defaultValue = function patchedDefaultValue64(t: JscppType, left = false): JscppVal {
    if (is64BitType(t)) {
      return { t, v: 0n, left };
    }
    return origDefaultValue(t, left);
  };

  // Exact casts between 64-bit BigInt types and all other primitives
  const origCast = rtAny.cast;
  rtAny.cast = function patchedCast64(type: JscppType, value: JscppVal): JscppVal {
    if (value?.t !== undefined && typeof value.t !== 'string') {
      if (is64BitType(type) && rt.isPrimitiveType(value.t)) {
        if (rtAny.isFloatType(value.t)) {
          const num = Number(value.v);
          const bi = Number.isFinite(num) ? BigInt(Math.trunc(num)) : 0n;
          return { t: type, v: wrap64(type, bi), left: false };
        }
        return { t: type, v: wrap64(type, value.v), left: false };
      }
      if (is64BitType(value.t) && rt.isPrimitiveType(type)) {
        const bi = toBigIntExact(value.v);
        if (type.name === 'bool') {
          return origVal.call(this, type, bi !== 0n ? 1 : 0, false);
        }
        if (rtAny.isFloatType(type)) {
          return origVal.call(this, type, Number(bi), false);
        }
        // Narrow to signed/unsigned 32/16/8-bit integer cleanly via BigInt truncation
        const name = type.name ?? '';
        let narrowed: bigint;
        if (name.includes('char')) {
          narrowed = name.startsWith('unsigned') ? BigInt.asUintN(8, bi) : BigInt.asIntN(8, bi);
        } else if (name.includes('short')) {
          narrowed = name.startsWith('unsigned') ? BigInt.asUintN(16, bi) : BigInt.asIntN(16, bi);
        } else {
          narrowed = name.startsWith('unsigned') ? BigInt.asUintN(32, bi) : BigInt.asIntN(32, bi);
        }
        return origVal.call(this, type, Number(narrowed), false);
      }
    }
    return origCast.call(this, type, value);
  };

  if (typeof rtAny.makeValString === 'function') {
    const origMakeValString = rtAny.makeValString.bind(rtAny);
    rtAny.makeValString = function patchedMakeValString64(val: JscppVal): string {
      if (typeof val?.v === 'bigint') {
        return val.v.toString();
      }
      return origMakeValString(val);
    };
  }

  // Exact binary promotion between two numeric types involving at least one 64-bit operand
  const eval64Binary = (
    op: string,
    l: JscppVal,
    r: JscppVal,
  ): JscppVal | null => {
    const l64 = is64BitType(l.t);
    const r64 = is64BitType(r.t);
    if (!l64 && !r64) return null;

    if (rtAny.isFloatType(l.t) || rtAny.isFloatType(r.t)) {
      const lv = asFloat(l.v);
      const rv = asFloat(r.v);
      const rett = rtAny.promoteNumeric(l.t, r.t);
      if (op === '+') return rt.val(rett, lv + rv);
      if (op === '-') return rt.val(rett, lv - rv);
      if (op === '*') return rt.val(rett, lv * rv);
      if (op === '/') {
        if (rv === 0) rt.raiseException('division by zero');
        return rt.val(rett, lv / rv);
      }
      if (op === '==') return rt.val(rt.boolTypeLiteral, lv === rv ? 1 : 0);
      if (op === '!=') return rt.val(rt.boolTypeLiteral, lv !== rv ? 1 : 0);
      if (op === '<') return rt.val(rt.boolTypeLiteral, lv < rv ? 1 : 0);
      if (op === '<=') return rt.val(rt.boolTypeLiteral, lv <= rv ? 1 : 0);
      if (op === '>') return rt.val(rt.boolTypeLiteral, lv > rv ? 1 : 0);
      if (op === '>=') return rt.val(rt.boolTypeLiteral, lv >= rv ? 1 : 0);
      return null;
    }

    const unsignedResult =
      (l64 && is64BitUnsignedName(l.t.name)) || (r64 && is64BitUnsignedName(r.t.name));
    const resType = unsignedResult
      ? rt.primitiveType('unsigned long long')
      : rt.primitiveType('long long');
    const lv = unsignedResult ? BigInt.asUintN(64, toBigIntExact(l.v)) : BigInt.asIntN(64, toBigIntExact(l.v));
    const rv = unsignedResult ? BigInt.asUintN(64, toBigIntExact(r.v)) : BigInt.asIntN(64, toBigIntExact(r.v));

    switch (op) {
      case '+':
        return { t: resType, v: wrap64(resType, lv + rv), left: false };
      case '-':
        return { t: resType, v: wrap64(resType, lv - rv), left: false };
      case '*':
        return { t: resType, v: wrap64(resType, lv * rv), left: false };
      case '/':
        if (rv === 0n) rt.raiseException('division by zero');
        return { t: resType, v: wrap64(resType, lv / rv), left: false };
      case '%':
        if (rv === 0n) rt.raiseException('division by zero');
        return { t: resType, v: wrap64(resType, lv % rv), left: false };
      case '&':
        return { t: resType, v: wrap64(resType, lv & rv), left: false };
      case '|':
        return { t: resType, v: wrap64(resType, lv | rv), left: false };
      case '^':
        return { t: resType, v: wrap64(resType, lv ^ rv), left: false };
      case '==':
        return rt.val(rt.boolTypeLiteral, lv === rv ? 1 : 0);
      case '!=':
        return rt.val(rt.boolTypeLiteral, lv !== rv ? 1 : 0);
      case '<':
        return rt.val(rt.boolTypeLiteral, lv < rv ? 1 : 0);
      case '<=':
        return rt.val(rt.boolTypeLiteral, lv <= rv ? 1 : 0);
      case '>':
        return rt.val(rt.boolTypeLiteral, lv > rv ? 1 : 0);
      case '>=':
        return rt.val(rt.boolTypeLiteral, lv >= rv ? 1 : 0);
      default:
        return null;
    }
  };

  // Register operators on all 6 64-bit types (clone handlers so we never mutate shared defaultOpHandler)
  for (const name of INT64_TYPE_NAMES) {
    const tLit = rt.primitiveType(name);
    const sig = rt.getTypeSignature(tLit);
    const baseEntry = rt.types[sig];
    if (!baseEntry) continue;
    const h: typeof baseEntry.handlers = { ...baseEntry.handlers };
    rt.types[sig] = { ...baseEntry, handlers: h };
    const isUnsigned = name.startsWith('unsigned');

    const origAdd = h['o(+)']?.default;
    h['o(+)'] = {
      default(_rt: JscppRt, l: JscppVal, r?: JscppVal) {
        if (r === undefined) return { t: l.t, v: wrap64(l.t, l.v), left: false };
        return eval64Binary('+', l, r) ?? (origAdd ? origAdd(_rt, l, r) : { t: l.t, v: wrap64(l.t, l.v), left: false });
      },
    };
    const origSub = h['o(-)']?.default;
    h['o(-)'] = {
      default(_rt: JscppRt, l: JscppVal, r?: JscppVal) {
        if (r === undefined) {
          return { t: l.t, v: wrap64(l.t, -toBigIntExact(l.v)), left: false };
        }
        return eval64Binary('-', l, r) ?? (origSub ? origSub(_rt, l, r) : { t: l.t, v: wrap64(l.t, l.v), left: false });
      },
    };

    for (const op of ['*', '/', '%', '&', '|', '^', '==', '!=', '<', '<=', '>', '>=']) {
      const origOp = h[`o(${op})`]?.default;
      h[`o(${op})`] = {
        default(_rt: JscppRt, l: JscppVal, r: JscppVal) {
          if (op === '&' && r === undefined) {
            return rt.val(rt.normalPointerType(l.t), { target: l }, false);
          }
          const res = eval64Binary(op, l, r);
          if (res) return res;
          if (origOp) return origOp(_rt, l, r);
          rt.raiseException(`Unsupported operator ${op} on ${name}`);
        },
      };
    }

    h['o(~)'] = {
      default(_rt: JscppRt, l: JscppVal) {
        return { t: l.t, v: wrap64(l.t, ~toBigIntExact(l.v)), left: false };
      },
    };

    h['o(!)'] = {
      default(_rt: JscppRt, l: JscppVal) {
        return rt.val(rt.boolTypeLiteral, toBigIntExact(l.v) === 0n ? 1 : 0);
      },
    };

    h['o(<<)'] = {
      default(_rt: JscppRt, l: JscppVal, r: JscppVal) {
        const shift = Number(toBigIntExact(r.v));
        if (shift < 0 || shift >= 64) return { t: l.t, v: 0n, left: false };
        const lv = isUnsigned ? BigInt.asUintN(64, toBigIntExact(l.v)) : BigInt.asIntN(64, toBigIntExact(l.v));
        return { t: l.t, v: wrap64(l.t, lv << BigInt(shift)), left: false };
      },
    };

    h['o(>>)'] = {
      default(_rt: JscppRt, l: JscppVal, r: JscppVal) {
        const shift = Number(toBigIntExact(r.v));
        if (shift < 0 || shift >= 64) {
          return { t: l.t, v: !isUnsigned && toBigIntExact(l.v) < 0n ? -1n : 0n, left: false };
        }
        const lv = isUnsigned ? BigInt.asUintN(64, toBigIntExact(l.v)) : BigInt.asIntN(64, toBigIntExact(l.v));
        return { t: l.t, v: wrap64(l.t, lv >> BigInt(shift)), left: false };
      },
    };

    h['o(=)'] = {
      default(_rt: JscppRt, l: JscppVal, r: JscppVal) {
        if (!l.left) rt.raiseException('assignment to non-lvalue');
        l.v = wrap64(l.t, rt.isFloatType?.(r.t) ? Math.trunc(Number(r.v)) : r.v);
        return l;
      },
    };

    const compoundPairs: Array<[string, string]> = [
      ['+=', '+'],
      ['-=', '-'],
      ['*=', '*'],
      ['/=', '/'],
      ['%=', '%'],
      ['&=', '&'],
      ['|=', '|'],
      ['^=', '^'],
      ['<<=', '<<'],
      ['>>=', '>>'],
    ];
    for (const [assignOp, binOp] of compoundPairs) {
      h[`o(${assignOp})`] = {
        default(_rt: JscppRt, l: JscppVal, r: JscppVal) {
          if (!l.left) rt.raiseException('assignment to non-lvalue');
          const res =
            binOp === '<<' || binOp === '>>'
              ? (h[`o(${binOp})`].default(_rt, l, r) as JscppVal)
              : eval64Binary(binOp, l, r);
          if (res) l.v = wrap64(l.t, res.v);
          return l;
        },
      };
    }

    h['o(++)'] = {
      default(_rt: JscppRt, l: JscppVal, dummy?: JscppVal) {
        if (!l.left) rt.raiseException('increment of non-lvalue');
        const oldVal = toBigIntExact(l.v);
        l.v = wrap64(l.t, oldVal + 1n);
        // Postfix receives a dummy second arg in JSCPP
        return dummy !== undefined ? { t: l.t, v: oldVal, left: false } : l;
      },
    };
    h['o(--)'] = {
      default(_rt: JscppRt, l: JscppVal, dummy?: JscppVal) {
        if (!l.left) rt.raiseException('decrement of non-lvalue');
        const oldVal = toBigIntExact(l.v);
        l.v = wrap64(l.t, oldVal - 1n);
        return dummy !== undefined ? { t: l.t, v: oldVal, left: false } : l;
      },
    };
  }

  // Wrap smaller integer & floating types ONCE per shared handler object so mixed ops promote cleanly
  const wrappedHandlerObjs = new WeakSet<object>();
  const otherNumericNames = [...SMALL_INT_TYPE_NAMES, 'float', 'double', 'long double'];
  const smallCompoundPairs: Array<[string, string]> = [
    ['+=', '+'],
    ['-=', '-'],
    ['*=', '*'],
    ['/=', '/'],
    ['%=', '%'],
    ['&=', '&'],
    ['|=', '|'],
    ['^=', '^'],
    ['<<=', '<<'],
    ['>>=', '>>'],
  ];

  for (const smallName of otherNumericNames) {
    const sig = rt.getTypeSignature(rt.primitiveType(smallName));
    const entry = rt.types[sig];
    if (!entry?.handlers || wrappedHandlerObjs.has(entry.handlers)) continue;
    wrappedHandlerObjs.add(entry.handlers);
    const h = entry.handlers;

    const isFloatName = (t: JscppType | undefined): boolean => {
      if (!t || t.type !== 'primitive' || !t.name) return false;
      return t.name === 'float' || t.name === 'double' || t.name === 'long double';
    };
    const isUnsigned32Name = (t: JscppType | undefined): boolean => {
      if (!t || t.type !== 'primitive' || !t.name) return false;
      return t.name === 'unsigned int' || t.name === 'unsigned long';
    };

    const isGenuineUnsigned32 = (val: JscppVal | undefined): boolean => {
      if (!val || !isUnsigned32Name(val.t) || typeof val.v !== 'number') return false;
      // JSCPP 2.0.9 types all DecimalConstant literals as `unsigned int` (with left: false).
      // Treat non-lvalue values in [0, INT32_MAX] as signed `int` per C++ literal rules.
      if (!val.left && val.v >= 0 && val.v <= 0x7fffffff) return false;
      return true;
    };

    for (const op of ['+', '-', '*', '/', '%', '&', '|', '^', '==', '!=', '<', '<=', '>', '>=']) {
      const origOp = h[`o(${op})`]?.default;
      if (!origOp) continue;
      h[`o(${op})`].default = function wrappedSmallOp(_rt: JscppRt, l: JscppVal, r: JscppVal) {
        if (r && (is64BitType(r.t) || is64BitType(l?.t))) {
          const res = eval64Binary(op, l, r);
          if (res) return res;
        }
        if (
          r &&
          (op === '==' || op === '!=' || op === '<' || op === '<=' || op === '>' || op === '>=') &&
          !isFloatName(l?.t) &&
          !isFloatName(r?.t) &&
          (isGenuineUnsigned32(l) || isGenuineUnsigned32(r)) &&
          typeof l?.v === 'number' &&
          typeof r?.v === 'number'
        ) {
          const lv = l.v >>> 0;
          const rv = r.v >>> 0;
          let cmp = false;
          if (op === '==') cmp = lv === rv;
          else if (op === '!=') cmp = lv !== rv;
          else if (op === '<') cmp = lv < rv;
          else if (op === '<=') cmp = lv <= rv;
          else if (op === '>') cmp = lv > rv;
          else if (op === '>=') cmp = lv >= rv;
          return rt.val(rt.boolTypeLiteral, cmp ? 1 : 0);
        }
        return origOp(_rt, l, r);
      };
    }

    for (const shiftOp of ['<<', '>>']) {
      const origShift = h[`o(${shiftOp})`]?.default;
      if (!origShift) continue;
      h[`o(${shiftOp})`].default = function wrappedSmallShift(_rt: JscppRt, l: JscppVal, r: JscppVal) {
        const shiftVal = r && typeof r.v === 'bigint' ? Number(r.v) : typeof r?.v === 'number' ? r.v : null;
        if (shiftOp === '>>' && isUnsigned32Name(l?.t) && typeof l?.v === 'number' && shiftVal !== null) {
          const out = shiftVal < 0 || shiftVal >= 32 ? 0 : ((l.v >>> 0) >>> shiftVal) >>> 0;
          return rt.val(l.t, out);
        }
        if (r && typeof r.v === 'bigint') {
          return origShift(_rt, l, rt.val(rt.intTypeLiteral, Number(r.v)));
        }
        return origShift(_rt, l, r);
      };
    }

    const origEq = h['o(=)']?.default;
    if (origEq) {
      h['o(=)'].default = function wrappedSmallEq(_rt: JscppRt, l: JscppVal, r: JscppVal) {
        if (r && typeof r.v === 'bigint') {
          const casted = rt.cast(l.t, r);
          return origEq(_rt, l, casted);
        }
        return origEq(_rt, l, r);
      };
    }

    for (const [assignOp, binOp] of smallCompoundPairs) {
      const origAssign = h[`o(${assignOp})`]?.default;
      if (!origAssign) continue;
      h[`o(${assignOp})`].default = function wrappedSmallCompound(_rt: JscppRt, l: JscppVal, r: JscppVal) {
        if (r && (is64BitType(r.t) || typeof r.v === 'bigint')) {
          if (binOp === '<<' || binOp === '>>') {
            return origAssign(_rt, l, rt.val(rt.intTypeLiteral, Number(r.v)));
          }
          const res = eval64Binary(binOp, l, r);
          if (res && origEq) {
            return origEq(_rt, l, rt.cast(l.t, res));
          }
        }
        return origAssign(_rt, l, r);
      };
    }
  }

  // Exact literal constructor helpers called by `normalizeLongLongLiterals`
  const gVars = rt.scope[0]?.variables ?? {};
  const gHandlers = rt.types['global']?.handlers;
  const charPtr = rt.normalPointerType(rt.charTypeLiteral);
  const regLiteralHelper = (name: string, targetName: 'long long' | 'unsigned long long') => {
    if (name in gVars || (gHandlers && name in gHandlers)) return;
    const tLit = rt.primitiveType(targetName);
    rt.regFunc(
      (_rt: JscppRt, _this: unknown, sVal: JscppVal) => {
        const str = rt.getStringFromCharArray(sVal);
        return { t: tLit, v: wrap64(tLit, parseBigIntLiteral(str)), left: false };
      },
      'global',
      name,
      [charPtr],
      tLit,
    );
  };
  regLiteralHelper('__cf_i64', 'long long');
  regLiteralHelper('__cf_u64', 'unsigned long long');
}
