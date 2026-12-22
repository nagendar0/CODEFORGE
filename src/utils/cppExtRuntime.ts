import type { CppExtTypeSpec } from './cppLanguageExtensions';

export interface JscppType {
  type: string;
  name?: string;
  ptrType?: string;
  eleType?: JscppType;
  targetType?: JscppType;
}

export interface JscppVal {
  t: JscppType;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  v: any;
  left?: boolean;
}

export interface JscppRt {
  intTypeLiteral: JscppType;
  unsignedintTypeLiteral: JscppType;
  longTypeLiteral: JscppType;
  unsignedlongTypeLiteral?: JscppType;
  floatTypeLiteral: JscppType;
  doubleTypeLiteral: JscppType;
  charTypeLiteral: JscppType;
  boolTypeLiteral: JscppType;
  voidTypeLiteral: JscppType;
  types: Record<string, {
    father?: string;
    handlers: Record<string, Record<string, (...args: any[]) => any> & {
      functions?: Record<string, (...args: any[]) => any>;
      reg?: Record<string, unknown>;
    }>;
    cConstructor?: (rt: JscppRt, _this: JscppVal) => void;
  }>;
  scope: Array<{ variables: Record<string, JscppVal> }>;
  config: {
    loadedLibraries: string[];
    stdio: { drain: () => string; write: (s: string) => void };
  };
  newClass: (name: string, members: Array<{
    name: string;
    type: JscppType;
    initialize?: (rt: JscppRt, _this: JscppVal) => JscppVal;
  }>) => JscppType;
  getTypeSignature: (t: JscppType | string) => string;
  normalPointerType: (target: JscppType) => JscppType;
  primitiveType: (name: string) => JscppType;
  simpleType: (name: string | string[]) => JscppType;
  val: (t: JscppType, v: unknown, left?: boolean, isInit?: boolean) => JscppVal;
  cast: (t: JscppType, v: JscppVal) => JscppVal;
  castable: (t1: JscppType, t2: JscppType) => boolean;
  clone: (v: JscppVal, isInit?: boolean) => JscppVal;
  defaultValue: (t: JscppType, left?: boolean) => JscppVal;
  defVar: (name: string, t: JscppType, init?: JscppVal) => void;
  regFunc: (
    fn: (...args: any[]) => any,
    lt: JscppType | string,
    name: string,
    args: Array<JscppType | string>,
    retType: JscppType,
  ) => void;
  regOperator: (
    fn: (...args: any[]) => any,
    lt: JscppType | string,
    op: string,
    args: Array<JscppType | string>,
    retType: JscppType,
  ) => void;
  getCompatibleFunc: (
    lt: JscppType | string,
    name: string,
    args: JscppVal[],
  ) => (...args: any[]) => any;
  isPrimitiveType: (v: unknown) => boolean;
  isNumericType: (v: unknown) => boolean;
  isIntegerType: (v: unknown) => boolean;
  isFloatType: (v: unknown) => boolean;
  isBoolType: (v: unknown) => boolean;
  isCharType: (v: unknown) => boolean;
  isStringType: (v: unknown) => boolean;
  isArrayType: (v: unknown) => boolean;
  isClassType: (v: unknown) => boolean;
  isFunctionType: (v: unknown) => boolean;
  isFunctionPointerType: (v: unknown) => boolean;
  isTypeEqualTo: (a: JscppType | string, b: JscppType | string) => boolean;
  getStringFromCharArray: (v: JscppVal) => string;
  makeCharArrayFromString: (s: string) => JscppVal;
  makeTypeString: (t: JscppType) => string;
  raiseException: (msg: string) => never;
}

export interface CppStlRuntimeHelpers {
  resolveTypeByName: (rt: JscppRt, typeName?: string) => JscppType;
  makeZeroDefaultValue: (rt: JscppRt, t: JscppType) => JscppVal;
  coerceToType: (rt: JscppRt, targetType: JscppType, raw: JscppVal) => JscppVal;
  deepCloneJscppVal: (rt: JscppRt, val: JscppVal) => JscppVal;
  extractJsString: (rt: JscppRt, val: JscppVal) => string;
  makeStringVal: (rt: JscppRt, str: string) => JscppVal;
  compareJscppValues: (rt: JscppRt, a: JscppVal, b: JscppVal) => number;
  regOpAny: (
    rt: JscppRt,
    clsType: JscppType,
    op: string,
    fn: (...args: any[]) => unknown,
  ) => void;
}

const CORE_NUMERIC_PATCHED = Symbol('cf_core_numeric_patched');

export function patchCoreNumericRuntime(rt: JscppRt): void {
  const flagged = rt as JscppRt & { [CORE_NUMERIC_PATCHED]?: boolean };
  if (flagged[CORE_NUMERIC_PATCHED]) return;
  flagged[CORE_NUMERIC_PATCHED] = true;

  const rtAny = rt as unknown as {
    config: { limits: Record<string, { min: number; max: number }> };
    booleanToNumber: (b: unknown) => number;
    isUnsignedType: (t: JscppType) => boolean;
    promoteNumeric: (t1: JscppType, t2: JscppType) => JscppType;
    isIntegerType: (t: JscppType) => boolean;
    ensureUnsigned: (type: JscppType, value: unknown) => number;
    defaultValue: (type: JscppType, left?: boolean) => JscppVal;
  };

  // Fix JSCPP off-by-one unsigned wrap: period must be (max - min + 1), not (max - min)
  const origEnsureUnsigned = rtAny.ensureUnsigned?.bind(rtAny);
  if (typeof origEnsureUnsigned === 'function') {
    rtAny.ensureUnsigned = function patchedEnsureUnsigned(type: JscppType, value: unknown): number {
      let v = rtAny.booleanToNumber(value);
      if (rtAny.isUnsignedType(type)) {
        const name = type.name ?? '';
        if (name.includes('long long')) {
          if (v >= 0) return v;
          const big = BigInt.asUintN(64, BigInt(Math.trunc(v)));
          return Number(big);
        }
        const limit = rtAny.config?.limits?.[name];
        if (limit) {
          const period = limit.max - limit.min + 1;
          if (v < limit.min) {
            v += period * Math.ceil((limit.min - v) / period);
          }
          if (v > limit.max) {
            v = ((v - limit.min) % period) + limit.min;
          }
        }
      }
      return v;
    };
  }

  // Ensure primitive defaultValue is 0 (matches C++ zero-initialization for partial array initializers)
  const origDefaultValue = rtAny.defaultValue?.bind(rtAny);
  if (typeof origDefaultValue === 'function') {
    rtAny.defaultValue = function patchedDefaultValue(type: JscppType, left = false): JscppVal {
      if (type?.type === 'primitive') {
        return rt.val(type, 0, left, true);
      }
      return origDefaultValue(type, left);
    };
  }

  // Fix JSCPP integer division bug: C/C++ truncates toward zero (Math.trunc), NOT Math.floor
  const fixDivHandler = (handlers: Record<string, Record<string, (...a: any[]) => any>> | undefined) => {
    if (!handlers?.['o(/)']?.default) return;
    const origDiv = handlers['o(/)'].default;
    const fixedDiv = function patchedDiv(_rt: JscppRt, l: JscppVal, r: JscppVal) {
      if (
        l &&
        r &&
        _rt.isNumericType(l) &&
        _rt.isNumericType(r) &&
        rtAny.isIntegerType(l.t) &&
        rtAny.isIntegerType(r.t)
      ) {
        const rv = rtAny.booleanToNumber(r.v);
        if (rv === 0) {
          _rt.raiseException('division by zero');
        }
        const lv = rtAny.booleanToNumber(l.v);
        const ret = Math.trunc(lv / rv);
        const rett = rtAny.promoteNumeric(l.t, r.t);
        return _rt.val(rett, ret === 0 ? 0 : ret);
      }
      return origDiv(_rt, l, r);
    };
    handlers['o(/)'].default = fixedDiv;
    if (handlers['o(/=)']?.default) {
      handlers['o(/=)'] = {
        default(_rt: JscppRt, l: JscppVal, r: JscppVal) {
          const res = fixedDiv(_rt, l, r);
          const assign = handlers['o(=)']?.default;
          return assign ? assign(_rt, l, res) : res;
        },
      };
    }
  };

  for (const entry of Object.values(rt.types)) {
    if (entry?.handlers) {
      fixDivHandler(entry.handlers as Record<string, Record<string, (...a: any[]) => any>>);
    }
  }
  const globalEntry = (rt.types as Record<string, { handlers?: Record<string, Record<string, (...a: any[]) => any>> }>)['global'];
  if (globalEntry?.handlers) {
    fixDivHandler(globalEntry.handlers);
  }
}

export function patch64BitLongLongRuntime(rt: JscppRt): void {
  patchCoreNumericRuntime(rt);

  const origVal = rt.val;
  rt.val = function patchedVal(t: JscppType, v: unknown, left?: boolean, isInit?: boolean) {
    if (
      t === rt.unsignedintTypeLiteral &&
      typeof v === 'number' &&
      (v > 0xffffffff || v < -0x80000000)
    ) {
      const targetType =
        v > 0x7fffffffffffffff
          ? rt.primitiveType('unsigned long long')
          : rt.primitiveType('long long');
      return origVal.call(this, targetType, v, left, isInit);
    }
    return origVal.call(this, t, v, left, isInit);
  };

  // Patch 64-bit bitwise shifts `<<` and `>>` on `long long` & `unsigned long long`
  const llNames = [
    'long long',
    'long long int',
    'signed long long',
    'signed long long int',
    'unsigned long long',
    'unsigned long long int',
  ];
  for (const name of llNames) {
    const sig = rt.getTypeSignature(rt.primitiveType(name));
    const entry = rt.types[sig];
    if (!entry) continue;
    const isUnsigned = name.startsWith('unsigned');
    entry.handlers['o(<<)'] = {
      default(_rt: JscppRt, l: JscppVal, r: JscppVal) {
        const shift = Math.trunc(Number(r.v));
        if (shift < 0 || shift >= 64) return rt.val(l.t, 0);
        const lv = BigInt(Math.trunc(Number(l.v)));
        const rv = BigInt(shift);
        const res = isUnsigned ? BigInt.asUintN(64, lv << rv) : BigInt.asIntN(64, lv << rv);
        return rt.val(l.t, Number(res));
      },
    };
    entry.handlers['o(>>)'] = {
      default(_rt: JscppRt, l: JscppVal, r: JscppVal) {
        const shift = Math.trunc(Number(r.v));
        if (shift < 0 || shift >= 64) {
          return rt.val(l.t, !isUnsigned && Number(l.v) < 0 ? -1 : 0);
        }
        const rawLv = BigInt(Math.trunc(Number(l.v)));
        const lv = isUnsigned ? BigInt.asUintN(64, rawLv) : rawLv;
        const rv = BigInt(shift);
        const res = lv >> rv;
        return rt.val(l.t, Number(res));
      },
    };
  }
}

export function registerAddressOfOperator(
  rt: JscppRt,
  clsType: JscppType,
  regOpAny: CppStlRuntimeHelpers['regOpAny'],
): void {
  regOpAny(rt, clsType, '&', (_rt: JscppRt, self: JscppVal) => {
    const ptrType = rt.normalPointerType(clsType);
    return rt.val(ptrType, { target: self }, false);
  });
}

export function registerStringstreamClass(
  rt: JscppRt,
  h: CppStlRuntimeHelpers,
): JscppType {
  const sig = '[__cf_sstream]';
  if (sig in rt.types) return { type: 'class', name: '__cf_sstream' };

  const ssType = rt.newClass('__cf_sstream', []);
  const strType = rt.simpleType('__cf_string');
  rt.types[rt.getTypeSignature(ssType)] = {
    father: 'object',
    handlers: {},
    cConstructor(_rt: JscppRt, _this: JscppVal) {
      _this.v = {
        __cfKind: 'sstream',
        __buf: '',
        __fail: false,
        members: {},
      };
    },
  };

  const makeSs = (initial = '') =>
    rt.val(
      ssType,
      { __cfKind: 'sstream', __buf: initial, __fail: false, members: {} },
      true,
    );

  rt.regFunc(
    (_rt: JscppRt, _this: unknown, initVal?: JscppVal) =>
      makeSs(initVal ? h.extractJsString(rt, initVal) : ''),
    'global',
    '__cf_make____cf_sstream',
    ['?'],
    ssType,
  );
  rt.regFunc(
    (_rt: JscppRt, _this: unknown, initVal?: JscppVal) =>
      makeSs(initVal ? h.extractJsString(rt, initVal) : ''),
    'global',
    '__cf_make_list____cf_sstream',
    ['?'],
    ssType,
  );

  rt.regFunc(
    (_rt: JscppRt, self: JscppVal, nextVal?: JscppVal) => {
      if (nextVal !== undefined) {
        (self.v as { __buf: string; __fail: boolean }).__buf = h.extractJsString(rt, nextVal);
        (self.v as { __fail: boolean }).__fail = false;
        return rt.val(rt.voidTypeLiteral, undefined);
      }
      return h.makeStringVal(rt, String((self.v as { __buf?: string }).__buf ?? ''));
    },
    ssType,
    'str',
    ['?'],
    strType,
  );

  rt.regFunc(
    (_rt: JscppRt, self: JscppVal) => {
      (self.v as { __fail: boolean }).__fail = false;
    },
    ssType,
    'clear',
    [],
    rt.voidTypeLiteral,
  );

  h.regOpAny(rt, ssType, '<<', (_rt: JscppRt, self: JscppVal, val: JscppVal) => {
    const state = self.v as { __buf: string };
    if (val?.t?.type === 'class' && val.t.name === '__cf_string') {
      state.__buf += h.extractJsString(rt, val);
    } else if (rt.isStringType(val)) {
      state.__buf += rt.getStringFromCharArray(val);
    } else if (rt.isPrimitiveType(val.t) && rt.isCharType(val.t)) {
      state.__buf += String.fromCharCode(Number(val.v));
    } else if (rt.isPrimitiveType(val.t) && rt.isBoolType(val.t)) {
      state.__buf += val.v ? '1' : '0';
    } else {
      state.__buf += String(val?.v ?? '');
    }
    return self;
  });

  h.regOpAny(rt, ssType, '>>', (_rt: JscppRt, self: JscppVal, target: JscppVal) => {
    const state = self.v as { __buf: string; __fail: boolean };
    const buf = state.__buf ?? '';
    if (rt.isPrimitiveType(target.t) && rt.isCharType(target.t)) {
      const trimmed = buf.replace(/^\s*/, '');
      if (trimmed.length === 0) {
        state.__fail = true;
        return self;
      }
      state.__fail = false;
      target.v = trimmed.charCodeAt(0);
      state.__buf = trimmed.slice(1);
      return self;
    }

    const trimmed = buf.replace(/^\s*/, '');
    const match = /^\S+/.exec(trimmed);
    if (!match) {
      state.__fail = true;
      return self;
    }
    const token = match[0];
    state.__buf = trimmed.slice(token.length);

    if (target.t?.type === 'class' && target.t.name === '__cf_string') {
      state.__fail = false;
      (target.v as { __str: string }).__str = token;
      return self;
    }
    if (rt.isPrimitiveType(target.t) && rt.isBoolType(target.t)) {
      const m = /^(true|false|1|0)/i.exec(token);
      if (!m) {
        state.__buf = trimmed;
        state.__fail = true;
        return self;
      }
      state.__buf = trimmed.slice(m[0].length);
      state.__fail = false;
      target.v = m[0] === '1' || m[0].toLowerCase() === 'true' ? 1 : 0;
      return self;
    }
    if (rt.isPrimitiveType(target.t) && rt.isNumericType(target.t)) {
      const numRe = rt.isIntegerType(target.t)
        ? /^[-+]?\d+/
        : /^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/;
      const m = numRe.exec(token);
      if (!m) {
        state.__buf = trimmed;
        state.__fail = true;
        return self;
      }
      const parsed = rt.isIntegerType(target.t)
        ? Number.parseInt(m[0], 10)
        : Number.parseFloat(m[0]);
      if (Number.isNaN(parsed)) {
        state.__buf = trimmed;
        state.__fail = true;
        return self;
      }
      state.__buf = trimmed.slice(m[0].length);
      state.__fail = false;
      target.v = parsed;
      return self;
    }
    if (rt.isStringType(target)) {
      state.__fail = false;
      const arr = target.v as { target: JscppVal[] };
      const limit = Math.min(token.length, arr.target.length - 1);
      for (let i = 0; i < limit; i++) {
        arr.target[i].v = token.charCodeAt(i);
      }
      if (arr.target.length > limit) arr.target[limit].v = 0;
      return self;
    }
    state.__fail = true;
    return self;
  });

  rt.regOperator(
    (_rt: JscppRt, self: JscppVal) => {
      const state = self.v as { __fail: boolean };
      return rt.val(rt.boolTypeLiteral, state.__fail ? 0 : 1);
    },
    ssType,
    'bool',
    [],
    rt.boolTypeLiteral,
  );

  h.regOpAny(rt, ssType, '!', (_rt: JscppRt, self: JscppVal) => {
    const state = self.v as { __fail: boolean };
    return rt.val(rt.boolTypeLiteral, state.__fail ? 1 : 0);
  });

  registerAddressOfOperator(rt, ssType, h.regOpAny);
  return ssType;
}

export function registerStdArraySpec(
  rt: JscppRt,
  spec: CppExtTypeSpec,
  iterType: JscppType,
  h: CppStlRuntimeHelpers,
): JscppType {
  const sig = `[${spec.canonicalName}]`;
  if (sig in rt.types) return { type: 'class', name: spec.canonicalName };

  const elemTypeName = spec.elemType ?? 'int';
  const fixedSize = Math.max(0, spec.fixedSize ?? 0);
  const arrType = rt.newClass(spec.canonicalName, []);
  rt.types[rt.getTypeSignature(arrType)] = {
    father: 'object',
    handlers: {},
    cConstructor(_rt: JscppRt, _this: JscppVal) {
      const elemType = h.resolveTypeByName(rt, elemTypeName);
      const items: JscppVal[] = [];
      for (let k = 0; k < fixedSize; k++) {
        items.push(h.makeZeroDefaultValue(rt, elemType));
      }
      _this.v = {
        __cfKind: 'array',
        __elemTypeName: elemTypeName,
        __items: items,
        members: {},
      };
    },
  };

  const makeIter = (obj: JscppVal, idx: number, dir: 1 | -1 = 1) =>
    rt.val(
      iterType,
      { __cfKind: 'iter', __kind: 'array', __container: obj, __idx: idx, __dir: dir, members: {} },
      false,
    );

  const listCtor = (_rt: JscppRt, _this: unknown, ...args: JscppVal[]) => {
    const obj = rt.defaultValue(arrType, true);
    const elemType = h.resolveTypeByName(rt, elemTypeName);
    const items = (obj.v as { __items: JscppVal[] }).__items;
    for (let k = 0; k < Math.min(fixedSize, args.length); k++) {
      items[k] = h.coerceToType(rt, elemType, args[k]);
    }
    return obj;
  };
  rt.regFunc(listCtor, 'global', `__cf_make__${spec.canonicalName}`, ['?'], arrType);
  rt.regFunc(listCtor, 'global', `__cf_make_list__${spec.canonicalName}`, ['?'], arrType);

  h.regOpAny(rt, arrType, '=', (_rt: JscppRt, l: JscppVal, r: JscppVal) => {
    const src = (r.v as { __items: JscppVal[] }).__items ?? [];
    (l.v as { __items: JscppVal[] }).__items = src.map((x) => h.deepCloneJscppVal(rt, x));
    return l;
  });

  h.regOpAny(rt, arrType, '[]', (_rt: JscppRt, self: JscppVal, idxVal: JscppVal) => {
    const items = (self.v as { __items: JscppVal[] }).__items;
    const idx = Number(idxVal.v);
    if (idx < 0 || idx >= items.length) {
      rt.raiseException(`${spec.displayName} index ${idx} out of range (size=${items.length})`);
    }
    return items[idx];
  });

  rt.regFunc(
    (_rt: JscppRt, self: JscppVal, idxVal: JscppVal) => {
      const items = (self.v as { __items: JscppVal[] }).__items;
      const idx = Number(idxVal.v);
      if (idx < 0 || idx >= items.length) {
        rt.raiseException(`${spec.displayName}.at(${idx}) out of range`);
      }
      return items[idx];
    },
    arrType,
    'at',
    ['?'],
    rt.voidTypeLiteral,
  );
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal) =>
      rt.val(rt.intTypeLiteral, (self.v as { __items: JscppVal[] }).__items.length),
    arrType,
    'size',
    [],
    rt.intTypeLiteral,
  );
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal) =>
      rt.val(rt.boolTypeLiteral, (self.v as { __items: JscppVal[] }).__items.length === 0 ? 1 : 0),
    arrType,
    'empty',
    [],
    rt.boolTypeLiteral,
  );
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal) => (self.v as { __items: JscppVal[] }).__items[0],
    arrType,
    'front',
    [],
    rt.voidTypeLiteral,
  );
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal) => {
      const items = (self.v as { __items: JscppVal[] }).__items;
      return items[items.length - 1];
    },
    arrType,
    'back',
    [],
    rt.voidTypeLiteral,
  );
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal, val: JscppVal) => {
      const items = (self.v as { __items: JscppVal[] }).__items;
      const elemType = h.resolveTypeByName(rt, elemTypeName);
      for (let k = 0; k < items.length; k++) {
        items[k] = h.coerceToType(rt, elemType, val);
      }
    },
    arrType,
    'fill',
    ['?'],
    rt.voidTypeLiteral,
  );
  rt.regFunc((_rt: JscppRt, self: JscppVal) => makeIter(self, 0, 1), arrType, 'begin', [], iterType);
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal) => makeIter(self, fixedSize, 1),
    arrType,
    'end',
    [],
    iterType,
  );
  rt.regFunc((_rt: JscppRt, self: JscppVal) => makeIter(self, 0, 1), arrType, 'cbegin', [], iterType);
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal) => makeIter(self, fixedSize, 1),
    arrType,
    'cend',
    [],
    iterType,
  );
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal) => makeIter(self, fixedSize - 1, -1),
    arrType,
    'rbegin',
    [],
    iterType,
  );
  rt.regFunc((_rt: JscppRt, self: JscppVal) => makeIter(self, -1, -1), arrType, 'rend', [], iterType);
  registerAddressOfOperator(rt, arrType, h.regOpAny);
  return arrType;
}

export function registerBitsetSpec(
  rt: JscppRt,
  spec: CppExtTypeSpec,
  h: CppStlRuntimeHelpers,
): JscppType {
  const sig = `[${spec.canonicalName}]`;
  if (sig in rt.types) return { type: 'class', name: spec.canonicalName };

  const fixedSize = Math.max(1, spec.fixedSize ?? 32);
  const bsType = rt.newClass(spec.canonicalName, []);
  const strType = rt.simpleType('__cf_string');

  rt.types[rt.getTypeSignature(bsType)] = {
    father: 'object',
    handlers: {},
    cConstructor(_rt: JscppRt, _this: JscppVal) {
      _this.v = {
        __cfKind: 'bitset',
        __bits: new Array<number>(fixedSize).fill(0),
        members: {},
      };
    },
  };

  const makeFrom = (initVal?: JscppVal) => {
    const obj = rt.defaultValue(bsType, true);
    const bits = (obj.v as { __bits: number[] }).__bits;
    if (!initVal) return obj;
    if (
      (initVal.t?.type === 'class' && initVal.t.name === '__cf_string') ||
      rt.isStringType(initVal)
    ) {
      const s = h.extractJsString(rt, initVal);
      for (let i = 0; i < Math.min(fixedSize, s.length); i++) {
        const ch = s[s.length - 1 - i];
        bits[i] = ch === '1' ? 1 : 0;
      }
    } else {
      let n = BigInt(Math.trunc(Number(initVal.v ?? 0)));
      for (let i = 0; i < fixedSize; i++) {
        bits[i] = Number((n >> BigInt(i)) & 1n);
      }
    }
    return obj;
  };

  rt.regFunc((_rt: JscppRt, _this: unknown, v?: JscppVal) => makeFrom(v), 'global', `__cf_make__${spec.canonicalName}`, ['?'], bsType);
  rt.regFunc((_rt: JscppRt, _this: unknown, v?: JscppVal) => makeFrom(v), 'global', `__cf_make_list__${spec.canonicalName}`, ['?'], bsType);

  h.regOpAny(rt, bsType, '=', (_rt: JscppRt, l: JscppVal, r: JscppVal) => {
    (l.v as { __bits: number[] }).__bits = [...((r.v as { __bits: number[] }).__bits ?? [])];
    return l;
  });

  h.regOpAny(rt, bsType, '[]', (_rt: JscppRt, self: JscppVal, idxVal: JscppVal) => {
    const bits = (self.v as { __bits: number[] }).__bits;
    const idx = Number(idxVal.v);
    if (idx < 0 || idx >= bits.length) {
      rt.raiseException(`${spec.displayName} bit index ${idx} out of range`);
    }
    const ref: JscppVal = { t: rt.intTypeLiteral, v: bits[idx], left: true };
    Object.defineProperty(ref, 'v', {
      enumerable: true,
      get() {
        return bits[idx] ?? 0;
      },
      set(nextVal: number) {
        bits[idx] = nextVal ? 1 : 0;
      },
    });
    return ref;
  });

  rt.regFunc(
    (_rt: JscppRt, self: JscppVal, idxVal: JscppVal) => {
      const bits = (self.v as { __bits: number[] }).__bits;
      const idx = Number(idxVal.v);
      return rt.val(rt.boolTypeLiteral, idx >= 0 && idx < bits.length && bits[idx] ? 1 : 0);
    },
    bsType,
    'test',
    ['?'],
    rt.boolTypeLiteral,
  );
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal, idxVal?: JscppVal, val?: JscppVal) => {
      const bits = (self.v as { __bits: number[] }).__bits;
      if (idxVal === undefined) bits.fill(1);
      else {
        const idx = Number(idxVal.v);
        if (idx >= 0 && idx < bits.length) bits[idx] = val === undefined ? 1 : val.v ? 1 : 0;
      }
      return self;
    },
    bsType,
    'set',
    ['?'],
    bsType,
  );
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal, idxVal?: JscppVal) => {
      const bits = (self.v as { __bits: number[] }).__bits;
      if (idxVal === undefined) bits.fill(0);
      else {
        const idx = Number(idxVal.v);
        if (idx >= 0 && idx < bits.length) bits[idx] = 0;
      }
      return self;
    },
    bsType,
    'reset',
    ['?'],
    bsType,
  );
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal, idxVal?: JscppVal) => {
      const bits = (self.v as { __bits: number[] }).__bits;
      if (idxVal === undefined) {
        for (let i = 0; i < bits.length; i++) bits[i] = bits[i] ? 0 : 1;
      } else {
        const idx = Number(idxVal.v);
        if (idx >= 0 && idx < bits.length) bits[idx] = bits[idx] ? 0 : 1;
      }
      return self;
    },
    bsType,
    'flip',
    ['?'],
    bsType,
  );
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal) => {
      const bits = (self.v as { __bits: number[] }).__bits;
      return rt.val(rt.intTypeLiteral, bits.reduce((acc, b) => acc + (b ? 1 : 0), 0));
    },
    bsType,
    'count',
    [],
    rt.intTypeLiteral,
  );
  rt.regFunc((_rt: JscppRt) => rt.val(rt.intTypeLiteral, fixedSize), bsType, 'size', [], rt.intTypeLiteral);
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal) =>
      rt.val(rt.boolTypeLiteral, (self.v as { __bits: number[] }).__bits.some(Boolean) ? 1 : 0),
    bsType,
    'any',
    [],
    rt.boolTypeLiteral,
  );
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal) =>
      rt.val(rt.boolTypeLiteral, (self.v as { __bits: number[] }).__bits.some(Boolean) ? 0 : 1),
    bsType,
    'none',
    [],
    rt.boolTypeLiteral,
  );
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal) =>
      rt.val(rt.boolTypeLiteral, (self.v as { __bits: number[] }).__bits.every(Boolean) ? 1 : 0),
    bsType,
    'all',
    [],
    rt.boolTypeLiteral,
  );
  const toValFn = (isLL: boolean) => (_rt: JscppRt, self: JscppVal) => {
    const bits = (self.v as { __bits: number[] }).__bits;
    let res = 0n;
    for (let i = 0; i < Math.min(bits.length, 53); i++) {
      if (bits[i]) res |= 1n << BigInt(i);
    }
    return rt.val(
      isLL ? rt.primitiveType('unsigned long long') : rt.unsignedintTypeLiteral,
      Number(res),
    );
  };
  rt.regFunc(toValFn(false), bsType, 'to_ulong', [], rt.unsignedintTypeLiteral);
  rt.regFunc(toValFn(true), bsType, 'to_ullong', [], rt.primitiveType('unsigned long long'));
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal) => {
      const bits = (self.v as { __bits: number[] }).__bits;
      let str = '';
      for (let i = bits.length - 1; i >= 0; i--) str += bits[i] ? '1' : '0';
      return h.makeStringVal(rt, str);
    },
    bsType,
    'to_string',
    [],
    strType,
  );

  // Bitwise ops `&`, `|`, `^`, `~`, `==`, `!=`
  const bitBinOp = (fn: (a: number, b: number) => number) =>
    (_rt: JscppRt, l: JscppVal, r: JscppVal) => {
      const out = rt.defaultValue(bsType, false);
      const lb = (l.v as { __bits: number[] }).__bits;
      const rb = (r.v as { __bits: number[] }).__bits;
      const ob = (out.v as { __bits: number[] }).__bits;
      for (let i = 0; i < fixedSize; i++) ob[i] = fn(lb[i] ?? 0, rb[i] ?? 0);
      return out;
    };
  h.regOpAny(rt, bsType, '&', (_rt: JscppRt, l: JscppVal, r?: JscppVal) => {
    if (r === undefined) {
      return rt.val(rt.normalPointerType(bsType), { target: l }, false);
    }
    return bitBinOp((a, b) => a & b)(_rt, l, r);
  });
  h.regOpAny(rt, bsType, '|', bitBinOp((a, b) => a | b));
  h.regOpAny(rt, bsType, '^', bitBinOp((a, b) => a ^ b));
  h.regOpAny(rt, bsType, '~', (_rt: JscppRt, l: JscppVal) => {
    const out = rt.defaultValue(bsType, false);
    const lb = (l.v as { __bits: number[] }).__bits;
    const ob = (out.v as { __bits: number[] }).__bits;
    for (let i = 0; i < fixedSize; i++) ob[i] = lb[i] ? 0 : 1;
    return out;
  });
  h.regOpAny(rt, bsType, '==', (_rt: JscppRt, a: JscppVal, b: JscppVal) => {
    const ab = (a.v as { __bits: number[] }).__bits;
    const bb = (b.v as { __bits: number[] }).__bits;
    return rt.val(rt.boolTypeLiteral, ab.every((v, i) => v === bb[i]) ? 1 : 0);
  });
  h.regOpAny(rt, bsType, '!=', (_rt: JscppRt, a: JscppVal, b: JscppVal) => {
    const ab = (a.v as { __bits: number[] }).__bits;
    const bb = (b.v as { __bits: number[] }).__bits;
    return rt.val(rt.boolTypeLiteral, ab.some((v, i) => v !== bb[i]) ? 1 : 0);
  });

  const coutVar = rt.scope[0]?.variables['cout'];
  if (coutVar) {
    rt.regOperator(
      (_rt: JscppRt, _cout: JscppVal, bs: JscppVal) => {
        const bits = (bs.v as { __bits: number[] }).__bits;
        let str = '';
        for (let i = bits.length - 1; i >= 0; i--) str += bits[i] ? '1' : '0';
        (_cout.v as { ostream: { write: (x: string) => void } }).ostream.write(str);
        return _cout;
      },
      coutVar.t,
      '<<',
      [bsType],
      coutVar.t,
    );
  }

  return bsType;
}

export function registerTupleSpec(
  rt: JscppRt,
  spec: CppExtTypeSpec,
  h: CppStlRuntimeHelpers,
): JscppType {
  const sig = `[${spec.canonicalName}]`;
  if (sig in rt.types) return { type: 'class', name: spec.canonicalName };

  const elemTypes = spec.tupleTypes ?? ['int', 'int'];
  const tupType = rt.newClass(spec.canonicalName, []);
  rt.types[rt.getTypeSignature(tupType)] = {
    father: 'object',
    handlers: {},
    cConstructor(_rt: JscppRt, _this: JscppVal) {
      const items = elemTypes.map((tn) => h.makeZeroDefaultValue(rt, h.resolveTypeByName(rt, tn)));
      _this.v = {
        __cfKind: 'tuple',
        __elemTypes: elemTypes,
        __items: items,
        members: {},
      };
    },
  };

  const makeTuple = (_rt: JscppRt, _this: unknown, ...args: JscppVal[]) => {
    const obj = rt.defaultValue(tupType, true);
    const items = (obj.v as { __items: JscppVal[] }).__items;
    for (let i = 0; i < Math.min(elemTypes.length, args.length); i++) {
      items[i] = h.coerceToType(rt, h.resolveTypeByName(rt, elemTypes[i]), args[i]);
    }
    return obj;
  };
  rt.regFunc(makeTuple, 'global', `__cf_make__${spec.canonicalName}`, ['?'], tupType);
  rt.regFunc(makeTuple, 'global', `__cf_make_list__${spec.canonicalName}`, ['?'], tupType);

  h.regOpAny(rt, tupType, '=', (_rt: JscppRt, l: JscppVal, r: JscppVal) => {
    const src = (r.v as { __items: JscppVal[] }).__items ?? [];
    (l.v as { __items: JscppVal[] }).__items = src.map((x) => h.deepCloneJscppVal(rt, x));
    return l;
  });

  const cmpTuple = (a: JscppVal, b: JscppVal): number => {
    const ia = (a.v as { __items: JscppVal[] }).__items ?? [];
    const ib = (b.v as { __items: JscppVal[] }).__items ?? [];
    const len = Math.min(ia.length, ib.length);
    for (let i = 0; i < len; i++) {
      const c = h.compareJscppValues(rt, ia[i], ib[i]);
      if (c !== 0) return c;
    }
    return ia.length - ib.length;
  };
  h.regOpAny(rt, tupType, '==', (_rt: JscppRt, a: JscppVal, b: JscppVal) =>
    rt.val(rt.boolTypeLiteral, cmpTuple(a, b) === 0 ? 1 : 0),
  );
  h.regOpAny(rt, tupType, '!=', (_rt: JscppRt, a: JscppVal, b: JscppVal) =>
    rt.val(rt.boolTypeLiteral, cmpTuple(a, b) !== 0 ? 1 : 0),
  );
  h.regOpAny(rt, tupType, '<', (_rt: JscppRt, a: JscppVal, b: JscppVal) =>
    rt.val(rt.boolTypeLiteral, cmpTuple(a, b) < 0 ? 1 : 0),
  );
  h.regOpAny(rt, tupType, '<=', (_rt: JscppRt, a: JscppVal, b: JscppVal) =>
    rt.val(rt.boolTypeLiteral, cmpTuple(a, b) <= 0 ? 1 : 0),
  );
  h.regOpAny(rt, tupType, '>', (_rt: JscppRt, a: JscppVal, b: JscppVal) =>
    rt.val(rt.boolTypeLiteral, cmpTuple(a, b) > 0 ? 1 : 0),
  );
  h.regOpAny(rt, tupType, '>=', (_rt: JscppRt, a: JscppVal, b: JscppVal) =>
    rt.val(rt.boolTypeLiteral, cmpTuple(a, b) >= 0 ? 1 : 0),
  );
  registerAddressOfOperator(rt, tupType, h.regOpAny);
  return tupType;
}

export function registerUserStructSpec(
  rt: JscppRt,
  spec: CppExtTypeSpec,
  h: CppStlRuntimeHelpers,
): JscppType {
  const sig = `[${spec.canonicalName}]`;
  if (sig in rt.types) return { type: 'class', name: spec.canonicalName };

  const fields = spec.structFields ?? [];
  const makeFieldDefault = (f: typeof fields[number], fType: JscppType): JscppVal => {
    const dt = f.defaultTokens?.filter((x) => x.kind !== 'ws' && x.kind !== 'comment') ?? [];
    if (dt.length > 0) {
      if (fType.type === 'class' && fType.name === '__cf_string' && dt[0].kind === 'str') {
        try {
          return h.makeStringVal(rt, JSON.parse(dt[0].text));
        } catch {
          return h.makeStringVal(rt, dt[0].text.slice(1, -1));
        }
      }
      if (dt[0].kind === 'ident' && (dt[0].text === 'true' || dt[0].text === 'false')) {
        return rt.val(fType, dt[0].text === 'true' ? 1 : 0, true);
      }
      if (dt[0].kind === 'char') {
        const inner = dt[0].text.slice(1, -1);
        const code = inner.startsWith('\\n') ? 10 : inner.startsWith('\\0') ? 0 : inner.charCodeAt(0) || 0;
        return rt.val(fType, code, true);
      }
      const rawNumText =
        dt[0].text === '-' && dt[1]?.kind === 'num'
          ? `-${dt[1].text}`
          : dt[0].kind === 'num'
            ? dt[0].text
            : null;
      if (rawNumText !== null) {
        const n = Number(rawNumText);
        if (!Number.isNaN(n)) return rt.val(fType, n, true);
      }
    }
    return h.makeZeroDefaultValue(rt, fType);
  };

  const memberDefs = fields.map((f) => {
    const fType = h.resolveTypeByName(rt, f.typeName);
    return {
      name: f.name,
      type: fType,
      initialize: () => makeFieldDefault(f, fType),
    };
  });

  const structType = rt.newClass(spec.canonicalName, memberDefs);
  const origCtor = rt.types[rt.getTypeSignature(structType)].cConstructor!;
  rt.types[rt.getTypeSignature(structType)].father = 'object';
  rt.types[rt.getTypeSignature(structType)].cConstructor = (_rt: JscppRt, _this: JscppVal) => {
    origCtor(_rt, _this);
    (_this.v as { __cfKind: string }).__cfKind = 'struct';
  };

  const makeStruct = (_rt: JscppRt, _this: unknown, ...args: JscppVal[]) => {
    const obj = rt.defaultValue(structType, true);
    const members = (obj.v as { members: Record<string, JscppVal> }).members;
    for (let i = 0; i < Math.min(fields.length, args.length); i++) {
      const f = fields[i];
      members[f.name] = h.coerceToType(rt, h.resolveTypeByName(rt, f.typeName), args[i]);
    }
    return obj;
  };
  rt.regFunc(makeStruct, 'global', `__cf_make__${spec.canonicalName}`, ['?'], structType);
  rt.regFunc(makeStruct, 'global', `__cf_make_list__${spec.canonicalName}`, ['?'], structType);

  h.regOpAny(rt, structType, '=', (_rt: JscppRt, l: JscppVal, r: JscppVal) => {
    const lm = (l.v as { members: Record<string, JscppVal> }).members;
    const rm = (r.v as { members: Record<string, JscppVal> }).members;
    for (const f of fields) {
      if (rm[f.name] !== undefined) {
        lm[f.name] = h.deepCloneJscppVal(rt, rm[f.name]);
      }
    }
    return l;
  });

  const cmpStruct = (a: JscppVal, b: JscppVal): number => {
    const am = (a.v as { members: Record<string, JscppVal> }).members;
    const bm = (b.v as { members: Record<string, JscppVal> }).members;
    for (const f of fields) {
      const c = h.compareJscppValues(rt, am[f.name], bm[f.name]);
      if (c !== 0) return c;
    }
    return 0;
  };
  h.regOpAny(rt, structType, '==', (_rt: JscppRt, a: JscppVal, b: JscppVal) =>
    rt.val(rt.boolTypeLiteral, cmpStruct(a, b) === 0 ? 1 : 0),
  );
  h.regOpAny(rt, structType, '!=', (_rt: JscppRt, a: JscppVal, b: JscppVal) =>
    rt.val(rt.boolTypeLiteral, cmpStruct(a, b) !== 0 ? 1 : 0),
  );
  h.regOpAny(rt, structType, '<', (_rt: JscppRt, a: JscppVal, b: JscppVal) =>
    rt.val(rt.boolTypeLiteral, cmpStruct(a, b) < 0 ? 1 : 0),
  );
  registerAddressOfOperator(rt, structType, h.regOpAny);
  return structType;
}

export function registerExtensionGlobals(rt: JscppRt, h: CppStlRuntimeHelpers): void {
  const gVars = rt.scope[0].variables;

  if (!('make_tuple' in gVars)) {
    rt.regFunc(
      (_rt: JscppRt, _this: unknown, ...args: JscppVal[]) => {
        const typeNames = args.map((a) => rt.makeTypeString(a.t));
        const specName = `__cf_tuple__${typeNames.map((n) => n.replace(/\s+/g, '_')).join('__')}`;
        const tupType = registerTupleSpec(
          rt,
          {
            canonicalName: specName,
            displayName: `tuple<${typeNames.join(', ')}>`,
            kind: 'tuple',
            tupleTypes: typeNames,
          },
          h,
        );
        const obj = rt.defaultValue(tupType, true);
        (obj.v as { __items: JscppVal[] }).__items = args.map((a) => h.deepCloneJscppVal(rt, a));
        return obj;
      },
      'global',
      'make_tuple',
      ['?'],
      rt.voidTypeLiteral,
    );
  }

  const getTupleOrPairElem = (_rt: JscppRt, _this: unknown, obj: JscppVal, idxVal: JscppVal) => {
    const idx = Math.max(0, Number(idxVal.v));
    const bag = obj.v as {
      __cfKind?: string;
      __items?: JscppVal[];
      members?: Record<string, JscppVal>;
    };
    if (bag.__cfKind === 'pair' && bag.members) {
      return idx === 0 ? bag.members.first : bag.members.second;
    }
    if (Array.isArray(bag.__items)) {
      if (idx >= bag.__items.length) {
        rt.raiseException(`get<${idx}>() out of bounds`);
      }
      return bag.__items[idx];
    }
    return rt.val(rt.intTypeLiteral, 0);
  };

  if (!('__cf_tuple_get' in gVars)) {
    rt.regFunc(getTupleOrPairElem, 'global', '__cf_tuple_get', ['?'], rt.voidTypeLiteral);
  }
  if (!('__cf_sb_get' in gVars)) {
    rt.regFunc(getTupleOrPairElem, 'global', '__cf_sb_get', ['?'], rt.voidTypeLiteral);
  }

  const initListSig = '[__cf_init_list]';
  if (!(initListSig in rt.types)) {
    rt.newClass('__cf_init_list', []);
    rt.types[initListSig].father = 'object';
  }
  const initListType: JscppType = { type: 'class', name: '__cf_init_list' };
  if (!('__cf_init_list' in gVars)) {
    rt.regFunc(
      (_rt: JscppRt, _this: unknown, ...args: JscppVal[]) =>
        rt.val(
          initListType,
          {
            __cfKind: 'init_list',
            __items: args.map((a) => h.deepCloneJscppVal(rt, a)),
            members: {},
          },
          false,
        ),
      'global',
      '__cf_init_list',
      ['?'],
      initListType,
    );
  }

  if (!('__cf_zero_arr' in gVars)) {
    const zeroWalk = (node: JscppVal) => {
      if (!node || typeof node !== 'object') return;
      if (rt.isArrayType(node) && Array.isArray((node.v as { target?: JscppVal[] })?.target)) {
        for (const elem of (node.v as { target: JscppVal[] }).target) {
          zeroWalk(elem);
        }
        return;
      }
      if (rt.isPrimitiveType(node)) {
        node.v = 0;
      }
    };
    rt.regFunc(
      (_rt: JscppRt, _this: unknown, arr: JscppVal) => {
        zeroWalk(arr);
      },
      'global',
      '__cf_zero_arr',
      ['?'],
      rt.voidTypeLiteral,
    );
  }
  const hasGlobal = (name: string): boolean => {
    if (name in gVars) return true;
    const gHandlers = rt.types['global']?.handlers;
    return Boolean(gHandlers && name in gHandlers);
  };
  // Missing math helpers
  if (!hasGlobal('round')) {
    rt.regFunc(
      (_rt: JscppRt, _this: unknown, x: JscppVal) => {
        const v = Number(x.v);
        return rt.val(rt.doubleTypeLiteral, v >= 0 ? Math.floor(v + 0.5) : Math.ceil(v - 0.5));
      },
      'global',
      'round',
      [rt.doubleTypeLiteral],
      rt.doubleTypeLiteral,
    );
  }
  if (!hasGlobal('trunc')) {
    rt.regFunc(
      (_rt: JscppRt, _this: unknown, x: JscppVal) => rt.val(rt.doubleTypeLiteral, Math.trunc(Number(x.v))),
      'global',
      'trunc',
      [rt.doubleTypeLiteral],
      rt.doubleTypeLiteral,
    );
  }
  if (!hasGlobal('cbrt')) {
    rt.regFunc(
      (_rt: JscppRt, _this: unknown, x: JscppVal) => rt.val(rt.doubleTypeLiteral, Math.cbrt(Number(x.v))),
      'global',
      'cbrt',
      [rt.doubleTypeLiteral],
      rt.doubleTypeLiteral,
    );
  }
  if (!hasGlobal('log2')) {
    rt.regFunc(
      (_rt: JscppRt, _this: unknown, x: JscppVal) => rt.val(rt.doubleTypeLiteral, Math.log2(Number(x.v))),
      'global',
      'log2',
      [rt.doubleTypeLiteral],
      rt.doubleTypeLiteral,
    );
  }
  if (!hasGlobal('hypot')) {
    rt.regFunc(
      (_rt: JscppRt, _this: unknown, x: JscppVal, y: JscppVal) =>
        rt.val(rt.doubleTypeLiteral, Math.hypot(Number(x.v), Number(y.v))),
      'global',
      'hypot',
      [rt.doubleTypeLiteral, rt.doubleTypeLiteral],
      rt.doubleTypeLiteral,
    );
  }
  if (!hasGlobal('fmod')) {
    rt.regFunc(
      (_rt: JscppRt, _this: unknown, x: JscppVal, y: JscppVal) =>
        rt.val(rt.doubleTypeLiteral, Number(x.v) % Number(y.v)),
      'global',
      'fmod',
      [rt.doubleTypeLiteral, rt.doubleTypeLiteral],
      rt.doubleTypeLiteral,
    );
  }
  if (!hasGlobal('llabs')) {
    rt.regFunc(
      (_rt: JscppRt, _this: unknown, x: JscppVal) =>
        rt.val(rt.primitiveType('long long'), Math.abs(Number(x.v))),
      'global',
      'llabs',
      [rt.primitiveType('long long')],
      rt.primitiveType('long long'),
    );
  }
  if (!hasGlobal('labs')) {
    rt.regFunc(
      (_rt: JscppRt, _this: unknown, x: JscppVal) =>
        rt.val(rt.longTypeLiteral, Math.abs(Number(x.v))),
      'global',
      'labs',
      [rt.longTypeLiteral],
      rt.longTypeLiteral,
    );
  }
  // Ensure `memset` is available for C/C++ arrays
  if (!hasGlobal('memset')) {
    const fillWalk = (node: JscppVal, byteVal: number) => {
      if (!node || typeof node !== 'object') return;
      if (rt.isArrayType(node) && Array.isArray((node.v as { target?: JscppVal[] })?.target)) {
        for (const elem of (node.v as { target: JscppVal[] }).target) {
          fillWalk(elem, byteVal);
        }
        return;
      }
      if (rt.isPrimitiveType(node)) {
        const b = byteVal & 0xff;
        if (b === 0) node.v = 0;
        else if (b === 0xff && !rt.isCharType(node.t)) node.v = -1;
        else if (rt.isCharType(node.t)) node.v = b;
        else {
          const repeated = ((b << 24) | (b << 16) | (b << 8) | b) | 0;
          node.v = repeated;
        }
      }
    };
    rt.regFunc(
      (_rt: JscppRt, _this: unknown, dst: JscppVal, val: JscppVal) => {
        fillWalk(dst, Number(val.v));
        return dst;
      },
      'global',
      'memset',
      ['?'],
      rt.voidTypeLiteral,
    );
  }
}
