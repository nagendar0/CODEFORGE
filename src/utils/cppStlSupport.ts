import {
  type CppExtTypeSpec,
  type CppToken,
  expandEnums,
  expandPreprocessorMacros,
  expandTypeAliases,
  extractAndLowerUserStructs,
  normalizeBraceCallArgs,
  normalizeLambdas,
  normalizeLongLongLiterals,
  normalizeMultiDimArrayInits,
  normalizeNewDelete,
  normalizePrimitiveReferences,
  normalizeStructuredBindings,
} from './cppLanguageExtensions';
import {
  type CppStlRuntimeHelpers,
  type JscppRt,
  type JscppType,
  type JscppVal,
  patch64BitLongLongRuntime,
  registerAddressOfOperator,
  registerBitsetSpec,
  registerExtensionGlobals,
  registerStdArraySpec,
  registerStringstreamClass,
  registerTupleSpec,
  registerUserStructSpec,
} from './cppExtRuntime';
import {
  I64_MAX,
  I64_MIN,
  U64_MAX,
  is64BitType,
  is64BitUnsignedName,
  parseBigIntPrefix,
  toBigIntExact,
  wrap64,
} from './cppInt64';

export type StlTypeSpec = CppExtTypeSpec;

export interface PreprocessedCppResult {
  code: string;
  specs: Map<string, StlTypeSpec>;
}

type Token = CppToken;

const CPP_BUILTIN_CASTS = new Set([
  'static_cast',
  'const_cast',
  'reinterpret_cast',
  'dynamic_cast',
]);

const CPP_TEMPLATE_CONTAINERS = new Set([
  'set',
  'unordered_set',
  'multiset',
  'vector',
  'deque',
  'list',
  'map',
  'unordered_map',
  'multimap',
  'stack',
  'queue',
  'priority_queue',
  'pair',
  'array',
  'bitset',
  'tuple',
]);

const CPP_TEMPLATE_CALLS = new Set(['min', 'max', 'swap']);
const CPP_TEMPLATE_COMPARATORS = new Set(['greater', 'less']);

const CPP_TYPE_KEYWORDS = new Set([
  'void',
  'bool',
  'char',
  'signed',
  'unsigned',
  'short',
  'int',
  'long',
  'float',
  'double',
  'wchar_t',
  'char16_t',
  'char32_t',
  'const',
  'struct',
  '__cf_string',
  '__cf_auto',
]);

export const CPP_STDLIB_EXTRA_GLOBAL_KEYS = [
  'cerr',
  'clog',
  'INT_MAX',
  'INT_MIN',
  'UINT_MAX',
  'LLONG_MAX',
  'LLONG_MIN',
  'ULLONG_MAX',
  'DBL_MAX',
  'DBL_MIN',
  'EOF',
  'hex',
  'oct',
  'dec',
  '__builtin_popcount',
  '__builtin_popcountl',
  '__builtin_popcountll',
  '__builtin_clz',
  '__builtin_clzll',
  '__builtin_ctz',
  '__builtin_ctzll',
  '__builtin_parity',
  '__builtin_parityll',
  'next_permutation',
  'prev_permutation',
  'nth_element',
  'partial_sort',
  'stable_sort',
];

function tokenizeCpp(source: string): Token[] {
  const tokens: Token[] = [];
  const n = source.length;
  let i = 0;

  while (i < n) {
    const ch = source[i];

    // Whitespace (keep exact newlines)
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n' || ch === '\v' || ch === '\f') {
      let j = i + 1;
      while (j < n) {
        const c = source[j];
        if (c !== ' ' && c !== '\t' && c !== '\r' && c !== '\n' && c !== '\v' && c !== '\f') break;
        j++;
      }
      tokens.push({ kind: 'ws', text: source.slice(i, j) });
      i = j;
      continue;
    }

    // Line comment
    if (ch === '/' && source[i + 1] === '/') {
      let j = i + 2;
      while (j < n && source[j] !== '\n') j++;
      tokens.push({ kind: 'comment', text: source.slice(i, j) });
      i = j;
      continue;
    }

    // Block comment
    if (ch === '/' && source[i + 1] === '*') {
      let j = i + 2;
      while (j < n && !(source[j] === '*' && source[j + 1] === '/')) j++;
      if (j < n) j += 2;
      tokens.push({ kind: 'comment', text: source.slice(i, j) });
      i = j;
      continue;
    }

    // Preprocessor directive at start of line
    if (ch === '#') {
      let prevIdx = tokens.length - 1;
      let atLineStart = true;
      while (prevIdx >= 0) {
        const pt = tokens[prevIdx];
        if (pt.kind === 'ws') {
          if (pt.text.includes('\n')) break;
          prevIdx--;
          continue;
        }
        if (pt.kind === 'comment') {
          if (pt.text.includes('\n')) break;
          prevIdx--;
          continue;
        }
        atLineStart = false;
        break;
      }
      if (atLineStart) {
        let j = i + 1;
        while (j < n) {
          if (source[j] === '\\' && source[j + 1] === '\n') {
            j += 2;
            continue;
          }
          if (source[j] === '\\' && source[j + 1] === '\r' && source[j + 2] === '\n') {
            j += 3;
            continue;
          }
          if (source[j] === '\n') break;
          j++;
        }
        let directive = source.slice(i, j);
        directive = directive
          .replace(/^(\s*#\s*include)\s*</, '$1 <')
          .replace(/<\s*bits\/stdc\+\+\.h\s*>/g, '<bits_stdcpp>');
        tokens.push({ kind: 'prep', text: directive });
        i = j;
        continue;
      }
    }

    // String literal
    if (ch === '"') {
      let j = i + 1;
      while (j < n) {
        if (source[j] === '\\') {
          j += 2;
          continue;
        }
        if (source[j] === '"') {
          j++;
          break;
        }
        if (source[j] === '\n') break;
        j++;
      }
      tokens.push({ kind: 'str', text: source.slice(i, j) });
      i = j;
      continue;
    }

    // Char literal
    if (ch === "'") {
      let j = i + 1;
      while (j < n) {
        if (source[j] === '\\') {
          j += 2;
          continue;
        }
        if (source[j] === "'") {
          j++;
          break;
        }
        if (source[j] === '\n') break;
        j++;
      }
      tokens.push({ kind: 'char', text: source.slice(i, j) });
      i = j;
      continue;
    }

    // Identifier
    if ((ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || ch === '_') {
      let j = i + 1;
      while (j < n) {
        const c = source[j];
        if (
          (c >= 'A' && c <= 'Z') ||
          (c >= 'a' && c <= 'z') ||
          (c >= '0' && c <= '9') ||
          c === '_'
        ) {
          j++;
        } else {
          break;
        }
      }
      tokens.push({ kind: 'ident', text: source.slice(i, j) });
      i = j;
      continue;
    }

    // Number
    if ((ch >= '0' && ch <= '9') || (ch === '.' && source[i + 1] >= '0' && source[i + 1] <= '9')) {
      let j = i + 1;
      while (j < n) {
        const c = source[j];
        if (
          (c >= '0' && c <= '9') ||
          (c >= 'a' && c <= 'z') ||
          (c >= 'A' && c <= 'Z') ||
          c === '_' ||
          c === '.'
        ) {
          j++;
          if ((c === 'e' || c === 'E') && (source[j] === '+' || source[j] === '-')) {
            j++;
          }
        } else {
          break;
        }
      }
      tokens.push({ kind: 'num', text: source.slice(i, j) });
      i = j;
      continue;
    }

    // Multi-char operators
    const three = source.slice(i, i + 3);
    if (three === '<<=' || three === '>>=') {
      tokens.push({ kind: 'op', text: three });
      i += 3;
      continue;
    }
    const two = source.slice(i, i + 2);
    if (
      two === '::' ||
      two === '->' ||
      two === '<<' ||
      two === '>>' ||
      two === '<=' ||
      two === '>=' ||
      two === '==' ||
      two === '!=' ||
      two === '&&' ||
      two === '||' ||
      two === '++' ||
      two === '--' ||
      two === '+=' ||
      two === '-=' ||
      two === '*=' ||
      two === '/=' ||
      two === '%=' ||
      two === '&=' ||
      two === '|=' ||
      two === '^='
    ) {
      tokens.push({ kind: 'op', text: two });
      i += 2;
      continue;
    }

    if ('(){}[],.;:'.includes(ch)) {
      tokens.push({ kind: 'punct', text: ch });
      i++;
      continue;
    }

    tokens.push({ kind: 'op', text: ch });
    i++;
  }

  return tokens;
}

function isTrivia(t: Token | undefined): boolean {
  return !t || t.kind === 'ws' || t.kind === 'comment';
}

function nextCodeIdx(tokens: Token[], idx: number): number {
  let i = idx;
  while (i < tokens.length && isTrivia(tokens[i])) i++;
  return i;
}

function prevCodeIdx(tokens: Token[], idx: number): number {
  let i = idx;
  while (i >= 0 && isTrivia(tokens[i])) i--;
  return i;
}

function preserveNewlines(tokens: Token[], start: number, end: number): string {
  let nl = '';
  for (let i = start; i <= end; i++) {
    const t = tokens[i];
    if (!t) continue;
    for (const ch of t.text) {
      if (ch === '\n') nl += '\n';
    }
  }
  return nl;
}

function findMatchingDelim(
  tokens: Token[],
  openIdx: number,
  openCh: string,
  closeCh: string,
): number {
  let depth = 0;
  for (let i = openIdx; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.kind === 'punct' || t.kind === 'op') {
      if (t.text === openCh) depth++;
      else if (t.text === closeCh) {
        depth--;
        if (depth === 0) return i;
      }
    }
  }
  return -1;
}

function splitTopLevelCommas(tokens: Token[]): Token[][] {
  const parts: Token[][] = [];
  let cur: Token[] = [];
  let parenDepth = 0;
  let angleDepth = 0;
  let braceDepth = 0;
  let bracketDepth = 0;

  for (const t of tokens) {
    if (t.kind === 'punct' || t.kind === 'op') {
      if (t.text === '(') parenDepth++;
      else if (t.text === ')') parenDepth = Math.max(0, parenDepth - 1);
      else if (t.text === '{') braceDepth++;
      else if (t.text === '}') braceDepth = Math.max(0, braceDepth - 1);
      else if (t.text === '[') bracketDepth++;
      else if (t.text === ']') bracketDepth = Math.max(0, bracketDepth - 1);
      else if (t.text === '<' && parenDepth === 0) angleDepth++;
      else if (t.text === '>' && parenDepth === 0 && angleDepth > 0) angleDepth--;
      else if (t.text === '>>' && parenDepth === 0 && angleDepth > 0) {
        angleDepth = Math.max(0, angleDepth - 2);
      } else if (
        t.text === ',' &&
        parenDepth === 0 &&
        angleDepth === 0 &&
        braceDepth === 0 &&
        bracketDepth === 0
      ) {
        parts.push(cur);
        cur = [];
        continue;
      }
    }
    cur.push(t);
  }
  if (cur.length > 0 || parts.length > 0) {
    parts.push(cur);
  }
  return parts;
}

function sanitizeTypeTag(typeStr: string): string {
  const trimmed = typeStr.trim();
  if (trimmed === 'long long' || trimmed === 'long long int' || trimmed === 'll') return 'll';
  if (trimmed === 'unsigned long long' || trimmed === 'unsigned long long int' || trimmed === 'ull')
    return 'ull';
  if (trimmed === 'unsigned int') return 'uint';
  if (trimmed === 'unsigned long') return 'ulong';
  if (trimmed === 'unsigned char') return 'uchar';
  if (trimmed === 'signed char') return 'schar';
  return trimmed.replace(/\s+/g, '_').replace(/[^A-Za-z0-9_]/g, '_');
}

function canonicalPrimitiveFromTokens(
  rawTokens: Token[],
  specs: Map<string, StlTypeSpec>,
): { canonical: string; display: string } {
  // Recursively expand any nested templates inside rawTokens first
  const expanded = resolveTemplatesInTokens(rawTokens, specs);
  const words: string[] = [];
  for (const t of expanded) {
    if (isTrivia(t) || t.kind === 'prep') continue;
    if (t.kind === 'ident' && (t.text === 'const' || t.text === 'volatile' || t.text === 'struct')) {
      continue;
    }
    if (t.kind === 'op' && (t.text === '&' || t.text === '*')) {
      continue;
    }
    words.push(t.text);
  }
  const joined = words.join(' ').trim() || 'int';
  if (joined === 'string') {
    ensureBuiltinSpec(specs, '__cf_string', {
      canonicalName: '__cf_string',
      displayName: 'string',
      kind: 'string',
    });
    return { canonical: '__cf_string', display: 'string' };
  }
  if (joined === 'stringstream' || joined === 'istringstream' || joined === 'ostringstream') {
    ensureBuiltinSpec(specs, '__cf_sstream', {
      canonicalName: '__cf_sstream',
      displayName: 'stringstream',
      kind: 'sstream',
    });
    return { canonical: '__cf_sstream', display: 'stringstream' };
  }
  if (joined === 'll') return { canonical: 'long long', display: 'long long' };
  if (joined === 'ull') return { canonical: 'unsigned long long', display: 'unsigned long long' };
  const existing = specs.get(joined);
  if (existing) {
    return { canonical: existing.canonicalName, display: existing.displayName };
  }
  return { canonical: joined, display: joined };
}

function ensureBuiltinSpec(
  specs: Map<string, StlTypeSpec>,
  canonicalName: string,
  spec: StlTypeSpec,
): void {
  if (!specs.has(canonicalName)) {
    specs.set(canonicalName, spec);
  }
}

function registerContainerSpec(
  containerName: string,
  args: Array<{ canonical: string; display: string }>,
  specs: Map<string, StlTypeSpec>,
): { canonical: string; display: string } {
  const c = containerName;

  if (c === 'set' || c === 'unordered_set' || c === 'multiset') {
    const elem = args[0] ?? { canonical: 'int', display: 'int' };
    const isDesc =
      c !== 'unordered_set' &&
      args.slice(1).some((a) => a.canonical.includes('__cf_greater') || a.display.includes('greater'));
    const prefix =
      c === 'set'
        ? isDesc ? '__cf_set_desc__' : '__cf_set__'
        : c === 'unordered_set'
          ? '__cf_uset__'
          : isDesc ? '__cf_mset_desc__' : '__cf_mset__';
    const canonical = `${prefix}${sanitizeTypeTag(elem.canonical)}`;
    const display = isDesc ? `${c}<${elem.display}, greater<${elem.display}>>` : `${c}<${elem.display}>`;
    ensureBuiltinSpec(specs, canonical, {
      canonicalName: canonical,
      displayName: display,
      kind: c,
      elemType: elem.canonical,
      minHeap: isDesc,
    });
    return { canonical, display };
  }

  if (c === 'vector' || c === 'deque' || c === 'list' || c === 'stack' || c === 'queue') {
    const elem = args[0] ?? { canonical: 'int', display: 'int' };
    const prefix =
      c === 'vector'
        ? '__cf_vec__'
        : c === 'deque'
          ? '__cf_deque__'
          : c === 'list'
            ? '__cf_list__'
            : c === 'stack'
              ? '__cf_stack__'
              : '__cf_queue__';
    const canonical = `${prefix}${sanitizeTypeTag(elem.canonical)}`;
    const display = `${c}<${elem.display}>`;
    ensureBuiltinSpec(specs, canonical, {
      canonicalName: canonical,
      displayName: display,
      kind: c,
      elemType: elem.canonical,
    });
    return { canonical, display };
  }

  if (c === 'priority_queue') {
    const elem = args[0] ?? { canonical: 'int', display: 'int' };
    const isMin = args.some((a) => a.canonical.includes('__cf_greater') || a.display.includes('greater'));
    const canonical = `${isMin ? '__cf_pq_min__' : '__cf_pq__'}${sanitizeTypeTag(elem.canonical)}`;
    const display = isMin
      ? `priority_queue<${elem.display}, vector<${elem.display}>, greater<${elem.display}>>`
      : `priority_queue<${elem.display}>`;
    ensureBuiltinSpec(specs, canonical, {
      canonicalName: canonical,
      displayName: display,
      kind: 'priority_queue',
      elemType: elem.canonical,
      minHeap: isMin,
    });
    return { canonical, display };
  }

  if (c === 'map' || c === 'multimap' || c === 'unordered_map') {
    const key = args[0] ?? { canonical: 'int', display: 'int' };
    const val = args[1] ?? { canonical: 'int', display: 'int' };
    const isDesc =
      (c === 'map' || c === 'multimap') &&
      args.slice(2).some((a) => a.canonical.includes('__cf_greater') || a.display.includes('greater'));
    const prefix =
      c === 'map'
        ? (isDesc ? '__cf_map_desc__' : '__cf_map__')
        : c === 'multimap'
          ? (isDesc ? '__cf_mmap_desc__' : '__cf_mmap__')
          : '__cf_umap__';
    const canonical = `${prefix}${sanitizeTypeTag(key.canonical)}__${sanitizeTypeTag(val.canonical)}`;
    const display = isDesc
      ? `${c}<${key.display}, ${val.display}, greater<${key.display}>>`
      : `${c}<${key.display}, ${val.display}>`;
    ensureBuiltinSpec(specs, canonical, {
      canonicalName: canonical,
      displayName: display,
      kind: c,
      keyType: key.canonical,
      valType: val.canonical,
      minHeap: isDesc,
    });
    return { canonical, display };
  }

  if (c === 'pair') {
    const first = args[0] ?? { canonical: 'int', display: 'int' };
    const second = args[1] ?? { canonical: 'int', display: 'int' };
    const canonical = `__cf_pair__${sanitizeTypeTag(first.canonical)}__${sanitizeTypeTag(second.canonical)}`;
    const display = `pair<${first.display}, ${second.display}>`;
    ensureBuiltinSpec(specs, canonical, {
      canonicalName: canonical,
      displayName: display,
      kind: 'pair',
      keyType: first.canonical,
      valType: second.canonical,
    });
    return { canonical, display };
  }

  if (c === 'array') {
    const elem = args[0] ?? { canonical: 'int', display: 'int' };
    const sizeNum = Math.max(0, Number.parseInt(args[1]?.canonical ?? '0', 10) || 0);
    const canonical = `__cf_arr__${sanitizeTypeTag(elem.canonical)}__${sizeNum}`;
    const display = `array<${elem.display}, ${sizeNum}>`;
    ensureBuiltinSpec(specs, canonical, {
      canonicalName: canonical,
      displayName: display,
      kind: 'array',
      elemType: elem.canonical,
      fixedSize: sizeNum,
    });
    return { canonical, display };
  }

  if (c === 'bitset') {
    const sizeNum = Math.max(1, Number.parseInt(args[0]?.canonical ?? '32', 10) || 32);
    const canonical = `__cf_bitset__${sizeNum}`;
    const display = `bitset<${sizeNum}>`;
    ensureBuiltinSpec(specs, canonical, {
      canonicalName: canonical,
      displayName: display,
      kind: 'bitset',
      fixedSize: sizeNum,
    });
    return { canonical, display };
  }

  if (c === 'tuple') {
    const tArgs = args.length > 0 ? args : [{ canonical: 'int', display: 'int' }];
    const canonical = `__cf_tuple__${tArgs.map((a) => sanitizeTypeTag(a.canonical)).join('__')}`;
    const display = `tuple<${tArgs.map((a) => a.display).join(', ')}>`;
    ensureBuiltinSpec(specs, canonical, {
      canonicalName: canonical,
      displayName: display,
      kind: 'tuple',
      tupleTypes: tArgs.map((a) => a.canonical),
    });
    return { canonical, display };
  }

  return { canonical: containerName, display: containerName };
}

function findMatchingAngleBracket(tokens: Token[], openIdx: number): {
  endIdx: number;
  splitTrailingGt: boolean;
  innerClosedByDoubleGt: boolean;
} | null {
  let depth = 0;
  for (let i = openIdx; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.kind === 'prep' || t.kind === 'str') return null;
    if (t.kind === 'punct') {
      if (t.text === ';' || t.text === '{' || t.text === '}' || t.text === '(' || t.text === ')') {
        return null;
      }
      continue;
    }
    if (t.kind === 'op') {
      if (t.text === '<') {
        depth++;
        continue;
      }
      if (t.text === '>') {
        depth--;
        if (depth === 0) {
          return { endIdx: i, splitTrailingGt: false, innerClosedByDoubleGt: false };
        }
        continue;
      }
      if (t.text === '>>') {
        depth -= 2;
        if (depth === 0) {
          return { endIdx: i, splitTrailingGt: false, innerClosedByDoubleGt: true };
        }
        if (depth < 0) {
          return { endIdx: i, splitTrailingGt: true, innerClosedByDoubleGt: false };
        }
        continue;
      }
      if (
        t.text === '=' ||
        t.text === '+' ||
        t.text === '-' ||
        t.text === '/' ||
        t.text === '%' ||
        t.text === '!' ||
        t.text === '&&' ||
        t.text === '||' ||
        t.text === '<<' ||
        t.text === '<=' ||
        t.text === '>=' ||
        t.text === '==' ||
        t.text === '!='
      ) {
        return null;
      }
    }
  }
  return null;
}

function resolveTemplatesInTokens(tokens: Token[], specs: Map<string, StlTypeSpec>): Token[] {
  const out: Token[] = [];
  let i = 0;

  while (i < tokens.length) {
    const t = tokens[i];

    // Map `string` (not after `.` or `->`) -> `__cf_string`
    if (t.kind === 'ident' && t.text === 'string') {
      const prev = prevCodeIdx(tokens, i - 1);
      const prevTok = prev >= 0 ? tokens[prev] : undefined;
      if (!prevTok || (prevTok.text !== '.' && prevTok.text !== '->')) {
        ensureBuiltinSpec(specs, '__cf_string', {
          canonicalName: '__cf_string',
          displayName: 'string',
          kind: 'string',
        });
        out.push({ kind: 'ident', text: '__cf_string' });
        i++;
        continue;
      }
    }

    // Map `stringstream` / `istringstream` / `ostringstream` -> `__cf_sstream`
    if (
      t.kind === 'ident' &&
      (t.text === 'stringstream' || t.text === 'istringstream' || t.text === 'ostringstream')
    ) {
      const prev = prevCodeIdx(tokens, i - 1);
      const prevTok = prev >= 0 ? tokens[prev] : undefined;
      if (!prevTok || (prevTok.text !== '.' && prevTok.text !== '->')) {
        ensureBuiltinSpec(specs, '__cf_sstream', {
          canonicalName: '__cf_sstream',
          displayName: 'stringstream',
          kind: 'sstream',
        });
        out.push({ kind: 'ident', text: '__cf_sstream' });
        i++;
        continue;
      }
    }

    // Map `auto` -> `__cf_auto`
    if (t.kind === 'ident' && t.text === 'auto') {
      const prev = prevCodeIdx(tokens, i - 1);
      const prevTok = prev >= 0 ? tokens[prev] : undefined;
      if (!prevTok || (prevTok.text !== '.' && prevTok.text !== '->')) {
        ensureBuiltinSpec(specs, '__cf_auto', {
          canonicalName: '__cf_auto',
          displayName: 'auto',
          kind: 'auto',
        });
        out.push({ kind: 'ident', text: '__cf_auto' });
        i++;
        continue;
      }
    }

    // Map `get<I>(expr)` -> `__cf_tuple_get(expr, I)`
    if (t.kind === 'ident' && t.text === 'get') {
      const prev = prevCodeIdx(tokens, i - 1);
      const prevTok = prev >= 0 ? tokens[prev] : undefined;
      if (!prevTok || (prevTok.text !== '.' && prevTok.text !== '->')) {
        const ltIdx = nextCodeIdx(tokens, i + 1);
        if (ltIdx < tokens.length && tokens[ltIdx].text === '<') {
          const match = findMatchingAngleBracket(tokens, ltIdx);
          if (match && !match.splitTrailingGt) {
            const afterGt = nextCodeIdx(tokens, match.endIdx + 1);
            if (afterGt < tokens.length && tokens[afterGt].text === '(') {
              const closeP = findMatchingDelim(tokens, afterGt, '(', ')');
              if (closeP !== -1) {
                const idxTokens = tokens.slice(ltIdx + 1, match.endIdx).filter((x) => !isTrivia(x));
                const argTokens = resolveTemplatesInTokens(
                  tokens.slice(afterGt + 1, closeP),
                  specs,
                );
                const nl = preserveNewlines(tokens, i, afterGt);
                out.push({ kind: 'ident', text: '__cf_tuple_get' });
                out.push({ kind: 'punct', text: '(' });
                out.push(...argTokens);
                out.push({ kind: 'punct', text: ',' });
                out.push({ kind: 'ws', text: ' ' });
                out.push(...idxTokens);
                out.push({ kind: 'punct', text: ')' });
                if (nl) out.push({ kind: 'ws', text: nl });
                i = closeP + 1;
                continue;
              }
            }
          }
        }
      }
    }

    // Map `static_cast<T>(expr)` etc. -> `((T)(expr))`
    if (t.kind === 'ident' && CPP_BUILTIN_CASTS.has(t.text)) {
      const ltIdx = nextCodeIdx(tokens, i + 1);
      if (ltIdx < tokens.length && tokens[ltIdx].text === '<') {
        const match = findMatchingAngleBracket(tokens, ltIdx);
        if (match && !match.splitTrailingGt) {
          const afterGt = nextCodeIdx(tokens, match.endIdx + 1);
          if (afterGt < tokens.length && tokens[afterGt].text === '(') {
            const innerTypeTokens = resolveTemplatesInTokens(
              tokens.slice(ltIdx + 1, match.endIdx),
              specs,
            );
            const nl = preserveNewlines(tokens, i, afterGt - 1);
            out.push({ kind: 'punct', text: '(' });
            out.push({ kind: 'punct', text: '(' });
            out.push(...innerTypeTokens);
            out.push({ kind: 'punct', text: ')' });
            if (nl) out.push({ kind: 'ws', text: nl });
            const closeParen = findMatchingDelim(tokens, afterGt, '(', ')');
            if (closeParen !== -1) {
              const exprTokens = resolveTemplatesInTokens(
                tokens.slice(afterGt, closeParen + 1),
                specs,
              );
              out.push(...exprTokens);
              out.push({ kind: 'punct', text: ')' });
              i = closeParen + 1;
              continue;
            }
          }
        }
      }
    }

    // Map `numeric_limits<T>::max()` / `::min()`
    if (t.kind === 'ident' && t.text === 'numeric_limits') {
      const ltIdx = nextCodeIdx(tokens, i + 1);
      if (ltIdx < tokens.length && tokens[ltIdx].text === '<') {
        const match = findMatchingAngleBracket(tokens, ltIdx);
        if (match && !match.splitTrailingGt) {
          const scopeIdx = nextCodeIdx(tokens, match.endIdx + 1);
          const fnIdx = nextCodeIdx(tokens, scopeIdx + 1);
          const openP = nextCodeIdx(tokens, fnIdx + 1);
          const closeP = openP < tokens.length && tokens[openP].text === '('
            ? nextCodeIdx(tokens, openP + 1)
            : -1;
          if (
            tokens[scopeIdx]?.text === '::' &&
            (tokens[fnIdx]?.text === 'max' || tokens[fnIdx]?.text === 'min') &&
            closeP !== -1 &&
            tokens[closeP]?.text === ')'
          ) {
            const innerText = tokens
              .slice(ltIdx + 1, match.endIdx)
              .map((x) => x.text)
              .join(' ')
              .replace(/\s+/g, ' ')
              .trim();
            const isLL = innerText.includes('long long');
            const isUnsigned = innerText.includes('unsigned');
            const isMax = tokens[fnIdx].text === 'max';
            const macroName = isLL
              ? isUnsigned
                ? isMax
                  ? 'ULLONG_MAX'
                  : '0'
                : isMax
                  ? 'LLONG_MAX'
                  : 'LLONG_MIN'
              : isUnsigned
                ? isMax
                  ? 'UINT_MAX'
                  : '0'
                : isMax
                  ? 'INT_MAX'
                  : 'INT_MIN';
            const nl = preserveNewlines(tokens, i, closeP);
            out.push({ kind: macroName === '0' ? 'num' : 'ident', text: macroName });
            if (nl) out.push({ kind: 'ws', text: nl });
            i = closeP + 1;
            continue;
          }
        }
      }
    }

    // Map `greater<T>()` / `less<T>()` -> `__cf_greater()` / `__cf_less()`
    if (t.kind === 'ident' && CPP_TEMPLATE_COMPARATORS.has(t.text)) {
      const ltIdx = nextCodeIdx(tokens, i + 1);
      if (ltIdx < tokens.length && tokens[ltIdx].text === '<') {
        const match = findMatchingAngleBracket(tokens, ltIdx);
        if (match) {
          const nl = preserveNewlines(tokens, i, match.splitTrailingGt ? match.endIdx - 1 : match.endIdx);
          out.push({ kind: 'ident', text: `__cf_${t.text}` });
          if (nl) out.push({ kind: 'ws', text: nl });
          if (match.splitTrailingGt) {
            tokens[match.endIdx] = { kind: 'op', text: '>' };
            i = match.endIdx;
          } else {
            i = match.endIdx + 1;
          }
          continue;
        }
      }
    }

    // Map `min<T>(...)` / `max<T>(...)` / `swap<T>(...)` -> `min(...)`
    if (t.kind === 'ident' && CPP_TEMPLATE_CALLS.has(t.text)) {
      const ltIdx = nextCodeIdx(tokens, i + 1);
      if (ltIdx < tokens.length && tokens[ltIdx].text === '<') {
        const match = findMatchingAngleBracket(tokens, ltIdx);
        if (match && !match.splitTrailingGt) {
          const afterGt = nextCodeIdx(tokens, match.endIdx + 1);
          if (afterGt < tokens.length && tokens[afterGt].text === '(') {
            const nl = preserveNewlines(tokens, i, match.endIdx);
            out.push({ kind: 'ident', text: t.text });
            if (nl) out.push({ kind: 'ws', text: nl });
            i = match.endIdx + 1;
            continue;
          }
        }
      }
    }

    // Map template containers `set<char>`, `vector<vector<int>>`, `map<char, int>`, etc.
    if (t.kind === 'ident' && CPP_TEMPLATE_CONTAINERS.has(t.text)) {
      const prev = prevCodeIdx(tokens, i - 1);
      const prevTok = prev >= 0 ? tokens[prev] : undefined;
      if (!prevTok || (prevTok.text !== '.' && prevTok.text !== '->')) {
        const ltIdx = nextCodeIdx(tokens, i + 1);
        if (ltIdx < tokens.length && tokens[ltIdx].text === '<') {
          const match = findMatchingAngleBracket(tokens, ltIdx);
          if (match) {
            const innerSlice = tokens.slice(ltIdx + 1, match.endIdx);
            if (match.innerClosedByDoubleGt) {
              innerSlice.push({ kind: 'op', text: '>' });
            }
            const rawArgs = splitTopLevelCommas(innerSlice);
            const resolvedArgs = rawArgs.map((argTokens) =>
              canonicalPrimitiveFromTokens(argTokens, specs),
            );
            const registered = registerContainerSpec(t.text, resolvedArgs, specs);
            const nl = preserveNewlines(
              tokens,
              i,
              match.splitTrailingGt ? match.endIdx - 1 : match.endIdx,
            );
            out.push({ kind: 'ident', text: registered.canonical });
            if (nl) {
              out.push({ kind: 'ws', text: nl });
            } else if (!match.splitTrailingGt) {
              const after = tokens[match.endIdx + 1];
              if (after && (after.kind === 'ident' || after.kind === 'num')) {
                out.push({ kind: 'ws', text: ' ' });
              }
            }
            if (match.splitTrailingGt) {
              tokens[match.endIdx] = { kind: 'op', text: '>' };
              i = match.endIdx;
            } else {
              i = match.endIdx + 1;
            }
            continue;
          }
        }
      }
    }

    out.push(t);
    i++;
  }

  return out;
}

function isLikelyFunctionParamList(innerTokens: Token[]): boolean {
  const firstIdx = nextCodeIdx(innerTokens, 0);
  if (firstIdx >= innerTokens.length) return false;
  const first = innerTokens[firstIdx];
  if (first.kind !== 'ident') return false;
  if (!CPP_TYPE_KEYWORDS.has(first.text) && !first.text.startsWith('__cf_')) {
    return false;
  }
  const secondIdx = nextCodeIdx(innerTokens, firstIdx + 1);
  if (secondIdx >= innerTokens.length) return false;
  const second = innerTokens[secondIdx];
  return (
    second.kind === 'ident' ||
    second.text === '*' ||
    second.text === '&' ||
    second.text === ',' ||
    second.text === ')'
  );
}

function normalizeScopeAndAliases(tokens: Token[]): Token[] {
  const out: Token[] = [];
  let braceDepth = 0;
  let i = 0;

  while (i < tokens.length) {
    const t = tokens[i];

    if (t.kind === 'punct') {
      if (t.text === '{') braceDepth++;
      else if (t.text === '}') braceDepth = Math.max(0, braceDepth - 1);
    }

    // `std :: X` -> `X`
    if (t.kind === 'ident' && t.text === 'std') {
      const scopeIdx = nextCodeIdx(tokens, i + 1);
      if (scopeIdx < tokens.length && tokens[scopeIdx].text === '::') {
        const nl = preserveNewlines(tokens, i, scopeIdx);
        if (nl) out.push({ kind: 'ws', text: nl });
        i = scopeIdx + 1;
        continue;
      }
    }

    // `ios::sync_with_stdio(...)` / `ios_base::sync_with_stdio(...)`
    if (t.kind === 'ident' && (t.text === 'ios' || t.text === 'ios_base')) {
      const scopeIdx = nextCodeIdx(tokens, i + 1);
      const fnIdx = nextCodeIdx(tokens, scopeIdx + 1);
      const openP = nextCodeIdx(tokens, fnIdx + 1);
      if (
        tokens[scopeIdx]?.text === '::' &&
        tokens[fnIdx]?.text === 'sync_with_stdio' &&
        tokens[openP]?.text === '('
      ) {
        const closeP = findMatchingDelim(tokens, openP, '(', ')');
        if (closeP !== -1) {
          const nl = preserveNewlines(tokens, i, closeP);
          out.push({ kind: 'num', text: '0' });
          if (nl) out.push({ kind: 'ws', text: nl });
          i = closeP + 1;
          continue;
        }
      }
    }

    // `cin.tie(...)` / `cout.tie(...)`
    if (t.kind === 'ident' && (t.text === 'cin' || t.text === 'cout')) {
      const dotIdx = nextCodeIdx(tokens, i + 1);
      const fnIdx = nextCodeIdx(tokens, dotIdx + 1);
      const openP = nextCodeIdx(tokens, fnIdx + 1);
      if (
        tokens[dotIdx]?.text === '.' &&
        tokens[fnIdx]?.text === 'tie' &&
        tokens[openP]?.text === '('
      ) {
        const closeP = findMatchingDelim(tokens, openP, '(', ')');
        if (closeP !== -1) {
          const nl = preserveNewlines(tokens, i, closeP);
          out.push({ kind: 'num', text: '0' });
          if (nl) out.push({ kind: 'ws', text: nl });
          i = closeP + 1;
          continue;
        }
      }
    }

    // `string::npos` -> `(-1)`
    if (t.kind === 'ident' && t.text === 'string') {
      const scopeIdx = nextCodeIdx(tokens, i + 1);
      const nposIdx = nextCodeIdx(tokens, scopeIdx + 1);
      if (tokens[scopeIdx]?.text === '::' && tokens[nposIdx]?.text === 'npos') {
        const nl = preserveNewlines(tokens, i, nposIdx);
        out.push({ kind: 'punct', text: '(' });
        out.push({ kind: 'op', text: '-' });
        out.push({ kind: 'num', text: '1' });
        out.push({ kind: 'punct', text: ')' });
        if (nl) out.push({ kind: 'ws', text: nl });
        i = nposIdx + 1;
        continue;
      }
    }

    // `using namespace ...;` inside block scope (braceDepth > 0) -> strip safely
    if (braceDepth > 0 && t.kind === 'ident' && t.text === 'using') {
      let j = i + 1;
      while (j < tokens.length && tokens[j].text !== ';' && tokens[j].text !== '}') j++;
      if (j < tokens.length && tokens[j].text === ';') {
        const nl = preserveNewlines(tokens, i, j);
        if (nl) out.push({ kind: 'ws', text: nl });
        i = j + 1;
        continue;
      }
    }

    // `nullptr` -> `NULL`
    if (t.kind === 'ident' && t.text === 'nullptr') {
      out.push({ kind: 'ident', text: 'NULL' });
      i++;
      continue;
    }

    // `size_t` / fixed-width C++ integers / `long double` / `constexpr`
    if (t.kind === 'ident') {
      const pushWords = (...words: string[]) => {
        words.forEach((w, idx) => {
          if (idx > 0) out.push({ kind: 'ws', text: ' ' });
          out.push({ kind: 'ident', text: w });
        });
      };
      if (t.text === 'size_t' || t.text === 'uintptr_t') {
        pushWords('unsigned', 'long');
        i++;
        continue;
      }
      if (t.text === 'int64_t') {
        pushWords('long', 'long');
        i++;
        continue;
      }
      if (t.text === 'uint64_t') {
        pushWords('unsigned', 'long', 'long');
        i++;
        continue;
      }
      if (t.text === 'int32_t') {
        pushWords('int');
        i++;
        continue;
      }
      if (t.text === 'uint32_t') {
        pushWords('unsigned', 'int');
        i++;
        continue;
      }
      if (t.text === 'int16_t') {
        pushWords('short');
        i++;
        continue;
      }
      if (t.text === 'uint16_t') {
        pushWords('unsigned', 'short');
        i++;
        continue;
      }
      if (t.text === 'int8_t') {
        pushWords('signed', 'char');
        i++;
        continue;
      }
      if (t.text === 'uint8_t') {
        pushWords('unsigned', 'char');
        i++;
        continue;
      }
      if (t.text === 'ssize_t' || t.text === 'ptrdiff_t' || t.text === 'intptr_t') {
        pushWords('long');
        i++;
        continue;
      }
      if (t.text === 'constexpr') {
        pushWords('const');
        i++;
        continue;
      }
      if (t.text === 'long') {
        const nextIdx = nextCodeIdx(tokens, i + 1);
        if (nextIdx < tokens.length && tokens[nextIdx].text === 'double') {
          const nl = preserveNewlines(tokens, i, nextIdx);
          pushWords('double');
          if (nl) out.push({ kind: 'ws', text: nl });
          i = nextIdx + 1;
          continue;
        }
      }
    }

    out.push(t);
    i++;
  }

  return out;
}

function normalizeCompetitiveShortAliases(tokens: Token[]): Token[] {
  const out: Token[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.kind === 'ident' && (t.text === 'll' || t.text === 'ull')) {
      const prev = prevCodeIdx(tokens, i - 1);
      const next = nextCodeIdx(tokens, i + 1);
      const prevTxt = prev >= 0 ? tokens[prev].text : '';
      const nextTok = tokens[next];
      if (
        prevTxt !== '.' &&
        prevTxt !== '->' &&
        nextTok &&
        (nextTok.kind === 'ident' || nextTok.text === '(' || nextTok.text === '*' || nextTok.text === '&')
      ) {
        if (t.text === 'ull') {
          out.push({ kind: 'ident', text: 'unsigned' });
          out.push({ kind: 'ws', text: ' ' });
        }
        out.push({ kind: 'ident', text: 'long' });
        out.push({ kind: 'ws', text: ' ' });
        out.push({ kind: 'ident', text: 'long' });
        continue;
      }
    }
    out.push(t);
  }
  return out;
}

function stripCppReferences(tokens: Token[]): Token[] {
  // Collect token indices inside range-based `for (... : ...)` headers so `normalizeRangeBasedFor` can see `&`
  const rangeForRefIndices = new Set<number>();
  for (let k = 0; k < tokens.length; k++) {
    if (tokens[k].kind === 'ident' && tokens[k].text === 'for') {
      const openP = nextCodeIdx(tokens, k + 1);
      if (openP < tokens.length && tokens[openP].text === '(') {
        const closeP = findMatchingDelim(tokens, openP, '(', ')');
        if (closeP !== -1) {
          let pD = 0;
          let bD = 0;
          let semis = 0;
          let colons = 0;
          for (let j = openP + 1; j < closeP; j++) {
            const jt = tokens[j];
            if (jt.text === '(') pD++;
            else if (jt.text === ')') pD = Math.max(0, pD - 1);
            else if (jt.text === '[') bD++;
            else if (jt.text === ']') bD = Math.max(0, bD - 1);
            else if (pD === 0 && bD === 0) {
              if (jt.text === ';') semis++;
              else if (jt.text === ':') colons++;
            }
          }
          if (semis === 0 && colons === 1) {
            for (let j = openP + 1; j < closeP; j++) {
              if (tokens[j].text === '&') rangeForRefIndices.add(j);
            }
          }
        }
      }
    }
  }

  const out: Token[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.kind === 'op' && t.text === '&' && !rangeForRefIndices.has(i)) {
      const prev = prevCodeIdx(tokens, i - 1);
      const next = nextCodeIdx(tokens, i + 1);
      const prevTok = prev >= 0 ? tokens[prev] : undefined;
      const nextTok = next < tokens.length ? tokens[next] : undefined;
      const prevIsType =
        prevTok &&
        ((prevTok.kind === 'ident' &&
          (CPP_TYPE_KEYWORDS.has(prevTok.text) || prevTok.text.startsWith('__cf_'))) ||
          prevTok.text === '*');
      const nextIsVar =
        nextTok &&
        nextTok.kind === 'ident' &&
        !CPP_TYPE_KEYWORDS.has(nextTok.text);

      // Inside declarations or function parameters, e.g. `vector<int>& v` or `int &a`
      if (prevIsType && nextIsVar) {
        // Check token BEFORE prevTok to ensure it's not an expression like `x & y` where `x` happened to be a struct
        const beforePrev = prev > 0 ? prevCodeIdx(tokens, prev - 1) : -1;
        const bpTok = beforePrev >= 0 ? tokens[beforePrev] : undefined;
        const atDeclBoundary =
          !bpTok ||
          bpTok.text === '(' ||
          bpTok.text === ',' ||
          bpTok.text === ';' ||
          bpTok.text === '{' ||
          bpTok.text === '}' ||
          bpTok.text === ':' ||
          bpTok.text === 'const' ||
          bpTok.text === 'unsigned' ||
          bpTok.text === 'signed' ||
          bpTok.text === 'long' ||
          bpTok.text === 'short' ||
          bpTok.text === 'struct';
        if (atDeclBoundary) {
          out.push({ kind: 'ws', text: ' ' });
          continue;
        }
      }
    }
    out.push(t);
  }
  return out;
}

function normalizeIteratorTypes(tokens: Token[], specs: Map<string, StlTypeSpec>): Token[] {
  const iterMemberNames = new Set([
    'iterator',
    'const_iterator',
    'reverse_iterator',
    'const_reverse_iterator',
  ]);
  const out: Token[] = [];
  let i = 0;
  while (i < tokens.length) {
    const t = tokens[i];
    if (t.kind === 'ident' && (t.text.startsWith('__cf_') || specs.has(t.text))) {
      const scopeIdx = nextCodeIdx(tokens, i + 1);
      const memberIdx = nextCodeIdx(tokens, scopeIdx + 1);
      if (
        tokens[scopeIdx]?.text === '::' &&
        memberIdx < tokens.length &&
        tokens[memberIdx].kind === 'ident' &&
        iterMemberNames.has(tokens[memberIdx].text)
      ) {
        ensureBuiltinSpec(specs, '__cf_iter', {
          canonicalName: '__cf_iter',
          displayName: 'iterator',
          kind: 'auto',
        });
        const nl = preserveNewlines(tokens, i, memberIdx);
        out.push({ kind: 'ident', text: '__cf_iter' });
        if (nl) out.push({ kind: 'ws', text: nl });
        i = memberIdx + 1;
        continue;
      }
    }
    out.push(t);
    i++;
  }
  return out;
}

function extractTrailingPostfix(out: Token[]): Token[] | null {
  let end = out.length - 1;
  while (end >= 0 && isTrivia(out[end])) end--;
  if (end < 0) return null;

  let cur = end;
  while (cur >= 0) {
    const t = out[cur];
    if (isTrivia(t)) {
      cur--;
      continue;
    }
    if (t.kind === 'punct' && (t.text === ')' || t.text === ']')) {
      const closeCh = t.text;
      const openCh = closeCh === ')' ? '(' : '[';
      let depth = 1;
      let k = cur - 1;
      while (k >= 0 && depth > 0) {
        if (out[k].text === closeCh) depth++;
        else if (out[k].text === openCh) depth--;
        k--;
      }
      if (depth !== 0) return null;
      const openIdx = k + 1;
      const prev = prevCodeIdx(out, openIdx - 1);
      const prevTok = prev >= 0 ? out[prev] : undefined;
      if (prevTok && (prevTok.kind === 'ident' || prevTok.text === ')' || prevTok.text === ']')) {
        cur = prev;
        continue;
      }
      const slice = out.slice(openIdx);
      out.length = openIdx;
      return slice;
    }
    if (t.kind === 'ident') {
      const prev = prevCodeIdx(out, cur - 1);
      const prevTok = prev >= 0 ? out[prev] : undefined;
      if (prevTok && prevTok.text === '.') {
        cur = prev - 1;
        continue;
      }
      const slice = out.slice(cur);
      out.length = cur;
      return slice;
    }
    return null;
  }
  return null;
}

function normalizeMemberArrows(tokens: Token[]): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < tokens.length) {
    const t = tokens[i];
    if (t.kind === 'op' && t.text === '->') {
      const nextIdx = nextCodeIdx(tokens, i + 1);
      if (nextIdx < tokens.length && tokens[nextIdx].kind === 'ident') {
        const lhs = extractTrailingPostfix(out);
        if (lhs) {
          const nl = preserveNewlines(tokens, i, i);
          out.push({ kind: 'punct', text: '(' });
          out.push({ kind: 'op', text: '*' });
          out.push(...lhs);
          out.push({ kind: 'punct', text: ')' });
          out.push({ kind: 'punct', text: '.' });
          if (nl) out.push({ kind: 'ws', text: nl });
          i++;
          continue;
        }
      }
    }
    out.push(t);
    i++;
  }
  return out;
}

function normalizeFunctionalCasts(tokens: Token[]): Token[] {
  const castable = new Set(['int', 'double', 'float', 'char', 'bool', 'long']);
  const out: Token[] = [];
  let i = 0;

  while (i < tokens.length) {
    const t = tokens[i];
    if (t.kind === 'ident' && castable.has(t.text)) {
      const openP = nextCodeIdx(tokens, i + 1);
      if (openP < tokens.length && tokens[openP].text === '(') {
        const prev = prevCodeIdx(tokens, i - 1);
        const prevTxt = prev >= 0 ? tokens[prev].text : '';
        // Skip function pointer declarations `int (*fp)`
        const firstInner = nextCodeIdx(tokens, openP + 1);
        if (
          prevTxt !== '.' &&
          prevTxt !== '->' &&
          tokens[firstInner]?.text !== '*' &&
          tokens[firstInner]?.text !== ')'
        ) {
          const closeP = findMatchingDelim(tokens, openP, '(', ')');
          if (closeP !== -1) {
            const afterClose = nextCodeIdx(tokens, closeP + 1);
            const afterTxt = afterClose < tokens.length ? tokens[afterClose].text : '';
            if (afterTxt !== '{') {
              const nl = preserveNewlines(tokens, i, openP - 1);
              out.push({ kind: 'punct', text: '(' });
              out.push({ kind: 'punct', text: '(' });
              out.push({ kind: 'ident', text: t.text });
              out.push({ kind: 'punct', text: ')' });
              if (nl) out.push({ kind: 'ws', text: nl });
              const inner = normalizeFunctionalCasts(tokens.slice(openP, closeP + 1));
              out.push(...inner);
              out.push({ kind: 'punct', text: ')' });
              i = closeP + 1;
              continue;
            }
          }
        }
      }
    }
    out.push(t);
    i++;
  }
  return out;
}

function normalizeStlConstructors(
  tokens: Token[],
  specs: Map<string, StlTypeSpec>,
): Token[] {
  const out: Token[] = [];
  let i = 0;

  while (i < tokens.length) {
    const t = tokens[i];
    const isStlType =
      t.kind === 'ident' &&
      specs.has(t.text) &&
      t.text !== '__cf_auto' &&
      t.text !== '__cf_ref';

    if (isStlType) {
      const nextIdx = nextCodeIdx(tokens, i + 1);
      const nextTok = nextIdx < tokens.length ? tokens[nextIdx] : undefined;

      // Case 1: Temporary constructor `Type(args)` or `Type{args}`
      if (nextTok && (nextTok.text === '(' || nextTok.text === '{')) {
        const openCh = nextTok.text;
        const closeCh = openCh === '(' ? ')' : '}';
        const closeIdx = findMatchingDelim(tokens, nextIdx, openCh, closeCh);
        if (closeIdx !== -1) {
          const inner = normalizeStlConstructors(tokens.slice(nextIdx + 1, closeIdx), specs);
          const fnName =
            openCh === '{' ? `__cf_make_list__${t.text}` : `__cf_make__${t.text}`;
          const nl = preserveNewlines(tokens, i, nextIdx);
          out.push({ kind: 'ident', text: fnName });
          out.push({ kind: 'punct', text: '(' });
          if (nl) out.push({ kind: 'ws', text: nl });
          out.push(...inner);
          out.push({ kind: 'punct', text: ')' });
          i = closeIdx + 1;
          continue;
        }
      }

      // Case 2: Variable declaration `Type varName(args)` / `Type varName{args}` / `Type varName = {args}`
      if (nextTok && nextTok.kind === 'ident') {
        const varIdx = nextIdx;
        const afterVarIdx = nextCodeIdx(tokens, varIdx + 1);
        const afterVar = afterVarIdx < tokens.length ? tokens[afterVarIdx] : undefined;

        // Function definition check: `Type fn(...) {`
        if (afterVar && afterVar.text === '(') {
          const closeP = findMatchingDelim(tokens, afterVarIdx, '(', ')');
          if (closeP !== -1) {
            const afterPIdx = nextCodeIdx(tokens, closeP + 1);
            const afterP = afterPIdx < tokens.length ? tokens[afterPIdx] : undefined;
            const inner = tokens.slice(afterVarIdx + 1, closeP);
            const isEmptyProto =
              nextCodeIdx(inner, 0) >= inner.length && afterP?.text === ';';
            if (
              afterP?.text === '{' ||
              afterP?.text === 'const' ||
              isEmptyProto ||
              isLikelyFunctionParamList(inner)
            ) {
              out.push(t);
              i++;
              continue;
            }
          }
        }

        // Rewrite declarators up to `;` (only if statement is a variable declaration)
        if (
          afterVar &&
          (afterVar.text === '(' ||
            afterVar.text === '{' ||
            afterVar.text === '=' ||
            afterVar.text === ',')
        ) {
          out.push(t);
          let cur = i + 1;
          while (cur < tokens.length) {
            const ct = tokens[cur];
            if (isTrivia(ct)) {
              out.push(ct);
              cur++;
              continue;
            }
            if (ct.text === ';' || ct.text === ':' || ct.text === ')') {
              break;
            }
            if (ct.kind === 'ident') {
              out.push(ct);
              const n1 = nextCodeIdx(tokens, cur + 1);
              const nt1 = tokens[n1];
              if (nt1 && (nt1.text === '(' || nt1.text === '{')) {
                const openCh = nt1.text;
                const closeCh = openCh === '(' ? ')' : '}';
                const cIdx = findMatchingDelim(tokens, n1, openCh, closeCh);
                if (cIdx !== -1) {
                  const inner = normalizeStlConstructors(tokens.slice(n1 + 1, cIdx), specs);
                  const nonEmpty = nextCodeIdx(inner, 0) < inner.length;
                  const fnName =
                    openCh === '{' ? `__cf_make_list__${t.text}` : `__cf_make__${t.text}`;
                  const nl = preserveNewlines(tokens, cur + 1, n1);
                  if (openCh === '{' && !nonEmpty) {
                    if (nl) out.push({ kind: 'ws', text: nl });
                    out.push(...inner);
                  } else {
                    out.push({ kind: 'ws', text: ' ' });
                    out.push({ kind: 'op', text: '=' });
                    out.push({ kind: 'ws', text: ' ' });
                    out.push({ kind: 'ident', text: fnName });
                    out.push({ kind: 'punct', text: '(' });
                    if (nl) out.push({ kind: 'ws', text: nl });
                    out.push(...inner);
                    out.push({ kind: 'punct', text: ')' });
                  }
                  cur = cIdx + 1;
                  continue;
                }
              } else if (nt1 && nt1.text === '=') {
                const n2 = nextCodeIdx(tokens, n1 + 1);
                if (tokens[n2]?.text === '{') {
                  const cIdx = findMatchingDelim(tokens, n2, '{', '}');
                  if (cIdx !== -1) {
                    const inner = normalizeStlConstructors(tokens.slice(n2 + 1, cIdx), specs);
                    const nonEmpty = nextCodeIdx(inner, 0) < inner.length;
                    const nl = preserveNewlines(tokens, cur + 1, n2);
                    if (!nonEmpty) {
                      if (nl) out.push({ kind: 'ws', text: nl });
                      out.push(...inner);
                    } else {
                      out.push({ kind: 'ws', text: ' ' });
                      out.push({ kind: 'op', text: '=' });
                      out.push({ kind: 'ws', text: ' ' });
                      out.push({ kind: 'ident', text: `__cf_make_list__${t.text}` });
                      out.push({ kind: 'punct', text: '(' });
                      if (nl) out.push({ kind: 'ws', text: nl });
                      out.push(...inner);
                      out.push({ kind: 'punct', text: ')' });
                    }
                    cur = cIdx + 1;
                    continue;
                  }
                } else {
                  // Copy `= rhs` up to top-level `,`, `;`, `:`, or `)` without misparsing calls like `greet(...)` as declarators
                  let pDepth = 0;
                  let bDepth = 0;
                  let brDepth = 0;
                  let rhsEnd = n1 + 1;
                  while (rhsEnd < tokens.length) {
                    const rtTok = tokens[rhsEnd];
                    if (rtTok.text === '(') pDepth++;
                    else if (rtTok.text === ')') {
                      if (pDepth === 0) break;
                      pDepth--;
                    } else if (rtTok.text === '[') bDepth++;
                    else if (rtTok.text === ']') bDepth = Math.max(0, bDepth - 1);
                    else if (rtTok.text === '{') brDepth++;
                    else if (rtTok.text === '}') brDepth = Math.max(0, brDepth - 1);
                    else if (
                      pDepth === 0 &&
                      bDepth === 0 &&
                      brDepth === 0 &&
                      (rtTok.text === ',' || rtTok.text === ';' || rtTok.text === ':')
                    ) {
                      break;
                    }
                    rhsEnd++;
                  }
                  out.push(...tokens.slice(cur + 1, n1 + 1));
                  out.push(...normalizeStlConstructors(tokens.slice(n1 + 1, rhsEnd), specs));
                  cur = rhsEnd;
                  continue;
                }
              }
              cur++;
              continue;
            }
            if (ct.text === '(') {
              const cIdx = findMatchingDelim(tokens, cur, '(', ')');
              if (cIdx !== -1) {
                out.push(...normalizeStlConstructors(tokens.slice(cur, cIdx + 1), specs));
                cur = cIdx + 1;
                continue;
              }
            }
            out.push(ct);
            cur++;
          }
          i = cur;
          continue;
        }
      }
    }

    out.push(t);
    i++;
  }

  return out;
}

function findSingleStatementEnd(tokens: Token[], startIdx: number): number {
  let i = nextCodeIdx(tokens, startIdx);
  if (i >= tokens.length) return tokens.length - 1;
  if (tokens[i].text === '{') {
    const close = findMatchingDelim(tokens, i, '{', '}');
    return close === -1 ? tokens.length - 1 : close;
  }
  let parenDepth = 0;
  let bracketDepth = 0;
  while (i < tokens.length) {
    const t = tokens[i];
    if (t.kind === 'punct') {
      if (t.text === '(') parenDepth++;
      else if (t.text === ')') parenDepth = Math.max(0, parenDepth - 1);
      else if (t.text === '[') bracketDepth++;
      else if (t.text === ']') bracketDepth = Math.max(0, bracketDepth - 1);
      else if (t.text === '{' && parenDepth === 0 && bracketDepth === 0) {
        const close = findMatchingDelim(tokens, i, '{', '}');
        if (close === -1) return tokens.length - 1;
        return close;
      } else if (t.text === ';' && parenDepth === 0 && bracketDepth === 0) {
        return i;
      }
    }
    i++;
  }
  return tokens.length - 1;
}

function normalizeRangeBasedFor(tokens: Token[], counter = { n: 0 }): Token[] {
  const out: Token[] = [];
  let i = 0;

  while (i < tokens.length) {
    const t = tokens[i];
    if (t.kind === 'ident' && t.text === 'for') {
      const openP = nextCodeIdx(tokens, i + 1);
      if (openP < tokens.length && tokens[openP].text === '(') {
        const closeP = findMatchingDelim(tokens, openP, '(', ')');
        if (closeP !== -1) {
          // Check top-level `;` vs `:` inside `(...)`
          let pDepth = 0;
          let bDepth = 0;
          let semis = 0;
          let colonIdx = -1;
          let colonCount = 0;
          for (let k = openP + 1; k < closeP; k++) {
            const kt = tokens[k];
            if (kt.text === '(') pDepth++;
            else if (kt.text === ')') pDepth = Math.max(0, pDepth - 1);
            else if (kt.text === '[') bDepth++;
            else if (kt.text === ']') bDepth = Math.max(0, bDepth - 1);
            else if (pDepth === 0 && bDepth === 0) {
              if (kt.text === ';') semis++;
              else if (kt.text === ':') {
                colonCount++;
                colonIdx = k;
              }
            }
          }

          if (semis === 0 && colonCount === 1 && colonIdx !== -1) {
            const id = counter.n++;
            const rangeVar = `__cf_r${id}`;
            const idxVar = `__cf_i${id}`;
            const rawSlice = tokens.slice(openP + 1, colonIdx);
            const hasConst = rawSlice.some((dt) => dt.kind === 'ident' && dt.text === 'const');
            const hasRef = rawSlice.some(
              (dt) =>
                (dt.kind === 'op' && dt.text === '&') ||
                (dt.kind === 'ident' && dt.text === '__cf_ref'),
            );
            const rawDeclNonRef = rawSlice.filter((dt) => {
              if (dt.kind === 'ident' && dt.text === 'const') return false;
              if (dt.kind === 'op' && dt.text === '&') return false;
              return true;
            });
            const varIdentTok = [...rawDeclNonRef].reverse().find((dt) => dt.kind === 'ident');
            const rawDecl: Token[] =
              hasRef && !hasConst && varIdentTok
                ? [{ kind: 'ident', text: '__cf_ref' }, { kind: 'ws', text: ' ' }, varIdentTok]
                : rawDeclNonRef;
            const exprTokens = tokens.slice(colonIdx + 1, closeP);
            const bodyStart = nextCodeIdx(tokens, closeP + 1);
            const nlHeader = preserveNewlines(tokens, i, closeP);

            if (bodyStart < tokens.length && tokens[bodyStart].text === '{') {
              const bodyEnd = findMatchingDelim(tokens, bodyStart, '{', '}');
              if (bodyEnd !== -1) {
                const nlBeforeBrace = preserveNewlines(tokens, closeP + 1, bodyStart);
                const innerBody = normalizeRangeBasedFor(
                  tokens.slice(bodyStart + 1, bodyEnd),
                  counter,
                );
                out.push({ kind: 'punct', text: '{' });
                out.push({ kind: 'ws', text: ' ' });
                out.push({ kind: 'ident', text: hasRef && !hasConst ? '__cf_ref' : '__cf_auto' });
                out.push({ kind: 'ws', text: ' ' });
                out.push({ kind: 'ident', text: rangeVar });
                out.push({ kind: 'op', text: '=' });
                out.push({ kind: 'punct', text: '(' });
                out.push(...exprTokens);
                out.push({ kind: 'punct', text: ')' });
                out.push({ kind: 'punct', text: ';' });
                out.push({ kind: 'ws', text: ' ' });
                out.push({ kind: 'ident', text: 'for' });
                out.push({ kind: 'punct', text: '(' });
                out.push({ kind: 'ident', text: 'int' });
                out.push({ kind: 'ws', text: ' ' });
                out.push({ kind: 'ident', text: idxVar });
                out.push({ kind: 'op', text: '=' });
                out.push({ kind: 'num', text: '0' });
                out.push({ kind: 'punct', text: ';' });
                out.push({ kind: 'ident', text: idxVar });
                out.push({ kind: 'op', text: '<' });
                out.push({ kind: 'ident', text: '__cf_len' });
                out.push({ kind: 'punct', text: '(' });
                out.push({ kind: 'ident', text: rangeVar });
                out.push({ kind: 'punct', text: ')' });
                out.push({ kind: 'punct', text: ';' });
                out.push({ kind: 'ident', text: idxVar });
                out.push({ kind: 'op', text: '++' });
                out.push({ kind: 'punct', text: ')' });
                out.push({ kind: 'punct', text: '{' });
                out.push({ kind: 'ws', text: nlHeader + nlBeforeBrace + ' ' });
                out.push(...rawDecl);
                out.push({ kind: 'ws', text: ' ' });
                out.push({ kind: 'op', text: '=' });
                out.push({ kind: 'ws', text: ' ' });
                out.push({ kind: 'ident', text: '__cf_at' });
                out.push({ kind: 'punct', text: '(' });
                out.push({ kind: 'ident', text: rangeVar });
                out.push({ kind: 'punct', text: ',' });
                out.push({ kind: 'ident', text: idxVar });
                out.push({ kind: 'punct', text: ')' });
                out.push({ kind: 'punct', text: ';' });
                out.push(...innerBody);
                out.push({ kind: 'punct', text: '}' });
                out.push({ kind: 'ws', text: ' ' });
                out.push({ kind: 'punct', text: '}' });
                i = bodyEnd + 1;
                continue;
              }
            } else {
              const stmtEnd = findSingleStatementEnd(tokens, bodyStart);
              const nlBetween = preserveNewlines(tokens, closeP + 1, bodyStart - 1);
              const innerBody = normalizeRangeBasedFor(
                tokens.slice(bodyStart, stmtEnd + 1),
                counter,
              );
              out.push({ kind: 'punct', text: '{' });
              out.push({ kind: 'ws', text: ' ' });
              out.push({ kind: 'ident', text: hasRef && !hasConst ? '__cf_ref' : '__cf_auto' });
              out.push({ kind: 'ws', text: ' ' });
              out.push({ kind: 'ident', text: rangeVar });
              out.push({ kind: 'op', text: '=' });
              out.push({ kind: 'punct', text: '(' });
              out.push(...exprTokens);
              out.push({ kind: 'punct', text: ')' });
              out.push({ kind: 'punct', text: ';' });
              out.push({ kind: 'ws', text: ' ' });
              out.push({ kind: 'ident', text: 'for' });
              out.push({ kind: 'punct', text: '(' });
              out.push({ kind: 'ident', text: 'int' });
              out.push({ kind: 'ws', text: ' ' });
              out.push({ kind: 'ident', text: idxVar });
              out.push({ kind: 'op', text: '=' });
              out.push({ kind: 'num', text: '0' });
              out.push({ kind: 'punct', text: ';' });
              out.push({ kind: 'ident', text: idxVar });
              out.push({ kind: 'op', text: '<' });
              out.push({ kind: 'ident', text: '__cf_len' });
              out.push({ kind: 'punct', text: '(' });
              out.push({ kind: 'ident', text: rangeVar });
              out.push({ kind: 'punct', text: ')' });
              out.push({ kind: 'punct', text: ';' });
              out.push({ kind: 'ident', text: idxVar });
              out.push({ kind: 'op', text: '++' });
              out.push({ kind: 'punct', text: ')' });
              out.push({ kind: 'punct', text: '{' });
              out.push({ kind: 'ws', text: nlHeader + nlBetween + ' ' });
              out.push(...rawDecl);
              out.push({ kind: 'ws', text: ' ' });
              out.push({ kind: 'op', text: '=' });
              out.push({ kind: 'ws', text: ' ' });
              out.push({ kind: 'ident', text: '__cf_at' });
              out.push({ kind: 'punct', text: '(' });
              out.push({ kind: 'ident', text: rangeVar });
              out.push({ kind: 'punct', text: ',' });
              out.push({ kind: 'ident', text: idxVar });
              out.push({ kind: 'punct', text: ')' });
              out.push({ kind: 'punct', text: ';' });
              out.push(...innerBody);
              out.push({ kind: 'punct', text: '}' });
              out.push({ kind: 'ws', text: ' ' });
              out.push({ kind: 'punct', text: '}' });
              i = stmtEnd + 1;
              continue;
            }
          }
        }
      }
    }

    out.push(t);
    i++;
  }

  return out;
}

export function preprocessCppWithStl(code: string): PreprocessedCppResult {
  const specs = new Map<string, StlTypeSpec>();
  // Keep `(void)` parameter normalization and scanf width cleanup compatible with existing C/C++
  const base = code
    .replace(/(\b(?!sizeof\b)[A-Za-z_][A-Za-z0-9_]*\s*)\(\s*void\s*\)/g, '$1()')
    .replace(/(s?scanf\s*\(\s*")([^"]*)(")/g, (_m, prefix: string, fmt: string, suffix: string) => {
      return prefix + fmt.replace(/%\d+([diuoxXfFeEgGcsp])/g, '%$1') + suffix;
    });

  let tokens = tokenizeCpp(base);
  tokens = expandPreprocessorMacros(tokens);
  tokens = normalizeScopeAndAliases(tokens);
  tokens = expandEnums(tokens);
  tokens = expandTypeAliases(tokens);
  tokens = normalizeCompetitiveShortAliases(tokens);
  tokens = extractAndLowerUserStructs(
    tokens,
    specs,
    canonicalPrimitiveFromTokens,
    resolveTemplatesInTokens,
  );
  tokens = resolveTemplatesInTokens(tokens, specs);
  tokens = normalizeIteratorTypes(tokens, specs);
  tokens = normalizeLambdas(tokens);
  tokens = normalizePrimitiveReferences(tokens, specs);
  tokens = stripCppReferences(tokens);
  tokens = normalizeMemberArrows(tokens);
  tokens = normalizeNewDelete(tokens, specs);
  tokens = normalizeFunctionalCasts(tokens);
  tokens = normalizeStructuredBindings(tokens, specs);
  tokens = normalizeStlConstructors(tokens, specs);
  tokens = normalizeBraceCallArgs(tokens);
  tokens = normalizeMultiDimArrayInits(tokens);
  tokens = normalizeRangeBasedFor(tokens);
  tokens = normalizeLongLongLiterals(tokens);

  // Escape comma followed by whitespace inside string literals as `\x2c` so JSCPP's
  // built-in preprocessor doesn't split string literals at `,` and strip spaces (e.g. `printf("a, b")`).
  tokens = tokens.map((tok) => {
    if (tok.kind === 'str' && /,\s/.test(tok.text)) {
      return { ...tok, text: tok.text.replace(/,(\s)/g, '\\x2c$1') };
    }
    return tok;
  });

  if (tokens.some((t) => t.kind === 'ident' && t.text === '__cf_auto')) {
    ensureBuiltinSpec(specs, '__cf_auto', {
      canonicalName: '__cf_auto',
      displayName: 'auto',
      kind: 'auto',
    });
  }

  // C++ standard [basic.start.main]/5: falling off the end of `int main()` implicitly returns 0.
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.kind === 'ident' && t.text === 'main') {
      const prev = prevCodeIdx(tokens, i - 1);
      if (prev >= 0 && tokens[prev].kind === 'ident' && tokens[prev].text === 'int') {
        const openP = nextCodeIdx(tokens, i + 1);
        if (openP < tokens.length && tokens[openP].text === '(') {
          const closeP = findMatchingDelim(tokens, openP, '(', ')');
          if (closeP !== -1) {
            const openB = nextCodeIdx(tokens, closeP + 1);
            if (openB < tokens.length && tokens[openB].text === '{') {
              const closeB = findMatchingDelim(tokens, openB, '{', '}');
              if (closeB !== -1) {
                tokens.splice(closeB, 0, { kind: 'ws', text: ' ' }, { kind: 'ident', text: 'return' }, { kind: 'ws', text: ' ' }, { kind: 'num', text: '0' }, { kind: 'punct', text: ';' });
              }
              break;
            }
          }
        }
      }
    }
  }

  return {
    code: tokens.map((t) => t.text).join(''),
    specs,
  };
}

// ---------- JSCPP Runtime STL Implementation ----------

const STL_RUNTIME_PATCHED = Symbol('cf_stl_patched');

const PRIMITIVE_MULTI_WORDS = new Set([
  'int',
  'char',
  'bool',
  'double',
  'float',
  'short',
  'long',
  'signed',
  'unsigned',
  'wchar_t',
  'char16_t',
  'char32_t',
]);

function resolveTypeByName(rt: JscppRt, typeName?: string): JscppType {
  if (!typeName || typeName === 'int') return rt.intTypeLiteral;
  if (typeName === 'char') return rt.charTypeLiteral;
  if (typeName === 'bool') return rt.boolTypeLiteral;
  if (typeName === 'double') return rt.doubleTypeLiteral;
  if (typeName === 'float') return rt.floatTypeLiteral;
  const parts = typeName.trim().split(/\s+/);
  if (parts.length > 0 && parts.every((p) => PRIMITIVE_MULTI_WORDS.has(p))) {
    try {
      return rt.primitiveType(typeName.trim());
    } catch {
      // fall through
    }
  }
  try {
    return rt.simpleType(typeName);
  } catch {
    return rt.intTypeLiteral;
  }
}

function makeZeroDefaultValue(rt: JscppRt, t: JscppType): JscppVal {
  if (t.type === 'primitive') {
    return rt.val(t, 0, true);
  }
  return rt.defaultValue(t, true);
}

function coerceToType(rt: JscppRt, targetType: JscppType, raw: JscppVal): JscppVal {
  if (rt.isTypeEqualTo(raw.t, targetType)) {
    return deepCloneJscppVal(rt, raw);
  }
  if (targetType.type === 'class' && targetType.name === '__cf_string') {
    return makeStringVal(rt, extractJsString(rt, raw));
  }
  if (targetType.type === 'class' && raw.t?.type === 'class') {
    const bag = raw.v as {
      __cfKind?: string;
      __items?: JscppVal[];
      members?: Record<string, JscppVal>;
    };
    const items = Array.isArray(bag?.__items) ? bag.__items : [];

    const isInitList = bag?.__cfKind === 'init_list' || raw.t.name === '__cf_init_list';

    if (targetType.name?.startsWith('__cf_pair__')) {
      const dst = rt.defaultValue(targetType, true);
      const dm = (dst.v as { members: Record<string, JscppVal> }).members;
      if (bag?.__cfKind === 'pair' && bag.members) {
        dm.first = coerceToType(rt, dm.first.t, bag.members.first);
        dm.second = coerceToType(rt, dm.second.t, bag.members.second);
        return dst;
      }
      if (isInitList) {
        if (items[0]) dm.first = coerceToType(rt, dm.first.t, items[0]);
        if (items[1]) dm.second = coerceToType(rt, dm.second.t, items[1]);
        return dst;
      }
    }

    if (targetType.name?.startsWith('__cf_tuple__') && (bag?.__cfKind === 'tuple' || isInitList)) {
      const dst = rt.defaultValue(targetType, true);
      const dstItems = (dst.v as { __items?: JscppVal[] }).__items ?? [];
      const dstTypes = (dst.v as { __elemTypes?: string[] }).__elemTypes ?? [];
      for (let idx = 0; idx < Math.min(dstItems.length, items.length); idx++) {
        dstItems[idx] = coerceToType(rt, resolveTypeByName(rt, dstTypes[idx]), items[idx]);
      }
      return dst;
    }

    if (isInitList) {
      const fnName = `__cf_make_list__${targetType.name ?? ''}`;
      const makeListFn = rt.scope[0]?.variables[fnName];
      const fnTarget = (makeListFn?.v as { target?: (...a: unknown[]) => JscppVal } | undefined)?.target;
      if (typeof fnTarget === 'function') {
        return fnTarget(rt, null, ...items);
      }
      const gHandlers = rt.types['global']?.handlers;
      if (gHandlers && fnName in gHandlers) {
        const compat = rt.getCompatibleFunc('global', fnName, items);
        if (typeof compat === 'function') {
          return compat(rt, null, ...items) as JscppVal;
        }
      }
    }
  }
  if (targetType.type === 'primitive') {
    const casted = rt.cast(targetType, raw);
    return rt.val(targetType, casted.v, true);
  }
  return deepCloneJscppVal(rt, raw);
}

function deepCloneJscppVal(rt: JscppRt, val: JscppVal): JscppVal {
  if (val.t.type === 'primitive') {
    return rt.val(val.t, val.v, true);
  }
  if (val.t.type === 'class' && val.v && typeof val.v === 'object') {
    const bag = val.v as {
      __cfKind?: string;
      __str?: string;
      __bits?: number[];
      __buf?: string;
      __fail?: boolean;
      __items?: JscppVal[];
      __mapEntries?: Array<{ key: JscppVal; val: JscppVal }>;
      __ordered?: boolean;
      __multi?: boolean;
      __minHeap?: boolean;
      __elemTypeName?: string;
      __keyTypeName?: string;
      __valTypeName?: string;
      members?: Record<string, JscppVal>;
    };
    if (bag.__cfKind === 'string') {
      return makeStringVal(rt, String(bag.__str ?? ''));
    }
    if (bag.__cfKind === 'bitset' && Array.isArray(bag.__bits)) {
      const cloned = rt.defaultValue(val.t, true);
      (cloned.v as { __bits: number[] }).__bits = [...bag.__bits];
      return cloned;
    }
    if (bag.__cfKind === 'sstream') {
      const cloned = rt.defaultValue(val.t, true);
      (cloned.v as { __buf: string; __fail: boolean }).__buf = String(bag.__buf ?? '');
      (cloned.v as { __buf: string; __fail: boolean }).__fail = Boolean(bag.__fail);
      return cloned;
    }
    if (Array.isArray(bag.__items)) {
      const cloned = rt.defaultValue(val.t, true);
      const cb = cloned.v as typeof bag;
      cb.__items = bag.__items.map((item) => deepCloneJscppVal(rt, item));
      return cloned;
    }
    if (Array.isArray(bag.__mapEntries)) {
      const cloned = rt.defaultValue(val.t, true);
      const cb = cloned.v as typeof bag;
      cb.__mapEntries = bag.__mapEntries.map((entry) => ({
        key: deepCloneJscppVal(rt, entry.key),
        val: deepCloneJscppVal(rt, entry.val),
      }));
      return cloned;
    }
    if (bag.__cfKind === 'pair' && bag.members) {
      const cloned = rt.defaultValue(val.t, true);
      const cb = cloned.v as typeof bag;
      cb.members = {
        first: deepCloneJscppVal(rt, bag.members.first),
        second: deepCloneJscppVal(rt, bag.members.second),
      };
      return cloned;
    }
    if (bag.__cfKind === 'struct' && bag.members) {
      const cloned = rt.defaultValue(val.t, true);
      const cb = cloned.v as typeof bag;
      cb.members = {};
      for (const [mk, mv] of Object.entries(bag.members)) {
        cb.members[mk] = deepCloneJscppVal(rt, mv);
      }
      return cloned;
    }
    if (bag.__cfKind === 'init_list' && Array.isArray(bag.__items)) {
      const items = bag.__items as JscppVal[];
      return rt.val(
        val.t,
        {
          __cfKind: 'init_list',
          __items: items.map((item) => deepCloneJscppVal(rt, item)),
          members: {},
        },
        false,
      );
    }
  }
  return rt.clone(val, false);
}

function extractJsString(rt: JscppRt, val: JscppVal): string {
  if (!val || typeof val !== 'object') return '';
  if (val.t?.type === 'class' && val.t.name === '__cf_string') {
    return String((val.v as { __str?: string })?.__str ?? '');
  }
  if (rt.isStringType(val)) {
    return rt.getStringFromCharArray(val);
  }
  if (rt.isPrimitiveType(val) && rt.isCharType(val.t)) {
    return String.fromCharCode(Number(val.v));
  }
  return '';
}

function compareJscppValues(rt: JscppRt, a: JscppVal, b: JscppVal): number {
  if (a.t?.type === 'class' && a.t.name === '__cf_string') {
    const sa = extractJsString(rt, a);
    const sb = extractJsString(rt, b);
    return sa < sb ? -1 : sa > sb ? 1 : 0;
  }
  if (a.t?.type === 'class' && (a.v as { __cfKind?: string })?.__cfKind === 'pair') {
    const ma = (a.v as { members: Record<string, JscppVal> }).members;
    const mb = (b.v as { members: Record<string, JscppVal> }).members;
    const c1 = compareJscppValues(rt, ma.first, mb.first);
    if (c1 !== 0) return c1;
    return compareJscppValues(rt, ma.second, mb.second);
  }
  if (a.t?.type === 'class' && (a.v as { __cfKind?: string })?.__cfKind === 'tuple') {
    const ia = (a.v as { __items: JscppVal[] }).__items ?? [];
    const ib = (b.v as { __items: JscppVal[] }).__items ?? [];
    const len = Math.min(ia.length, ib.length);
    for (let i = 0; i < len; i++) {
      const c = compareJscppValues(rt, ia[i], ib[i]);
      if (c !== 0) return c;
    }
    return ia.length - ib.length;
  }
  if (a.t?.type === 'class' && (a.v as { __cfKind?: string })?.__cfKind === 'struct') {
    const ma = (a.v as { members: Record<string, JscppVal> }).members ?? {};
    const mb = (b.v as { members: Record<string, JscppVal> }).members ?? {};
    for (const key of Object.keys(ma)) {
      if (key in mb) {
        const c = compareJscppValues(rt, ma[key], mb[key]);
        if (c !== 0) return c;
      }
    }
    return 0;
  }
  if (typeof a.v === 'bigint' || typeof b.v === 'bigint') {
    if (rt.isFloatType?.(a.t) || rt.isFloatType?.(b.t)) {
      const na = Number(a.v);
      const nb = Number(b.v);
      return na < nb ? -1 : na > nb ? 1 : 0;
    }
    const ba = toBigIntExact(a.v);
    const bb = toBigIntExact(b.v);
    return ba < bb ? -1 : ba > bb ? 1 : 0;
  }
  if (rt.isNumericType(a) && rt.isNumericType(b)) {
    const na = Number(a.v);
    const nb = Number(b.v);
    return na < nb ? -1 : na > nb ? 1 : 0;
  }
  const sa = String(a.v);
  const sb = String(b.v);
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}

function keyFingerprint(rt: JscppRt, val: JscppVal): string {
  if (val.t?.type === 'class' && val.t.name === '__cf_string') {
    return `str:${extractJsString(rt, val)}`;
  }
  if (val.t?.type === 'class' && (val.v as { __cfKind?: string })?.__cfKind === 'pair') {
    const m = (val.v as { members: Record<string, JscppVal> }).members;
    return `pair:(${keyFingerprint(rt, m.first)}|${keyFingerprint(rt, m.second)})`;
  }
  if (val.t?.type === 'class' && (val.v as { __cfKind?: string })?.__cfKind === 'tuple') {
    const items = (val.v as { __items: JscppVal[] }).__items ?? [];
    return `tuple:(${items.map((x) => keyFingerprint(rt, x)).join('|')})`;
  }
  if (val.t?.type === 'class' && (val.v as { __cfKind?: string })?.__cfKind === 'struct') {
    const m = (val.v as { members: Record<string, JscppVal> }).members ?? {};
    return `struct:(${Object.entries(m)
      .map(([k, mv]) => `${k}=${keyFingerprint(rt, mv)}`)
      .join('|')})`;
  }
  if (typeof val.v === 'bigint') {
    return `i64:${val.v.toString()}`;
  }
  if (rt.isNumericType(val)) {
    return `num:${Number(val.v)}`;
  }
  return `val:${String(val.v)}`;
}

function makeStringVal(rt: JscppRt, str: string): JscppVal {
  const strType = rt.simpleType('__cf_string');
  return rt.val(
    strType,
    {
      __cfKind: 'string',
      __str: str,
      members: {},
    },
    true,
  );
}

function regOpAny(
  rt: JscppRt,
  clsType: JscppType,
  op: string,
  fn: (...args: any[]) => unknown,
): void {
  const sig = rt.getTypeSignature(clsType);
  const handlers = rt.types[sig].handlers;
  const opName = `o(${op})`;
  if (!handlers[opName]) {
    handlers[opName] = {};
  }
  handlers[opName].default = fn as (...args: unknown[]) => unknown;
}

function getOrCreateIterType(rt: JscppRt): JscppType {
  const existingSig = '[__cf_iter]';
  if (existingSig in rt.types) {
    return { type: 'class', name: '__cf_iter' };
  }
  const iterType = rt.newClass('__cf_iter', []);
  rt.types[rt.getTypeSignature(iterType)].father = 'object';

  const derefIter = (_rt: JscppRt, it: JscppVal): JscppVal => {
    const state = it.v as {
      __kind: 'array' | 'string' | 'map';
      __container: JscppVal;
      __idx: number;
    };
    if (state.__kind === 'string') {
      const s = String((state.__container.v as { __str?: string })?.__str ?? '');
      if (state.__idx < 0 || state.__idx >= s.length) {
        rt.raiseException('cannot dereference out-of-range string iterator');
      }
      return makeStringCharRef(rt, state.__container, state.__idx);
    }
    if (state.__kind === 'map') {
      const entries = (state.__container.v as { __mapEntries: Array<{ key: JscppVal; val: JscppVal }> })
        .__mapEntries;
      if (state.__idx < 0 || state.__idx >= entries.length) {
        rt.raiseException('cannot dereference end() map iterator');
      }
      const entry = entries[state.__idx];
      const pairTypeName = (state.__container.v as { __entryPairTypeName: string })
        .__entryPairTypeName;
      const pairType = rt.simpleType(pairTypeName);
      return rt.val(
        pairType,
        {
          __cfKind: 'pair',
          members: {
            first: entry.key,
            second: entry.val,
          },
        },
        true,
      );
    }
    const items = (state.__container.v as { __items: JscppVal[] }).__items;
    if (state.__idx < 0 || state.__idx >= items.length) {
      rt.raiseException('cannot dereference end() iterator');
    }
    return items[state.__idx];
  };

  regOpAny(rt, iterType, '*', (_rt: JscppRt, it: JscppVal, rhs?: JscppVal) => {
    if (rhs === undefined) return derefIter(_rt, it);
    _rt.raiseException('cannot multiply iterator');
  });

  regOpAny(rt, iterType, '->', (_rt: JscppRt, it: JscppVal) => derefIter(_rt, it));

  const cloneIterState = (it: JscppVal) => {
    const st = it.v as {
      __kind: string;
      __container: JscppVal;
      __idx: number;
      __dir?: 1 | -1;
    };
    return rt.val(
      iterType,
      {
        __cfKind: 'iter',
        __kind: st.__kind,
        __container: st.__container,
        __idx: st.__idx,
        __dir: st.__dir ?? 1,
        members: {},
      },
      true,
    );
  };

  regOpAny(rt, iterType, '++', (_rt: JscppRt, it: JscppVal, dummy?: JscppVal) => {
    const st = it.v as { __idx: number; __dir?: 1 | -1 };
    const step = st.__dir ?? 1;
    if (dummy) {
      const snap = cloneIterState(it);
      st.__idx += step;
      return snap;
    }
    st.__idx += step;
    return it;
  });

  regOpAny(rt, iterType, '--', (_rt: JscppRt, it: JscppVal, dummy?: JscppVal) => {
    const st = it.v as { __idx: number; __dir?: 1 | -1 };
    const step = st.__dir ?? 1;
    if (dummy) {
      const snap = cloneIterState(it);
      st.__idx -= step;
      return snap;
    }
    st.__idx -= step;
    return it;
  });

  regOpAny(rt, iterType, '+', (_rt: JscppRt, it: JscppVal, offset: JscppVal) => {
    const st = it.v as { __kind: string; __container: JscppVal; __idx: number; __dir?: 1 | -1 };
    const dir = st.__dir ?? 1;
    return rt.val(
      iterType,
      {
        __cfKind: 'iter',
        __kind: st.__kind,
        __container: st.__container,
        __idx: st.__idx + Number(offset.v) * dir,
        __dir: dir,
        members: {},
      },
      false,
    );
  });

  regOpAny(rt, iterType, '-', (_rt: JscppRt, it: JscppVal, other: JscppVal) => {
    const st = it.v as { __kind: string; __container: JscppVal; __idx: number; __dir?: 1 | -1 };
    const dir = st.__dir ?? 1;
    if (other.t?.type === 'class' && other.t.name === '__cf_iter') {
      const ost = other.v as { __idx: number };
      return rt.val(rt.intTypeLiteral, (st.__idx - ost.__idx) * dir);
    }
    return rt.val(
      iterType,
      {
        __cfKind: 'iter',
        __kind: st.__kind,
        __container: st.__container,
        __idx: st.__idx - Number(other.v) * dir,
        __dir: dir,
        members: {},
      },
      false,
    );
  });

  regOpAny(rt, iterType, '==', (_rt: JscppRt, a: JscppVal, b: JscppVal) => {
    const sa = a.v as { __container: JscppVal; __idx: number; __dir?: 1 | -1 };
    const sb = b.v as { __container: JscppVal; __idx: number; __dir?: 1 | -1 };
    return rt.val(
      rt.boolTypeLiteral,
      sa.__container.v === sb.__container.v &&
        sa.__idx === sb.__idx &&
        (sa.__dir ?? 1) === (sb.__dir ?? 1)
        ? 1
        : 0,
    );
  });

  regOpAny(rt, iterType, '!=', (_rt: JscppRt, a: JscppVal, b: JscppVal) => {
    const sa = a.v as { __container: JscppVal; __idx: number; __dir?: 1 | -1 };
    const sb = b.v as { __container: JscppVal; __idx: number; __dir?: 1 | -1 };
    return rt.val(
      rt.boolTypeLiteral,
      sa.__container.v !== sb.__container.v ||
        sa.__idx !== sb.__idx ||
        (sa.__dir ?? 1) !== (sb.__dir ?? 1)
        ? 1
        : 0,
    );
  });

  regOpAny(rt, iterType, '<', (_rt: JscppRt, a: JscppVal, b: JscppVal) => {
    const sa = a.v as { __idx: number; __dir?: 1 | -1 };
    const sb = b.v as { __idx: number };
    const dir = sa.__dir ?? 1;
    return rt.val(rt.boolTypeLiteral, (dir < 0 ? sa.__idx > sb.__idx : sa.__idx < sb.__idx) ? 1 : 0);
  });

  regOpAny(rt, iterType, '=', (_rt: JscppRt, l: JscppVal, r: JscppVal) => {
    const sr = r.v as { __kind: string; __container: JscppVal; __idx: number; __dir?: 1 | -1 };
    l.v = {
      __cfKind: 'iter',
      __kind: sr.__kind,
      __container: sr.__container,
      __idx: sr.__idx,
      __dir: sr.__dir ?? 1,
      members: {},
    };
    return l;
  });

  return iterType;
}

function makeStringCharRef(rt: JscppRt, strObj: JscppVal, idx: number): JscppVal {
  const s = String((strObj.v as { __str?: string })?.__str ?? '');
  if (idx < 0 || idx >= s.length) {
    rt.raiseException(`string index ${idx} out of range (size=${s.length})`);
  }
  const ref: JscppVal = {
    t: rt.charTypeLiteral,
    v: s.charCodeAt(idx),
    left: true,
  };
  Object.defineProperty(ref, 'v', {
    enumerable: true,
    get() {
      const cur = String((strObj.v as { __str?: string })?.__str ?? '');
      return idx < cur.length ? cur.charCodeAt(idx) : 0;
    },
    set(nextCode: number) {
      const cur = String((strObj.v as { __str?: string })?.__str ?? '');
      if (idx >= 0 && idx < cur.length) {
        (strObj.v as { __str: string }).__str =
          cur.slice(0, idx) + String.fromCharCode(Number(nextCode)) + cur.slice(idx + 1);
      }
    },
  });
  return ref;
}

function registerStringClass(rt: JscppRt, iterType: JscppType): JscppType {
  const sig = '[__cf_string]';
  if (sig in rt.types) return { type: 'class', name: '__cf_string' };

  const strType = rt.newClass('__cf_string', []);
  rt.types[rt.getTypeSignature(strType)] = {
    father: 'object',
    handlers: {},
    cConstructor(_rt: JscppRt, _this: JscppVal) {
      _this.v = { __cfKind: 'string', __str: '', members: {} };
    },
  };

  const makeIter = (strObj: JscppVal, idx: number, dir: 1 | -1 = 1) =>
    rt.val(
      iterType,
      { __cfKind: 'iter', __kind: 'string', __container: strObj, __idx: idx, __dir: dir, members: {} },
      false,
    );

  // Constructors
  rt.regFunc(
    (_rt: JscppRt, _this: unknown, ...args: JscppVal[]) => {
      if (args.length === 0) return makeStringVal(rt, '');
      if (args.length === 1) return makeStringVal(rt, extractJsString(rt, args[0]));
      const count = Math.max(0, Number(args[0].v));
      const ch = rt.isCharType(args[1].t)
        ? String.fromCharCode(Number(args[1].v))
        : extractJsString(rt, args[1]).charAt(0) || '\0';
      return makeStringVal(rt, ch.repeat(count));
    },
    'global',
    '__cf_make____cf_string',
    ['?'],
    strType,
  );

  // Operators
  regOpAny(rt, strType, '=', (_rt: JscppRt, l: JscppVal, r: JscppVal) => {
    (l.v as { __str: string }).__str = extractJsString(rt, r);
    return l;
  });

  regOpAny(rt, strType, '+=', (_rt: JscppRt, l: JscppVal, r: JscppVal) => {
    (l.v as { __str: string }).__str = extractJsString(rt, l) + extractJsString(rt, r);
    return l;
  });

  regOpAny(rt, strType, '+', (_rt: JscppRt, l: JscppVal, r: JscppVal) =>
    makeStringVal(rt, extractJsString(rt, l) + extractJsString(rt, r)),
  );

  regOpAny(rt, strType, '==', (_rt: JscppRt, l: JscppVal, r: JscppVal) =>
    rt.val(rt.boolTypeLiteral, extractJsString(rt, l) === extractJsString(rt, r) ? 1 : 0),
  );
  regOpAny(rt, strType, '!=', (_rt: JscppRt, l: JscppVal, r: JscppVal) =>
    rt.val(rt.boolTypeLiteral, extractJsString(rt, l) !== extractJsString(rt, r) ? 1 : 0),
  );
  regOpAny(rt, strType, '<', (_rt: JscppRt, l: JscppVal, r: JscppVal) =>
    rt.val(rt.boolTypeLiteral, extractJsString(rt, l) < extractJsString(rt, r) ? 1 : 0),
  );
  regOpAny(rt, strType, '<=', (_rt: JscppRt, l: JscppVal, r: JscppVal) =>
    rt.val(rt.boolTypeLiteral, extractJsString(rt, l) <= extractJsString(rt, r) ? 1 : 0),
  );
  regOpAny(rt, strType, '>', (_rt: JscppRt, l: JscppVal, r: JscppVal) =>
    rt.val(rt.boolTypeLiteral, extractJsString(rt, l) > extractJsString(rt, r) ? 1 : 0),
  );
  regOpAny(rt, strType, '>=', (_rt: JscppRt, l: JscppVal, r: JscppVal) =>
    rt.val(rt.boolTypeLiteral, extractJsString(rt, l) >= extractJsString(rt, r) ? 1 : 0),
  );

  regOpAny(rt, strType, '[]', (_rt: JscppRt, l: JscppVal, idx: JscppVal) =>
    makeStringCharRef(rt, l, Number(idx.v)),
  );

  // Methods
  const lenFn = (_rt: JscppRt, self: JscppVal) =>
    rt.val(rt.intTypeLiteral, String((self.v as { __str?: string })?.__str ?? '').length);
  rt.regFunc(lenFn, strType, 'size', [], rt.intTypeLiteral);
  rt.regFunc(lenFn, strType, 'length', [], rt.intTypeLiteral);

  rt.regFunc(
    (_rt: JscppRt, self: JscppVal) =>
      rt.val(rt.boolTypeLiteral, String((self.v as { __str?: string })?.__str ?? '').length === 0 ? 1 : 0),
    strType,
    'empty',
    [],
    rt.boolTypeLiteral,
  );

  rt.regFunc(
    (_rt: JscppRt, self: JscppVal) => {
      (self.v as { __str: string }).__str = '';
    },
    strType,
    'clear',
    [],
    rt.voidTypeLiteral,
  );

  rt.regFunc(
    (_rt: JscppRt, self: JscppVal, ch: JscppVal) => {
      const s = String((self.v as { __str?: string })?.__str ?? '');
      (self.v as { __str: string }).__str = s + String.fromCharCode(Number(ch.v));
    },
    strType,
    'push_back',
    ['?'],
    rt.voidTypeLiteral,
  );

  rt.regFunc(
    (_rt: JscppRt, self: JscppVal) => {
      const s = String((self.v as { __str?: string })?.__str ?? '');
      if (s.length > 0) {
        (self.v as { __str: string }).__str = s.slice(0, -1);
      }
    },
    strType,
    'pop_back',
    [],
    rt.voidTypeLiteral,
  );

  rt.regFunc(
    (_rt: JscppRt, self: JscppVal) => makeStringCharRef(rt, self, 0),
    strType,
    'front',
    [],
    rt.charTypeLiteral,
  );

  rt.regFunc(
    (_rt: JscppRt, self: JscppVal) => {
      const s = String((self.v as { __str?: string })?.__str ?? '');
      return makeStringCharRef(rt, self, Math.max(0, s.length - 1));
    },
    strType,
    'back',
    [],
    rt.charTypeLiteral,
  );

  rt.regFunc(
    (_rt: JscppRt, self: JscppVal, idx: JscppVal) => makeStringCharRef(rt, self, Number(idx.v)),
    strType,
    'at',
    ['?'],
    rt.charTypeLiteral,
  );

  rt.regFunc(
    (_rt: JscppRt, self: JscppVal, posVal?: JscppVal, lenVal?: JscppVal) => {
      const s = String((self.v as { __str?: string })?.__str ?? '');
      const pos = posVal ? Math.max(0, Number(posVal.v)) : 0;
      if (pos > s.length) rt.raiseException('substr position out of range');
      if (lenVal === undefined) return makeStringVal(rt, s.slice(pos));
      const len = Number(lenVal.v);
      return makeStringVal(rt, len < 0 ? s.slice(pos) : s.slice(pos, pos + len));
    },
    strType,
    'substr',
    ['?'],
    strType,
  );

  rt.regFunc(
    (_rt: JscppRt, self: JscppVal, needle: JscppVal, posVal?: JscppVal) => {
      const s = String((self.v as { __str?: string })?.__str ?? '');
      const nStr = extractJsString(rt, needle);
      const pos = posVal ? Math.max(0, Number(posVal.v)) : 0;
      return rt.val(rt.intTypeLiteral, s.indexOf(nStr, pos));
    },
    strType,
    'find',
    ['?'],
    rt.intTypeLiteral,
  );

  rt.regFunc(
    (_rt: JscppRt, self: JscppVal, needle: JscppVal, posVal?: JscppVal) => {
      const s = String((self.v as { __str?: string })?.__str ?? '');
      const nStr = extractJsString(rt, needle);
      const pos = posVal ? Number(posVal.v) : s.length;
      return rt.val(rt.intTypeLiteral, s.lastIndexOf(nStr, pos));
    },
    strType,
    'rfind',
    ['?'],
    rt.intTypeLiteral,
  );

  const makeCharSetSearch = (fromEnd: boolean, negate: boolean) =>
    (_rt: JscppRt, self: JscppVal, needle: JscppVal, posVal?: JscppVal) => {
      const s = String((self.v as { __str?: string })?.__str ?? '');
      const chars = extractJsString(rt, needle);
      const charSet = new Set<string>(chars.split(''));
      if (!fromEnd) {
        const start = posVal ? Math.max(0, Number(posVal.v)) : 0;
        for (let i = start; i < s.length; i++) {
          const hit = charSet.has(s[i]);
          if (negate ? !hit : hit) return rt.val(rt.intTypeLiteral, i);
        }
        return rt.val(rt.intTypeLiteral, -1);
      }
      const startRaw = posVal !== undefined ? Number(posVal.v) : s.length - 1;
      const start = startRaw < 0 || startRaw >= s.length ? s.length - 1 : startRaw;
      for (let i = start; i >= 0; i--) {
        const hit = charSet.has(s[i]);
        if (negate ? !hit : hit) return rt.val(rt.intTypeLiteral, i);
      }
      return rt.val(rt.intTypeLiteral, -1);
    };

  rt.regFunc(makeCharSetSearch(false, false), strType, 'find_first_of', ['?'], rt.intTypeLiteral);
  rt.regFunc(makeCharSetSearch(true, false), strType, 'find_last_of', ['?'], rt.intTypeLiteral);
  rt.regFunc(makeCharSetSearch(false, true), strType, 'find_first_not_of', ['?'], rt.intTypeLiteral);
  rt.regFunc(makeCharSetSearch(true, true), strType, 'find_last_not_of', ['?'], rt.intTypeLiteral);

  rt.regFunc(
    (_rt: JscppRt, self: JscppVal, other: JscppVal) => {
      (self.v as { __str: string }).__str =
        extractJsString(rt, self) + extractJsString(rt, other);
      return self;
    },
    strType,
    'append',
    ['?'],
    strType,
  );

  rt.regFunc(
    (_rt: JscppRt, self: JscppVal, posVal: JscppVal, lenVal?: JscppVal) => {
      const s = String((self.v as { __str?: string })?.__str ?? '');
      if (posVal.t?.type === 'class' && posVal.t.name === '__cf_iter') {
        const idx = (posVal.v as { __idx: number }).__idx;
        if (idx >= 0 && idx < s.length) {
          (self.v as { __str: string }).__str = s.slice(0, idx) + s.slice(idx + 1);
        }
        return makeIter(self, idx);
      }
      const pos = Math.max(0, Number(posVal.v));
      const len = lenVal === undefined ? s.length - pos : Math.max(0, Number(lenVal.v));
      (self.v as { __str: string }).__str = s.slice(0, pos) + s.slice(pos + len);
      return self;
    },
    strType,
    'erase',
    ['?'],
    strType,
  );

  rt.regFunc(
    (_rt: JscppRt, self: JscppVal) => rt.makeCharArrayFromString(extractJsString(rt, self)),
    strType,
    'c_str',
    [],
    rt.charTypeLiteral,
  );

  rt.regFunc(
    (_rt: JscppRt, self: JscppVal) => makeIter(self, 0, 1),
    strType,
    'begin',
    [],
    iterType,
  );
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal) =>
      makeIter(self, String((self.v as { __str?: string })?.__str ?? '').length, 1),
    strType,
    'end',
    [],
    iterType,
  );
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal) => makeIter(self, 0, 1),
    strType,
    'cbegin',
    [],
    iterType,
  );
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal) =>
      makeIter(self, String((self.v as { __str?: string })?.__str ?? '').length, 1),
    strType,
    'cend',
    [],
    iterType,
  );
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal) =>
      makeIter(self, String((self.v as { __str?: string })?.__str ?? '').length - 1, -1),
    strType,
    'rbegin',
    [],
    iterType,
  );
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal) => makeIter(self, -1, -1),
    strType,
    'rend',
    [],
    iterType,
  );

  // Patch pointer_array `+`, `==`, `!=` for `"literal" + s` / `"literal" == s`
  const arrHandlers = rt.types['pointer_array']?.handlers;
  if (arrHandlers) {
    const origPlus = arrHandlers['o(+)']?.default;
    if (origPlus) {
      arrHandlers['o(+)'].default = (_rt: JscppRt, l: JscppVal, r: JscppVal) => {
        if (r?.t?.type === 'class' && r.t.name === '__cf_string' && rt.isStringType(l)) {
          return makeStringVal(rt, rt.getStringFromCharArray(l) + extractJsString(rt, r));
        }
        return origPlus(_rt, l, r);
      };
    }
    arrHandlers['o(==)'] = {
      default: (_rt: JscppRt, l: JscppVal, r: JscppVal) => {
        if (r?.t?.type === 'class' && r.t.name === '__cf_string' && rt.isStringType(l)) {
          return rt.val(rt.boolTypeLiteral, rt.getStringFromCharArray(l) === extractJsString(rt, r) ? 1 : 0);
        }
        return rt.types['pointer'].handlers['o(==)'].default(_rt, l, r);
      },
    };
    arrHandlers['o(!=)'] = {
      default: (_rt: JscppRt, l: JscppVal, r: JscppVal) => {
        if (r?.t?.type === 'class' && r.t.name === '__cf_string' && rt.isStringType(l)) {
          return rt.val(rt.boolTypeLiteral, rt.getStringFromCharArray(l) !== extractJsString(rt, r) ? 1 : 0);
        }
        const eq = rt.types['pointer'].handlers['o(==)'].default(_rt, l, r) as JscppVal;
        return rt.val(rt.boolTypeLiteral, eq.v ? 0 : 1);
      },
    };
  }

  // Patch cin / cout for std::string + cerr/clog + boolalpha + default double precision + cin ! / bool / 0.0
  const coutVar = rt.scope[0]?.variables['cout'];
  if (coutVar) {
    const coutSig = rt.getTypeSignature(coutVar.t);
    const coutHandlers = rt.types[coutSig]?.handlers;
    const origOutShift = coutHandlers?.['o(<<)']?.default;
    if (coutHandlers && origOutShift) {
      const formatDefaultFloat = (num: number): string => {
        if (!Number.isFinite(num)) {
          if (Number.isNaN(num)) return 'nan';
          return num < 0 ? '-inf' : 'inf';
        }
        if (Object.is(num, -0)) return '-0';
        if (num === 0) return '0';
        const abs = Math.abs(num);
        if (abs >= 1e6 || abs < 1e-4) {
          return num.toExponential(5).replace(/\.?0+e/, 'e').replace(/e([+-])(\d)$/, 'e$10$2');
        }
        const s = num.toPrecision(6);
        return s.includes('.') ? s.replace(/\.?0+$/, '') : s;
      };
      coutHandlers['o(<<)'].default = (_rt: JscppRt, _cout: JscppVal, t: JscppVal) => {
        const manips = (_cout as { manipulators?: { active?: Record<string, unknown>; config?: Record<string, unknown>; use?: (o: JscppVal) => JscppVal } }).manipulators;
        if (t?.t && rt.isPrimitiveType(t.t) && rt.isBoolType(t.t) && manips?.config?.boolalpha) {
          const text = t.v ? 'true' : 'false';
          const outVal = rt.makeCharArrayFromString(text);
          return origOutShift(_rt, _cout, outVal);
        }
        const base = manips?.config?.base;
        if (
          (base === 16 || base === 8) &&
          t?.t &&
          rt.isPrimitiveType(t.t) &&
          !rt.isFloatType(t.t) &&
          !rt.isBoolType(t.t) &&
          !(t.t.name ?? '').includes('char')
        ) {
          const tName = t.t.name ?? '';
          let formatted: string;
          if (is64BitType(t.t) || typeof t.v === 'bigint') {
            formatted = BigInt.asUintN(64, toBigIntExact(t.v)).toString(base);
          } else if (tName.includes('short')) {
            formatted = (Math.trunc(Number(t.v)) & 0xffff).toString(base);
          } else {
            formatted = (Math.trunc(Number(t.v)) >>> 0).toString(base);
          }
          const outVal = rt.makeCharArrayFromString(formatted);
          return origOutShift(_rt, _cout, outVal);
        }
        if (
          t?.t &&
          rt.isPrimitiveType(t.t) &&
          rt.isFloatType(t.t) &&
          !manips?.active?.fixed &&
          manips?.active?.setprecision == null
        ) {
          const outVal = rt.makeCharArrayFromString(formatDefaultFloat(Number(t.v)));
          return origOutShift(_rt, _cout, outVal);
        }
        return origOutShift(_rt, _cout, t);
      };
    }

    // Register boolalpha / noboolalpha manipulators even when `<iomanip>` is not included
    const ensureBoolManipState = (_cout: JscppVal) => {
      const coutAny = _cout as {
        manipulators?: {
          config: Record<string, unknown>;
          active: Record<string, unknown>;
          use: (o: JscppVal) => JscppVal;
        };
      };
      if (!coutAny.manipulators) {
        coutAny.manipulators = {
          config: {},
          active: {},
          use: (o: JscppVal) => o,
        };
      }
      return coutAny.manipulators;
    };
    const boolManipType: JscppType = '[iomanipulator]' in rt.types
      ? { type: 'class', name: 'iomanipulator' }
      : rt.newClass('__cf_bool_manip', []);
    if (!('[iomanipulator]' in rt.types)) {
      rt.types[rt.getTypeSignature(boolManipType)].father = 'object';
      rt.regOperator(
        (_rt: JscppRt, _cout: JscppVal, m: JscppVal) => {
          const manips = ensureBoolManipState(_cout);
          const fn = (m.v as { f?: (cfg: Record<string, unknown>) => void })?.f;
          if (fn) fn(manips.config);
          return _cout;
        },
        coutVar.t,
        '<<',
        [boolManipType],
        coutVar.t,
      );
    }
    if (!rt.scope[0].variables['boolalpha']) {
      rt.scope[0].variables['boolalpha'] = {
        t: boolManipType,
        v: { name: 'boolalpha', f(cfg: Record<string, unknown>) { cfg.boolalpha = true; } },
        left: false,
      };
    }
    if (!rt.scope[0].variables['noboolalpha']) {
      rt.scope[0].variables['noboolalpha'] = {
        t: boolManipType,
        v: { name: 'boolalpha', f(cfg: Record<string, unknown>) { cfg.boolalpha = false; } },
        left: false,
      };
    }
    if (!rt.scope[0].variables['hex']) {
      rt.scope[0].variables['hex'] = {
        t: boolManipType,
        v: { name: 'hex', f(cfg: Record<string, unknown>) { cfg.base = 16; } },
        left: false,
      };
    }
    if (!rt.scope[0].variables['oct']) {
      rt.scope[0].variables['oct'] = {
        t: boolManipType,
        v: { name: 'oct', f(cfg: Record<string, unknown>) { cfg.base = 8; } },
        left: false,
      };
    }
    if (!rt.scope[0].variables['dec']) {
      rt.scope[0].variables['dec'] = {
        t: boolManipType,
        v: { name: 'dec', f(cfg: Record<string, unknown>) { cfg.base = 10; } },
        left: false,
      };
    }

    rt.regOperator(
      (_rt: JscppRt, _cout: JscppVal, s: JscppVal) => {
        (_cout.v as { ostream: { write: (x: string) => void } }).ostream.write(
          extractJsString(rt, s),
        );
        return _cout;
      },
      coutVar.t,
      '<<',
      [strType],
      coutVar.t,
    );
    if (!rt.scope[0].variables['cerr']) {
      rt.scope[0].variables['cerr'] = rt.val(coutVar.t, coutVar.v, false);
    }
    if (!rt.scope[0].variables['clog']) {
      rt.scope[0].variables['clog'] = rt.val(coutVar.t, coutVar.v, false);
    }
  }

  const cinVar = rt.scope[0]?.variables['cin'];
  if (cinVar) {
    // Support `!(cin >> x)` / `!cin`
    regOpAny(rt, cinVar.t, '!', (_rt: JscppRt, _cin: JscppVal) => {
      const cinState = _cin.v as { failbit?: boolean };
      return rt.val(rt.boolTypeLiteral, cinState.failbit ? 1 : 0);
    });

    // Fix JSCPP istream `>>` bugs for bool (`1`/`0`), float/double (`0`), and non-numeric failbit
    const cinSig = rt.getTypeSignature(cinVar.t);
    const cinHandlers = rt.types[cinSig]?.handlers;
    const origInShift = cinHandlers?.['o(>>)']?.default;
    if (cinHandlers && origInShift) {
      cinHandlers['o(>>)'].default = (_rt: JscppRt, _cin: JscppVal, t: JscppVal) => {
        const cinState = _cin.v as { buf: string; eofbit?: boolean; failbit?: boolean };
        if (!t?.left) {
          return origInShift(_rt, _cin, t);
        }
        if (t.t && rt.isPrimitiveType(t.t)) {
          const b = (cinState.buf ?? '').replace(/^\s*/, '');
          cinState.eofbit = b.length === 0;
          if (t.t.name === 'bool') {
            const m = /^(true|false|1|0)/i.exec(b);
            if (!m) {
              cinState.failbit = true;
              return _cin;
            }
            cinState.failbit = false;
            t.v = m[0] === '1' || m[0].toLowerCase() === 'true' ? 1 : 0;
            cinState.buf = b.slice(m[0].length);
            return _cin;
          }
          if (rt.isFloatType(t.t)) {
            const m = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/.exec(b);
            if (!m) {
              cinState.failbit = true;
              return _cin;
            }
            cinState.failbit = false;
            t.v = Number.parseFloat(m[0]);
            cinState.buf = b.slice(m[0].length);
            return _cin;
          }
          if (rt.isIntegerType(t.t) && !rt.isCharType(t.t)) {
            const m = /^[-+]?\d+/.exec(b);
            if (!m) {
              cinState.failbit = true;
              return _cin;
            }
            if (is64BitType(t.t)) {
              try {
                t.v = wrap64(t.t, parseBigIntPrefix(m[0], 10));
              } catch {
                cinState.failbit = true;
                return _cin;
              }
              cinState.failbit = false;
              cinState.buf = b.slice(m[0].length);
              return _cin;
            }
            cinState.failbit = false;
            t.v = rt.val(t.t, Number.parseInt(m[0], 10)).v;
            cinState.buf = b.slice(m[0].length);
            return _cin;
          }
        }
        return origInShift(_rt, _cin, t);
      };
    }

    rt.regOperator(
      (_rt: JscppRt, _cin: JscppVal, targetStr: JscppVal) => {
        const cinState = _cin.v as { buf: string; eofbit?: boolean; failbit?: boolean };
        const raw = cinState.buf ?? '';
        cinState.eofbit = raw.length === 0;
        const trimmed = raw.replace(/^\s*/, '');
        const match = /^\S+/.exec(trimmed);
        if (!match) {
          cinState.failbit = true;
          cinState.eofbit = true;
          return _cin;
        }
        cinState.failbit = false;
        (targetStr.v as { __str: string }).__str = match[0];
        cinState.buf = trimmed.slice(match[0].length);
        return _cin;
      },
      cinVar.t,
      '>>',
      [strType],
      cinVar.t,
    );

    rt.regFunc(
      (_rt: JscppRt, _cin: JscppVal, ...args: JscppVal[]) => {
        const cinState = _cin.v as { buf: string };
        const count = args[0] ? Math.max(0, Number(args[0].v)) : 1;
        const delim = args[1] ? String.fromCharCode(Number(args[1].v)) : '\n';
        const buf = cinState.buf ?? '';
        let consumed = 0;
        while (consumed < buf.length && consumed < count) {
          const ch = buf[consumed];
          consumed++;
          if (ch === delim) break;
        }
        cinState.buf = buf.slice(consumed);
        return _cin;
      },
      cinVar.t,
      'ignore',
      ['?'],
      cinVar.t,
    );
  }

  if (!rt.scope[0].variables['getline']) {
    rt.regFunc(
      (_rt: JscppRt, _this: unknown, streamVal: JscppVal, targetStr: JscppVal, delimVal?: JscppVal) => {
        const delim = delimVal ? String.fromCharCode(Number(delimVal.v)) : '\n';
        const ssBag = streamVal.v as { __cfKind?: string; __buf?: string; __fail?: boolean };
        if (ssBag?.__cfKind === 'sstream') {
          const buf = ssBag.__buf ?? '';
          if (buf.length === 0) {
            ssBag.__fail = true;
            return streamVal;
          }
          const idx = buf.indexOf(delim);
          let line: string;
          if (idx === -1) {
            line = buf;
            ssBag.__buf = '';
          } else {
            line = buf.slice(0, idx);
            ssBag.__buf = buf.slice(idx + 1);
          }
          if (delim === '\n' && line.endsWith('\r')) line = line.slice(0, -1);
          ssBag.__fail = false;
          (targetStr.v as { __str: string }).__str = line;
          return streamVal;
        }
        const cinState = streamVal.v as { buf: string; eofbit?: boolean; failbit?: boolean };
        const buf = cinState.buf ?? '';
        if (buf.length === 0) {
          cinState.eofbit = true;
          cinState.failbit = true;
          return streamVal;
        }
        const idx = buf.indexOf(delim);
        let line: string;
        if (idx === -1) {
          line = buf;
          cinState.buf = '';
        } else {
          line = buf.slice(0, idx);
          cinState.buf = buf.slice(idx + 1);
        }
        if (delim === '\n' && line.endsWith('\r')) {
          line = line.slice(0, -1);
        }
        cinState.failbit = false;
        (targetStr.v as { __str: string }).__str = line;
        return streamVal;
      },
      'global',
      'getline',
      ['?'],
      cinVar ? cinVar.t : strType,
    );
  }

  registerAddressOfOperator(rt, strType, regOpAny);
  return strType;
}

function registerPairSpec(rt: JscppRt, spec: StlTypeSpec): JscppType {
  const sig = `[${spec.canonicalName}]`;
  if (sig in rt.types) return { type: 'class', name: spec.canonicalName };

  const firstTypeName = spec.keyType ?? 'int';
  const secondTypeName = spec.valType ?? 'int';
  const firstType = resolveTypeByName(rt, firstTypeName);
  const secondType = resolveTypeByName(rt, secondTypeName);

  const pairType = rt.newClass(spec.canonicalName, [
    {
      name: 'first',
      type: firstType,
      initialize: () => makeZeroDefaultValue(rt, firstType),
    },
    {
      name: 'second',
      type: secondType,
      initialize: () => makeZeroDefaultValue(rt, secondType),
    },
  ]);

  const origCtor = rt.types[rt.getTypeSignature(pairType)].cConstructor!;
  rt.types[rt.getTypeSignature(pairType)].father = 'object';
  rt.types[rt.getTypeSignature(pairType)].cConstructor = (_rt: JscppRt, _this: JscppVal) => {
    origCtor(_rt, _this);
    (_this.v as { __cfKind: string }).__cfKind = 'pair';
  };

  const ctorFn = (_rt: JscppRt, _this: unknown, a?: JscppVal, b?: JscppVal) => {
    const p = rt.defaultValue(pairType, true);
    const members = (p.v as { members: Record<string, JscppVal> }).members;
    if (a) members.first = coerceToType(rt, resolveTypeByName(rt, firstTypeName), a);
    if (b) members.second = coerceToType(rt, resolveTypeByName(rt, secondTypeName), b);
    return p;
  };
  rt.regFunc(ctorFn, 'global', `__cf_make__${spec.canonicalName}`, ['?'], pairType);
  rt.regFunc(ctorFn, 'global', `__cf_make_list__${spec.canonicalName}`, ['?'], pairType);

  regOpAny(rt, pairType, '=', (_rt: JscppRt, l: JscppVal, r: JscppVal) => {
    const lm = (l.v as { members: Record<string, JscppVal> }).members;
    const rm = (r.v as { members: Record<string, JscppVal> }).members;
    lm.first = deepCloneJscppVal(rt, rm.first);
    lm.second = deepCloneJscppVal(rt, rm.second);
    return l;
  });
  regOpAny(rt, pairType, '==', (_rt: JscppRt, a: JscppVal, b: JscppVal) =>
    rt.val(rt.boolTypeLiteral, compareJscppValues(rt, a, b) === 0 ? 1 : 0),
  );
  regOpAny(rt, pairType, '!=', (_rt: JscppRt, a: JscppVal, b: JscppVal) =>
    rt.val(rt.boolTypeLiteral, compareJscppValues(rt, a, b) !== 0 ? 1 : 0),
  );
  regOpAny(rt, pairType, '<', (_rt: JscppRt, a: JscppVal, b: JscppVal) =>
    rt.val(rt.boolTypeLiteral, compareJscppValues(rt, a, b) < 0 ? 1 : 0),
  );
  regOpAny(rt, pairType, '<=', (_rt: JscppRt, a: JscppVal, b: JscppVal) =>
    rt.val(rt.boolTypeLiteral, compareJscppValues(rt, a, b) <= 0 ? 1 : 0),
  );
  regOpAny(rt, pairType, '>', (_rt: JscppRt, a: JscppVal, b: JscppVal) =>
    rt.val(rt.boolTypeLiteral, compareJscppValues(rt, a, b) > 0 ? 1 : 0),
  );
  regOpAny(rt, pairType, '>=', (_rt: JscppRt, a: JscppVal, b: JscppVal) =>
    rt.val(rt.boolTypeLiteral, compareJscppValues(rt, a, b) >= 0 ? 1 : 0),
  );

  registerAddressOfOperator(rt, pairType, regOpAny);
  return pairType;
}

function registerVectorOrDequeSpec(rt: JscppRt, spec: StlTypeSpec, iterType: JscppType): JscppType {
  const sig = `[${spec.canonicalName}]`;
  if (sig in rt.types) return { type: 'class', name: spec.canonicalName };

  const elemTypeName = spec.elemType ?? 'int';
  const vecType = rt.newClass(spec.canonicalName, []);
  rt.types[rt.getTypeSignature(vecType)] = {
    father: 'object',
    handlers: {},
    cConstructor(_rt: JscppRt, _this: JscppVal) {
      _this.v = {
        __cfKind: spec.kind,
        __elemTypeName: elemTypeName,
        __items: [] as JscppVal[],
        members: {},
      };
    },
  };

  const makeIter = (vecObj: JscppVal, idx: number, dir: 1 | -1 = 1) =>
    rt.val(
      iterType,
      { __cfKind: 'iter', __kind: 'array', __container: vecObj, __idx: idx, __dir: dir, members: {} },
      false,
    );

  // Constructors: `vector<T> v(n)` / `v(n, val)` / `{a, b, c}`
  rt.regFunc(
    (_rt: JscppRt, _this: unknown, ...args: JscppVal[]) => {
      const vec = rt.defaultValue(vecType, true);
      const elemType = resolveTypeByName(rt, elemTypeName);
      const items = (vec.v as { __items: JscppVal[] }).__items;
      if (args.length >= 1) {
        const count = Math.max(0, Number(args[0].v));
        for (let k = 0; k < count; k++) {
          items.push(
            args[1] ? coerceToType(rt, elemType, args[1]) : makeZeroDefaultValue(rt, elemType),
          );
        }
      }
      return vec;
    },
    'global',
    `__cf_make__${spec.canonicalName}`,
    ['?'],
    vecType,
  );

  rt.regFunc(
    (_rt: JscppRt, _this: unknown, ...args: JscppVal[]) => {
      const vec = rt.defaultValue(vecType, true);
      const elemType = resolveTypeByName(rt, elemTypeName);
      const items = (vec.v as { __items: JscppVal[] }).__items;
      for (const a of args) {
        items.push(coerceToType(rt, elemType, a));
      }
      return vec;
    },
    'global',
    `__cf_make_list__${spec.canonicalName}`,
    ['?'],
    vecType,
  );

  regOpAny(rt, vecType, '=', (_rt: JscppRt, l: JscppVal, r: JscppVal) => {
    const src = (r.v as { __items: JscppVal[] }).__items ?? [];
    (l.v as { __items: JscppVal[] }).__items = src.map((x) => deepCloneJscppVal(rt, x));
    return l;
  });

  regOpAny(rt, vecType, '[]', (_rt: JscppRt, self: JscppVal, idxVal: JscppVal) => {
    const items = (self.v as { __items: JscppVal[] }).__items;
    const idx = Number(idxVal.v);
    if (idx < 0 || idx >= items.length) {
      rt.raiseException(`${spec.displayName} index ${idx} out of range (size=${items.length})`);
    }
    return items[idx];
  });

  const pushBack = (_rt: JscppRt, self: JscppVal, ...vals: JscppVal[]) => {
    const elemType = resolveTypeByName(rt, elemTypeName);
    const raw =
      vals.length > 1
        ? rt.val(
            { type: 'class', name: '__cf_init_list' },
            { __cfKind: 'init_list', __items: vals, members: {} },
            false,
          )
        : vals[0];
    if (raw) {
      (self.v as { __items: JscppVal[] }).__items.push(coerceToType(rt, elemType, raw));
    }
  };
  rt.regFunc(pushBack, vecType, 'push_back', ['?'], rt.voidTypeLiteral);
  rt.regFunc(pushBack, vecType, 'emplace_back', ['?'], rt.voidTypeLiteral);
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal, val: JscppVal) => {
      const elemType = resolveTypeByName(rt, elemTypeName);
      (self.v as { __items: JscppVal[] }).__items.unshift(coerceToType(rt, elemType, val));
    },
    vecType,
    'push_front',
    ['?'],
    rt.voidTypeLiteral,
  );
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal) => {
      (self.v as { __items: JscppVal[] }).__items.pop();
    },
    vecType,
    'pop_back',
    [],
    rt.voidTypeLiteral,
  );
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal) => {
      (self.v as { __items: JscppVal[] }).__items.shift();
    },
    vecType,
    'pop_front',
    [],
    rt.voidTypeLiteral,
  );
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal) =>
      rt.val(rt.intTypeLiteral, (self.v as { __items: JscppVal[] }).__items.length),
    vecType,
    'size',
    [],
    rt.intTypeLiteral,
  );
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal) =>
      rt.val(rt.boolTypeLiteral, (self.v as { __items: JscppVal[] }).__items.length === 0 ? 1 : 0),
    vecType,
    'empty',
    [],
    rt.boolTypeLiteral,
  );
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal) => {
      (self.v as { __items: JscppVal[] }).__items = [];
    },
    vecType,
    'clear',
    [],
    rt.voidTypeLiteral,
  );
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal, nVal: JscppVal, fillVal?: JscppVal) => {
      const items = (self.v as { __items: JscppVal[] }).__items;
      const n = Math.max(0, Number(nVal.v));
      const elemType = resolveTypeByName(rt, elemTypeName);
      if (n < items.length) {
        items.length = n;
      } else {
        while (items.length < n) {
          items.push(
            fillVal ? coerceToType(rt, elemType, fillVal) : makeZeroDefaultValue(rt, elemType),
          );
        }
      }
    },
    vecType,
    'resize',
    ['?'],
    rt.voidTypeLiteral,
  );
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal, nVal: JscppVal, fillVal: JscppVal) => {
      const n = Math.max(0, Number(nVal.v));
      const elemType = resolveTypeByName(rt, elemTypeName);
      const next: JscppVal[] = [];
      for (let k = 0; k < n; k++) {
        next.push(coerceToType(rt, elemType, fillVal));
      }
      (self.v as { __items: JscppVal[] }).__items = next;
    },
    vecType,
    'assign',
    ['?'],
    rt.voidTypeLiteral,
  );
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal) => {
      const items = (self.v as { __items: JscppVal[] }).__items;
      if (items.length === 0) rt.raiseException('front() called on empty container');
      return items[0];
    },
    vecType,
    'front',
    [],
    rt.voidTypeLiteral,
  );
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal) => {
      const items = (self.v as { __items: JscppVal[] }).__items;
      if (items.length === 0) rt.raiseException('back() called on empty container');
      return items[items.length - 1];
    },
    vecType,
    'back',
    [],
    rt.voidTypeLiteral,
  );
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal, idxVal: JscppVal) => {
      const items = (self.v as { __items: JscppVal[] }).__items;
      const idx = Number(idxVal.v);
      if (idx < 0 || idx >= items.length) {
        rt.raiseException(`${spec.displayName}.at(${idx}) out of range (size=${items.length})`);
      }
      return items[idx];
    },
    vecType,
    'at',
    ['?'],
    rt.voidTypeLiteral,
  );
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal, itVal: JscppVal, itEndVal?: JscppVal) => {
      const items = (self.v as { __items: JscppVal[] }).__items;
      const idx = Math.max(0, (itVal.v as { __idx: number }).__idx);
      const endIdx = itEndVal ? Math.max(idx, (itEndVal.v as { __idx: number }).__idx) : idx + 1;
      items.splice(idx, Math.max(0, endIdx - idx));
      return makeIter(self, idx);
    },
    vecType,
    'erase',
    ['?'],
    iterType,
  );
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal, itVal: JscppVal, val: JscppVal) => {
      const items = (self.v as { __items: JscppVal[] }).__items;
      const idx = Math.max(0, Math.min(items.length, (itVal.v as { __idx: number }).__idx));
      const elemType = resolveTypeByName(rt, elemTypeName);
      items.splice(idx, 0, coerceToType(rt, elemType, val));
      return makeIter(self, idx);
    },
    vecType,
    'insert',
    ['?'],
    iterType,
  );
  rt.regFunc((_rt: JscppRt) => {}, vecType, 'reserve', ['?'], rt.voidTypeLiteral);
  rt.regFunc((_rt: JscppRt, self: JscppVal) => makeIter(self, 0, 1), vecType, 'begin', [], iterType);
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal) =>
      makeIter(self, (self.v as { __items: JscppVal[] }).__items.length, 1),
    vecType,
    'end',
    [],
    iterType,
  );
  rt.regFunc((_rt: JscppRt, self: JscppVal) => makeIter(self, 0, 1), vecType, 'cbegin', [], iterType);
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal) =>
      makeIter(self, (self.v as { __items: JscppVal[] }).__items.length, 1),
    vecType,
    'cend',
    [],
    iterType,
  );
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal) =>
      makeIter(self, (self.v as { __items: JscppVal[] }).__items.length - 1, -1),
    vecType,
    'rbegin',
    [],
    iterType,
  );
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal) => makeIter(self, -1, -1),
    vecType,
    'rend',
    [],
    iterType,
  );

  registerAddressOfOperator(rt, vecType, regOpAny);
  return vecType;
}

function registerSetSpec(rt: JscppRt, spec: StlTypeSpec, iterType: JscppType): JscppType {
  const sig = `[${spec.canonicalName}]`;
  if (sig in rt.types) return { type: 'class', name: spec.canonicalName };

  const elemTypeName = spec.elemType ?? 'int';
  const ordered = spec.kind === 'set' || spec.kind === 'multiset';
  const multi = spec.kind === 'multiset';
  const descOrder = Boolean(spec.minHeap);
  const cmpOrdered = (a: JscppVal, b: JscppVal) =>
    descOrder ? -compareJscppValues(rt, a, b) : compareJscppValues(rt, a, b);
  const setType = rt.newClass(spec.canonicalName, []);
  rt.types[rt.getTypeSignature(setType)] = {
    father: 'object',
    handlers: {},
    cConstructor(_rt: JscppRt, _this: JscppVal) {
      _this.v = {
        __cfKind: spec.kind,
        __elemTypeName: elemTypeName,
        __ordered: ordered,
        __multi: multi,
        __descOrder: descOrder,
        __items: [] as JscppVal[],
        members: {},
      };
    },
  };

  const makeIter = (setObj: JscppVal, idx: number, dir: 1 | -1 = 1) =>
    rt.val(
      iterType,
      { __cfKind: 'iter', __kind: 'array', __container: setObj, __idx: idx, __dir: dir, members: {} },
      false,
    );

  const insertOne = (setObj: JscppVal, raw: JscppVal): { idx: number; inserted: boolean } => {
    const elemType = resolveTypeByName(rt, elemTypeName);
    const val = coerceToType(rt, elemType, raw);
    const items = (setObj.v as { __items: JscppVal[] }).__items;
    if (!multi) {
      const fp = keyFingerprint(rt, val);
      for (let i = 0; i < items.length; i++) {
        if (keyFingerprint(rt, items[i]) === fp) {
          return { idx: i, inserted: false };
        }
      }
    }
    if (ordered) {
      let lo = 0;
      let hi = items.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (cmpOrdered(items[mid], val) < 0) lo = mid + 1;
        else hi = mid;
      }
      items.splice(lo, 0, val);
      return { idx: lo, inserted: true };
    }
    items.push(val);
    return { idx: items.length - 1, inserted: true };
  };

  const findIndex = (setObj: JscppVal, raw: JscppVal): number => {
    const elemType = resolveTypeByName(rt, elemTypeName);
    const val = coerceToType(rt, elemType, raw);
    const fp = keyFingerprint(rt, val);
    const items = (setObj.v as { __items: JscppVal[] }).__items;
    for (let i = 0; i < items.length; i++) {
      if (keyFingerprint(rt, items[i]) === fp) return i;
    }
    return -1;
  };

  rt.regFunc(
    (_rt: JscppRt, _this: unknown, ...args: JscppVal[]) => {
      const setObj = rt.defaultValue(setType, true);
      for (const a of args) insertOne(setObj, a);
      return setObj;
    },
    'global',
    `__cf_make_list__${spec.canonicalName}`,
    ['?'],
    setType,
  );
  rt.regFunc(
    (_rt: JscppRt, _this: unknown, ...args: JscppVal[]) => {
      const setObj = rt.defaultValue(setType, true);
      if (args.length === 2 && args[0].t?.type === 'class' && args[0].t.name === '__cf_iter') {
        const b = args[0].v as { __container: JscppVal; __idx: number };
        const e = args[1].v as { __idx: number };
        const src = (b.__container.v as { __items: JscppVal[] }).__items ?? [];
        for (let i = b.__idx; i < Math.min(e.__idx, src.length); i++) {
          insertOne(setObj, src[i]);
        }
      }
      return setObj;
    },
    'global',
    `__cf_make__${spec.canonicalName}`,
    ['?'],
    setType,
  );

  regOpAny(rt, setType, '=', (_rt: JscppRt, l: JscppVal, r: JscppVal) => {
    const src = (r.v as { __items: JscppVal[] }).__items ?? [];
    (l.v as { __items: JscppVal[] }).__items = src.map((x) => deepCloneJscppVal(rt, x));
    return l;
  });

  const insertMethod = (_rt: JscppRt, self: JscppVal, val: JscppVal) => {
    const res = insertOne(self, val);
    return makeIter(self, res.idx);
  };
  rt.regFunc(insertMethod, setType, 'insert', ['?'], iterType);
  rt.regFunc(insertMethod, setType, 'emplace', ['?'], iterType);

  rt.regFunc(
    (_rt: JscppRt, self: JscppVal, val: JscppVal) => {
      const items = (self.v as { __items: JscppVal[] }).__items;
      if (!multi) {
        return rt.val(rt.intTypeLiteral, findIndex(self, val) !== -1 ? 1 : 0);
      }
      const elemType = resolveTypeByName(rt, elemTypeName);
      const fp = keyFingerprint(rt, coerceToType(rt, elemType, val));
      let cnt = 0;
      for (const item of items) {
        if (keyFingerprint(rt, item) === fp) cnt++;
      }
      return rt.val(rt.intTypeLiteral, cnt);
    },
    setType,
    'count',
    ['?'],
    rt.intTypeLiteral,
  );

  rt.regFunc(
    (_rt: JscppRt, self: JscppVal, val: JscppVal) =>
      rt.val(rt.boolTypeLiteral, findIndex(self, val) !== -1 ? 1 : 0),
    setType,
    'contains',
    ['?'],
    rt.boolTypeLiteral,
  );

  rt.regFunc(
    (_rt: JscppRt, self: JscppVal, val: JscppVal) => {
      const items = (self.v as { __items: JscppVal[] }).__items;
      const idx = findIndex(self, val);
      return makeIter(self, idx === -1 ? items.length : idx);
    },
    setType,
    'find',
    ['?'],
    iterType,
  );

  rt.regFunc(
    (_rt: JscppRt, self: JscppVal, target: JscppVal) => {
      const items = (self.v as { __items: JscppVal[] }).__items;
      if (target.t?.type === 'class' && target.t.name === '__cf_iter') {
        const idx = (target.v as { __idx: number }).__idx;
        if (idx >= 0 && idx < items.length) items.splice(idx, 1);
        return makeIter(self, idx);
      }
      const elemType = resolveTypeByName(rt, elemTypeName);
      const fp = keyFingerprint(rt, coerceToType(rt, elemType, target));
      let removed = 0;
      for (let i = items.length - 1; i >= 0; i--) {
        if (keyFingerprint(rt, items[i]) === fp) {
          items.splice(i, 1);
          removed++;
        }
      }
      return rt.val(rt.intTypeLiteral, removed);
    },
    setType,
    'erase',
    ['?'],
    rt.intTypeLiteral,
  );

  rt.regFunc(
    (_rt: JscppRt, self: JscppVal, val: JscppVal) => {
      const items = (self.v as { __items: JscppVal[] }).__items;
      const elemType = resolveTypeByName(rt, elemTypeName);
      const target = coerceToType(rt, elemType, val);
      let lo = 0;
      let hi = items.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (cmpOrdered(items[mid], target) < 0) lo = mid + 1;
        else hi = mid;
      }
      return makeIter(self, lo);
    },
    setType,
    'lower_bound',
    ['?'],
    iterType,
  );

  rt.regFunc(
    (_rt: JscppRt, self: JscppVal, val: JscppVal) => {
      const items = (self.v as { __items: JscppVal[] }).__items;
      const elemType = resolveTypeByName(rt, elemTypeName);
      const target = coerceToType(rt, elemType, val);
      let lo = 0;
      let hi = items.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (cmpOrdered(items[mid], target) <= 0) lo = mid + 1;
        else hi = mid;
      }
      return makeIter(self, lo);
    },
    setType,
    'upper_bound',
    ['?'],
    iterType,
  );

  rt.regFunc(
    (_rt: JscppRt, self: JscppVal) =>
      rt.val(rt.intTypeLiteral, (self.v as { __items: JscppVal[] }).__items.length),
    setType,
    'size',
    [],
    rt.intTypeLiteral,
  );
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal) =>
      rt.val(rt.boolTypeLiteral, (self.v as { __items: JscppVal[] }).__items.length === 0 ? 1 : 0),
    setType,
    'empty',
    [],
    rt.boolTypeLiteral,
  );
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal) => {
      (self.v as { __items: JscppVal[] }).__items = [];
    },
    setType,
    'clear',
    [],
    rt.voidTypeLiteral,
  );
  rt.regFunc((_rt: JscppRt, self: JscppVal) => makeIter(self, 0, 1), setType, 'begin', [], iterType);
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal) =>
      makeIter(self, (self.v as { __items: JscppVal[] }).__items.length, 1),
    setType,
    'end',
    [],
    iterType,
  );
  rt.regFunc((_rt: JscppRt, self: JscppVal) => makeIter(self, 0, 1), setType, 'cbegin', [], iterType);
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal) =>
      makeIter(self, (self.v as { __items: JscppVal[] }).__items.length, 1),
    setType,
    'cend',
    [],
    iterType,
  );
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal) =>
      makeIter(self, (self.v as { __items: JscppVal[] }).__items.length - 1, -1),
    setType,
    'rbegin',
    [],
    iterType,
  );
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal) => makeIter(self, -1, -1),
    setType,
    'rend',
    [],
    iterType,
  );

  registerAddressOfOperator(rt, setType, regOpAny);
  return setType;
}

function registerMapSpec(rt: JscppRt, spec: StlTypeSpec, iterType: JscppType): JscppType {
  const sig = `[${spec.canonicalName}]`;
  if (sig in rt.types) return { type: 'class', name: spec.canonicalName };

  const keyTypeName = spec.keyType ?? 'int';
  const valTypeName = spec.valType ?? 'int';
  const entryPairName = `__cf_pair__${sanitizeTypeTag(keyTypeName)}__${sanitizeTypeTag(valTypeName)}`;
  registerPairSpec(rt, {
    canonicalName: entryPairName,
    displayName: `pair<${keyTypeName}, ${valTypeName}>`,
    kind: 'pair',
    keyType: keyTypeName,
    valType: valTypeName,
  });

  const isMulti = spec.kind === 'multimap';
  const ordered = spec.kind === 'map' || isMulti;
  const descOrder = Boolean(spec.minHeap);
  const cmpKey = (a: JscppVal, b: JscppVal) =>
    descOrder ? -compareJscppValues(rt, a, b) : compareJscppValues(rt, a, b);
  const mapType = rt.newClass(spec.canonicalName, []);
  rt.types[rt.getTypeSignature(mapType)] = {
    father: 'object',
    handlers: {},
    cConstructor(_rt: JscppRt, _this: JscppVal) {
      _this.v = {
        __cfKind: spec.kind,
        __keyTypeName: keyTypeName,
        __valTypeName: valTypeName,
        __entryPairTypeName: entryPairName,
        __ordered: ordered,
        __descOrder: descOrder,
        __mapEntries: [] as Array<{ key: JscppVal; val: JscppVal }>,
        members: {},
      };
    },
  };

  const makeIter = (mapObj: JscppVal, idx: number, dir: 1 | -1 = 1) =>
    rt.val(
      iterType,
      { __cfKind: 'iter', __kind: 'map', __container: mapObj, __idx: idx, __dir: dir, members: {} },
      false,
    );

  const findEntryIdx = (mapObj: JscppVal, rawKey: JscppVal): number => {
    const keyType = resolveTypeByName(rt, keyTypeName);
    const k = coerceToType(rt, keyType, rawKey);
    const fp = keyFingerprint(rt, k);
    const entries = (mapObj.v as { __mapEntries: Array<{ key: JscppVal; val: JscppVal }> })
      .__mapEntries;
    for (let i = 0; i < entries.length; i++) {
      if (keyFingerprint(rt, entries[i].key) === fp) return i;
    }
    return -1;
  };

  const findBoundIdx = (mapObj: JscppVal, rawKey: JscppVal, upper: boolean): number => {
    const keyType = resolveTypeByName(rt, keyTypeName);
    const k = coerceToType(rt, keyType, rawKey);
    const entries = (mapObj.v as { __mapEntries: Array<{ key: JscppVal; val: JscppVal }> })
      .__mapEntries;
    let lo = 0;
    let hi = entries.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const c = cmpKey(entries[mid].key, k);
      if (upper ? c <= 0 : c < 0) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };

  const insertEntry = (
    mapObj: JscppVal,
    rawKey: JscppVal,
    rawVal?: JscppVal,
    allowDuplicate = false,
  ): number => {
    const keyType = resolveTypeByName(rt, keyTypeName);
    const valType = resolveTypeByName(rt, valTypeName);
    const k = coerceToType(rt, keyType, rawKey);
    const v = rawVal ? coerceToType(rt, valType, rawVal) : makeZeroDefaultValue(rt, valType);
    const entries = (mapObj.v as { __mapEntries: Array<{ key: JscppVal; val: JscppVal }> })
      .__mapEntries;
    if (!allowDuplicate) {
      const existing = findEntryIdx(mapObj, k);
      if (existing !== -1) return existing;
    }
    if (ordered) {
      let lo = 0;
      let hi = entries.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        const c = cmpKey(entries[mid].key, k);
        if (allowDuplicate ? c <= 0 : c < 0) lo = mid + 1;
        else hi = mid;
      }
      entries.splice(lo, 0, { key: k, val: v });
      return lo;
    }
    entries.push({ key: k, val: v });
    return entries.length - 1;
  };

  if (!isMulti) {
    regOpAny(rt, mapType, '[]', (_rt: JscppRt, self: JscppVal, rawKey: JscppVal) => {
      const idx = insertEntry(self, rawKey, undefined, false);
      return (self.v as { __mapEntries: Array<{ key: JscppVal; val: JscppVal }> }).__mapEntries[idx]
        .val;
    });
  }

  regOpAny(rt, mapType, '=', (_rt: JscppRt, l: JscppVal, r: JscppVal) => {
    const src =
      (r.v as { __mapEntries: Array<{ key: JscppVal; val: JscppVal }> }).__mapEntries ?? [];
    (l.v as { __mapEntries: Array<{ key: JscppVal; val: JscppVal }> }).__mapEntries = src.map(
      (e) => ({
        key: deepCloneJscppVal(rt, e.key),
        val: deepCloneJscppVal(rt, e.val),
      }),
    );
    return l;
  });

  const insertOrEmplace = (_rt: JscppRt, self: JscppVal, ...args: JscppVal[]) => {
    const pairVal = args[0];
    const bag = pairVal?.v as {
      __cfKind?: string;
      __items?: JscppVal[];
      members?: Record<string, JscppVal>;
    };
    let firstArg: JscppVal | undefined;
    let secondArg: JscppVal | undefined;
    if (args.length >= 2) {
      firstArg = args[0];
      secondArg = args[1];
    } else if (bag?.__cfKind === 'init_list' && Array.isArray(bag.__items)) {
      firstArg = bag.__items[0];
      secondArg = bag.__items[1];
    } else if (bag?.members) {
      firstArg = bag.members.first;
      secondArg = bag.members.second;
    }
    if (!firstArg) return makeIter(self, 0);
    const idx = insertEntry(self, firstArg, secondArg, isMulti);
    return makeIter(self, idx);
  };
  rt.regFunc(insertOrEmplace, mapType, 'insert', ['?'], iterType);
  rt.regFunc(insertOrEmplace, mapType, 'emplace', ['?'], iterType);
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal, rawKey: JscppVal) => {
      const keyType = resolveTypeByName(rt, keyTypeName);
      const fp = keyFingerprint(rt, coerceToType(rt, keyType, rawKey));
      const entries = (self.v as { __mapEntries: Array<{ key: JscppVal; val: JscppVal }> })
        .__mapEntries;
      let cnt = 0;
      for (const e of entries) {
        if (keyFingerprint(rt, e.key) === fp) cnt++;
      }
      return rt.val(rt.intTypeLiteral, cnt);
    },
    mapType,
    'count',
    ['?'],
    rt.intTypeLiteral,
  );
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal, rawKey: JscppVal) =>
      rt.val(rt.boolTypeLiteral, findEntryIdx(self, rawKey) !== -1 ? 1 : 0),
    mapType,
    'contains',
    ['?'],
    rt.boolTypeLiteral,
  );
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal, rawKey: JscppVal) => {
      const entries = (self.v as { __mapEntries: Array<{ key: JscppVal; val: JscppVal }> })
        .__mapEntries;
      const idx = findEntryIdx(self, rawKey);
      return makeIter(self, idx === -1 ? entries.length : idx);
    },
    mapType,
    'find',
    ['?'],
    iterType,
  );
  if (ordered) {
    rt.regFunc(
      (_rt: JscppRt, self: JscppVal, rawKey: JscppVal) =>
        makeIter(self, findBoundIdx(self, rawKey, false)),
      mapType,
      'lower_bound',
      ['?'],
      iterType,
    );
    rt.regFunc(
      (_rt: JscppRt, self: JscppVal, rawKey: JscppVal) =>
        makeIter(self, findBoundIdx(self, rawKey, true)),
      mapType,
      'upper_bound',
      ['?'],
      iterType,
    );
    const rangePairName = `__cf_pair__cf_iter__cf_iter`;
    registerPairSpec(rt, {
      canonicalName: rangePairName,
      displayName: 'pair<iterator, iterator>',
      kind: 'pair',
      keyType: '__cf_iter',
      valType: '__cf_iter',
    });
    const rangePairType: JscppType = { type: 'class', name: rangePairName };
    rt.regFunc(
      (_rt: JscppRt, self: JscppVal, rawKey: JscppVal) => {
        const lo = findBoundIdx(self, rawKey, false);
        const hi = findBoundIdx(self, rawKey, true);
        return rt.val(rangePairType, {
          __cfKind: 'pair',
          members: {
            first: makeIter(self, lo),
            second: makeIter(self, hi),
          },
        });
      },
      mapType,
      'equal_range',
      ['?'],
      rangePairType,
    );
  }
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal, target: JscppVal) => {
      const entries = (self.v as { __mapEntries: Array<{ key: JscppVal; val: JscppVal }> })
        .__mapEntries;
      if (target.t?.type === 'class' && target.t.name === '__cf_iter') {
        const idx = (target.v as { __idx: number }).__idx;
        if (idx >= 0 && idx < entries.length) entries.splice(idx, 1);
        return makeIter(self, idx);
      }
      const keyType = resolveTypeByName(rt, keyTypeName);
      const fp = keyFingerprint(rt, coerceToType(rt, keyType, target));
      let removed = 0;
      for (let i = entries.length - 1; i >= 0; i--) {
        if (keyFingerprint(rt, entries[i].key) === fp) {
          entries.splice(i, 1);
          removed++;
          if (!isMulti) break;
        }
      }
      return rt.val(rt.intTypeLiteral, removed);
    },
    mapType,
    'erase',
    ['?'],
    rt.intTypeLiteral,
  );
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal) =>
      rt.val(
        rt.intTypeLiteral,
        (self.v as { __mapEntries: Array<{ key: JscppVal; val: JscppVal }> }).__mapEntries.length,
      ),
    mapType,
    'size',
    [],
    rt.intTypeLiteral,
  );
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal) =>
      rt.val(
        rt.boolTypeLiteral,
        (self.v as { __mapEntries: Array<{ key: JscppVal; val: JscppVal }> }).__mapEntries
          .length === 0
          ? 1
          : 0,
      ),
    mapType,
    'empty',
    [],
    rt.boolTypeLiteral,
  );
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal) => {
      (self.v as { __mapEntries: Array<{ key: JscppVal; val: JscppVal }> }).__mapEntries = [];
    },
    mapType,
    'clear',
    [],
    rt.voidTypeLiteral,
  );
  rt.regFunc((_rt: JscppRt, self: JscppVal) => makeIter(self, 0, 1), mapType, 'begin', [], iterType);
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal) =>
      makeIter(
        self,
        (self.v as { __mapEntries: Array<{ key: JscppVal; val: JscppVal }> }).__mapEntries.length,
        1,
      ),
    mapType,
    'end',
    [],
    iterType,
  );
  rt.regFunc((_rt: JscppRt, self: JscppVal) => makeIter(self, 0, 1), mapType, 'cbegin', [], iterType);
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal) =>
      makeIter(
        self,
        (self.v as { __mapEntries: Array<{ key: JscppVal; val: JscppVal }> }).__mapEntries.length,
        1,
      ),
    mapType,
    'cend',
    [],
    iterType,
  );
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal) =>
      makeIter(
        self,
        (self.v as { __mapEntries: Array<{ key: JscppVal; val: JscppVal }> }).__mapEntries.length -
          1,
        -1,
      ),
    mapType,
    'rbegin',
    [],
    iterType,
  );
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal) => makeIter(self, -1, -1),
    mapType,
    'rend',
    [],
    iterType,
  );

  registerAddressOfOperator(rt, mapType, regOpAny);
  return mapType;
}

function registerAdapterSpec(rt: JscppRt, spec: StlTypeSpec): JscppType {
  const sig = `[${spec.canonicalName}]`;
  if (sig in rt.types) return { type: 'class', name: spec.canonicalName };

  const elemTypeName = spec.elemType ?? 'int';
  const clsType = rt.newClass(spec.canonicalName, []);
  rt.types[rt.getTypeSignature(clsType)] = {
    father: 'object',
    handlers: {},
    cConstructor(_rt: JscppRt, _this: JscppVal) {
      _this.v = {
        __cfKind: spec.kind,
        __elemTypeName: elemTypeName,
        __minHeap: Boolean(spec.minHeap),
        __items: [] as JscppVal[],
        members: {},
      };
    },
  };

  regOpAny(rt, clsType, '=', (_rt: JscppRt, l: JscppVal, r: JscppVal) => {
    const src = (r.v as { __items: JscppVal[] }).__items ?? [];
    (l.v as { __items: JscppVal[] }).__items = src.map((x) => deepCloneJscppVal(rt, x));
    return l;
  });

  const pushFn = (_rt: JscppRt, self: JscppVal, ...raws: JscppVal[]) => {
    const elemType = resolveTypeByName(rt, elemTypeName);
    const raw =
      raws.length > 1
        ? rt.val(
            { type: 'class', name: '__cf_init_list' },
            { __cfKind: 'init_list', __items: raws, members: {} },
            false,
          )
        : raws[0];
    if (!raw) return;
    const val = coerceToType(rt, elemType, raw);
    const items = (self.v as { __items: JscppVal[] }).__items;
    items.push(val);
    if (spec.kind === 'priority_queue') {
      const isMin = Boolean((self.v as { __minHeap?: boolean }).__minHeap);
      items.sort((a, b) => {
        const cmp = compareJscppValues(rt, a, b);
        return isMin ? -cmp : cmp;
      });
    }
  };
  rt.regFunc(pushFn, clsType, 'push', ['?'], rt.voidTypeLiteral);
  rt.regFunc(pushFn, clsType, 'emplace', ['?'], rt.voidTypeLiteral);

  rt.regFunc(
    (_rt: JscppRt, self: JscppVal) => {
      const items = (self.v as { __items: JscppVal[] }).__items;
      if (spec.kind === 'queue') items.shift();
      else items.pop();
    },
    clsType,
    'pop',
    [],
    rt.voidTypeLiteral,
  );

  if (spec.kind === 'queue') {
    rt.regFunc(
      (_rt: JscppRt, self: JscppVal) => {
        const items = (self.v as { __items: JscppVal[] }).__items;
        if (items.length === 0) rt.raiseException('front() on empty queue');
        return items[0];
      },
      clsType,
      'front',
      [],
      rt.voidTypeLiteral,
    );
    rt.regFunc(
      (_rt: JscppRt, self: JscppVal) => {
        const items = (self.v as { __items: JscppVal[] }).__items;
        if (items.length === 0) rt.raiseException('back() on empty queue');
        return items[items.length - 1];
      },
      clsType,
      'back',
      [],
      rt.voidTypeLiteral,
    );
  } else {
    rt.regFunc(
      (_rt: JscppRt, self: JscppVal) => {
        const items = (self.v as { __items: JscppVal[] }).__items;
        if (items.length === 0) rt.raiseException('top() on empty container');
        return items[items.length - 1];
      },
      clsType,
      'top',
      [],
      rt.voidTypeLiteral,
    );
  }

  rt.regFunc(
    (_rt: JscppRt, self: JscppVal) =>
      rt.val(rt.intTypeLiteral, (self.v as { __items: JscppVal[] }).__items.length),
    clsType,
    'size',
    [],
    rt.intTypeLiteral,
  );
  rt.regFunc(
    (_rt: JscppRt, self: JscppVal) =>
      rt.val(rt.boolTypeLiteral, (self.v as { __items: JscppVal[] }).__items.length === 0 ? 1 : 0),
    clsType,
    'empty',
    [],
    rt.boolTypeLiteral,
  );

  registerAddressOfOperator(rt, clsType, regOpAny);
  return clsType;
}

function resolveSliceForIterPair(
  rt: JscppRt,
  beginVal: JscppVal,
  endVal: JscppVal,
): {
  kind: 'array' | 'string' | 'c_array';
  start: number;
  end: number;
  reverseOrder?: boolean;
  container: JscppVal;
} | null {
  if (beginVal.t?.type === 'class' && beginVal.t.name === '__cf_iter') {
    const bSt = beginVal.v as {
      __kind: 'array' | 'string' | 'map';
      __container: JscppVal;
      __idx: number;
      __dir?: 1 | -1;
    };
    const eSt = endVal.v as { __idx: number };
    if ((bSt.__dir ?? 1) < 0) {
      const start = Math.max(0, eSt.__idx + 1);
      const end = Math.max(start, bSt.__idx + 1);
      return {
        kind: bSt.__kind === 'string' ? 'string' : 'array',
        start,
        end,
        reverseOrder: true,
        container: bSt.__container,
      };
    }
    return {
      kind: bSt.__kind === 'string' ? 'string' : 'array',
      start: Math.max(0, bSt.__idx),
      end: Math.max(0, eSt.__idx),
      container: bSt.__container,
    };
  }
  if (rt.isArrayType(beginVal) && rt.isArrayType(endVal)) {
    const bArr = beginVal.v as { target: JscppVal[]; position: number };
    const eArr = endVal.v as { target: JscppVal[]; position: number };
    if (bArr.target === eArr.target) {
      return {
        kind: 'c_array',
        start: Math.max(0, bArr.position),
        end: Math.min(bArr.target.length, Math.max(0, eArr.position)),
        container: beginVal,
      };
    }
  }
  return null;
}

function runJscppComparator(rt: JscppRt, comp: JscppVal, a: JscppVal, b: JscppVal): boolean {
  const fnObj = comp.v as {
    target?: (...args: unknown[]) => unknown;
    defineType?: JscppType | string;
    name?: string;
    bindThis?: JscppVal | null;
  };
  let fn: ((...args: unknown[]) => unknown) | undefined = fnObj?.target;
  if (typeof fn !== 'function' && fnObj?.name) {
    try {
      fn = rt.getCompatibleFunc(fnObj.defineType ?? 'global', fnObj.name, [a, b]) as (
        ...args: unknown[]
      ) => unknown;
    } catch {
      fn = undefined;
    }
  }
  if (typeof fn !== 'function') return compareJscppValues(rt, a, b) < 0;
  const out = fn(rt, fnObj.bindThis ?? null, a, b);
  if (out && typeof (out as { next?: unknown }).next === 'function') {
    const gen = out as Generator<unknown, JscppVal | undefined, unknown>;
    let step = gen.next();
    let guard = 0;
    while (!step.done && guard < 10000) {
      step = gen.next();
      guard++;
    }
    return Boolean((step.value as JscppVal | undefined)?.v);
  }
  return Boolean((out as JscppVal | undefined)?.v);
}

function registerGlobalStlHelpers(rt: JscppRt, strType: JscppType, iterType: JscppType): void {
  const gVars = rt.scope[0].variables;
  const defGlobalConst = (name: string, type: JscppType, val: number | bigint) => {
    if (!(name in gVars)) {
      rt.defVar(name, type, rt.val(type, val));
    }
  };
  defGlobalConst('INT_MAX', rt.intTypeLiteral, 2147483647);
  defGlobalConst('INT_MIN', rt.intTypeLiteral, -2147483648);
  defGlobalConst('UINT_MAX', rt.unsignedintTypeLiteral, 4294967295);
  defGlobalConst('LLONG_MAX', rt.primitiveType('long long'), I64_MAX);
  defGlobalConst('LLONG_MIN', rt.primitiveType('long long'), I64_MIN);
  defGlobalConst('ULLONG_MAX', rt.primitiveType('unsigned long long'), U64_MAX);
  defGlobalConst('EOF', rt.intTypeLiteral, -1);

  const compMarkerType = rt.newClass('__cf_comp_marker', []);
  rt.types[rt.getTypeSignature(compMarkerType)].father = 'object';

  if (!('__cf_greater' in gVars)) {
    rt.regFunc(
      () => rt.val(compMarkerType, { __dir: 'desc', members: {} }, false),
      'global',
      '__cf_greater',
      ['?'],
      compMarkerType,
    );
  }
  if (!('__cf_less' in gVars)) {
    rt.regFunc(
      () => rt.val(compMarkerType, { __dir: 'asc', members: {} }, false),
      'global',
      '__cf_less',
      ['?'],
      compMarkerType,
    );
  }

  // Range-based for helpers
  if (!('__cf_len' in gVars)) {
    rt.regFunc(
      (_rt: JscppRt, _this: unknown, container: JscppVal) => {
        if (rt.isArrayType(container)) {
          return rt.val(
            rt.intTypeLiteral,
            (container.v as { target: JscppVal[]; position: number }).target.length -
              (container.v as { position: number }).position,
          );
        }
        const v = container.v as {
          __cfKind?: string;
          __str?: string;
          __items?: JscppVal[];
          __mapEntries?: unknown[];
        };
        if (v?.__cfKind === 'string') return rt.val(rt.intTypeLiteral, String(v.__str ?? '').length);
        if (Array.isArray(v?.__mapEntries)) return rt.val(rt.intTypeLiteral, v.__mapEntries.length);
        if (Array.isArray(v?.__items)) return rt.val(rt.intTypeLiteral, v.__items.length);
        return rt.val(rt.intTypeLiteral, 0);
      },
      'global',
      '__cf_len',
      ['?'],
      rt.intTypeLiteral,
    );
  }

  if (!('__cf_at' in gVars)) {
    rt.regFunc(
      (_rt: JscppRt, _this: unknown, container: JscppVal, idxVal: JscppVal) => {
        const idx = Number(idxVal.v);
        if (rt.isArrayType(container)) {
          const arr = container.v as { target: JscppVal[]; position: number };
          return arr.target[arr.position + idx];
        }
        const v = container.v as {
          __cfKind?: string;
          __str?: string;
          __items?: JscppVal[];
          __mapEntries?: Array<{ key: JscppVal; val: JscppVal }>;
          __entryPairTypeName?: string;
        };
        if (v?.__cfKind === 'string') {
          return makeStringCharRef(rt, container, idx);
        }
        if (Array.isArray(v?.__mapEntries)) {
          const entry = v.__mapEntries[idx];
          const pairType = rt.simpleType(v.__entryPairTypeName ?? 'int');
          return rt.val(
            pairType,
            {
              __cfKind: 'pair',
              members: { first: entry.key, second: entry.val },
            },
            true,
          );
        }
        if (Array.isArray(v?.__items)) {
          return v.__items[idx];
        }
        return rt.val(rt.intTypeLiteral, 0);
      },
      'global',
      '__cf_at',
      ['?'],
      rt.voidTypeLiteral,
    );
  }

  // make_pair
  if (!('make_pair' in gVars)) {
    rt.regFunc(
      (_rt: JscppRt, _this: unknown, a: JscppVal, b: JscppVal) => {
        const tagOf = (val: JscppVal) => {
          if (val.t?.type === 'class') return val.t.name ?? 'int';
          if (rt.isStringType(val)) return '__cf_string';
          return val.t?.name ?? 'int';
        };
        const kTag = tagOf(a);
        const vTag = tagOf(b);
        const spec: StlTypeSpec = {
          canonicalName: `__cf_pair__${sanitizeTypeTag(kTag)}__${sanitizeTypeTag(vTag)}`,
          displayName: `pair<${kTag}, ${vTag}>`,
          kind: 'pair',
          keyType: kTag,
          valType: vTag,
        };
        const pairType = registerPairSpec(rt, spec);
        const p = rt.defaultValue(pairType, true);
        const members = (p.v as { members: Record<string, JscppVal> }).members;
        members.first = kTag === '__cf_string' ? makeStringVal(rt, extractJsString(rt, a)) : deepCloneJscppVal(rt, a);
        members.second = vTag === '__cf_string' ? makeStringVal(rt, extractJsString(rt, b)) : deepCloneJscppVal(rt, b);
        return p;
      },
      'global',
      'make_pair',
      ['?'],
      rt.voidTypeLiteral,
    );
  }

  if (!('min' in gVars)) {
    rt.regFunc(
      (_rt: JscppRt, _this: unknown, a: JscppVal, b: JscppVal) =>
        compareJscppValues(rt, a, b) <= 0 ? a : b,
      'global',
      'min',
      ['?'],
      rt.voidTypeLiteral,
    );
  }

  if (!('max' in gVars)) {
    rt.regFunc(
      (_rt: JscppRt, _this: unknown, a: JscppVal, b: JscppVal) =>
        compareJscppValues(rt, a, b) >= 0 ? a : b,
      'global',
      'max',
      ['?'],
      rt.voidTypeLiteral,
    );
  }

  if (!('swap' in gVars)) {
    rt.regFunc(
      (_rt: JscppRt, _this: unknown, a: JscppVal, b: JscppVal) => {
        const tmpV = a.v;
        a.v = b.v;
        b.v = tmpV;
      },
      'global',
      'swap',
      ['?'],
      rt.voidTypeLiteral,
    );
  }

  if (!('sort' in gVars)) {
    rt.regFunc(
      (_rt: JscppRt, _this: unknown, beginVal: JscppVal, endVal: JscppVal, comp?: JscppVal) => {
        const sliceInfo = resolveSliceForIterPair(rt, beginVal, endVal);
        if (!sliceInfo) return;
        const { kind, start, end, reverseOrder, container } = sliceInfo;
        const isDescMarker =
          Boolean(reverseOrder) ||
          (comp?.t?.type === 'class' &&
            comp.t.name === '__cf_comp_marker' &&
            (comp.v as { __dir?: string }).__dir === 'desc');
        const isCustomFn =
          comp && (rt.isFunctionType(comp.t) || rt.isFunctionPointerType(comp.t));

        if (kind === 'string') {
          const s = String((container.v as { __str?: string }).__str ?? '');
          const chars = s.slice(start, end).split('');
          chars.sort((a, b) => (isDescMarker ? (b < a ? -1 : b > a ? 1 : 0) : a < b ? -1 : a > b ? 1 : 0));
          (container.v as { __str: string }).__str =
            s.slice(0, start) + chars.join('') + s.slice(end);
          return;
        }

        const arr =
          kind === 'c_array'
            ? (container.v as { target: JscppVal[] }).target
            : (container.v as { __items: JscppVal[] }).__items;
        const sub = arr.slice(start, end);
        sub.sort((a, b) => {
          if (isCustomFn && comp) {
            const cmp = runJscppComparator(rt, comp, a, b) ? -1 : runJscppComparator(rt, comp, b, a) ? 1 : 0;
            return reverseOrder ? -cmp : cmp;
          }
          const cmp = compareJscppValues(rt, a, b);
          return isDescMarker ? -cmp : cmp;
        });
        for (let k = 0; k < sub.length; k++) {
          arr[start + k] = sub[k];
        }
      },
      'global',
      'sort',
      ['?'],
      rt.voidTypeLiteral,
    );
  }

  if (!('reverse' in gVars)) {
    rt.regFunc(
      (_rt: JscppRt, _this: unknown, beginVal: JscppVal, endVal: JscppVal) => {
        const sliceInfo = resolveSliceForIterPair(rt, beginVal, endVal);
        if (!sliceInfo) return;
        const { kind, start, end, container } = sliceInfo;
        if (kind === 'string') {
          const s = String((container.v as { __str?: string }).__str ?? '');
          const rev = s.slice(start, end).split('').reverse().join('');
          (container.v as { __str: string }).__str = s.slice(0, start) + rev + s.slice(end);
          return;
        }
        const arr =
          kind === 'c_array'
            ? (container.v as { target: JscppVal[] }).target
            : (container.v as { __items: JscppVal[] }).__items;
        let l = start;
        let r = end - 1;
        while (l < r) {
          const tmp = arr[l];
          arr[l] = arr[r];
          arr[r] = tmp;
          l++;
          r--;
        }
      },
      'global',
      'reverse',
      ['?'],
      rt.voidTypeLiteral,
    );
  }

  if (!('fill' in gVars)) {
    rt.regFunc(
      (_rt: JscppRt, _this: unknown, beginVal: JscppVal, endVal: JscppVal, fillVal: JscppVal) => {
        const sliceInfo = resolveSliceForIterPair(rt, beginVal, endVal);
        if (!sliceInfo) return;
        const { kind, start, end, container } = sliceInfo;
        if (kind === 'string') {
          const s = String((container.v as { __str?: string }).__str ?? '');
          const ch = String.fromCharCode(Number(fillVal.v));
          (container.v as { __str: string }).__str =
            s.slice(0, start) + ch.repeat(Math.max(0, end - start)) + s.slice(end);
          return;
        }
        const arr =
          kind === 'c_array'
            ? (container.v as { target: JscppVal[] }).target
            : (container.v as { __items: JscppVal[] }).__items;
        for (let k = start; k < end; k++) {
          arr[k] = arr[k] ? coerceToType(rt, arr[k].t, fillVal) : deepCloneJscppVal(rt, fillVal);
        }
      },
      'global',
      'fill',
      ['?'],
      rt.voidTypeLiteral,
    );
  }

  if (!('find' in gVars)) {
    rt.regFunc(
      (_rt: JscppRt, _this: unknown, beginVal: JscppVal, endVal: JscppVal, target: JscppVal) => {
        const sliceInfo = resolveSliceForIterPair(rt, beginVal, endVal);
        if (!sliceInfo) return endVal;
        const { kind, start, end, container } = sliceInfo;
        if (kind === 'string') {
          const s = String((container.v as { __str?: string }).__str ?? '');
          const targetCode = Number(target.v);
          for (let k = start; k < end; k++) {
            if (s.charCodeAt(k) === targetCode) {
              return rt.val(
                iterType,
                { __cfKind: 'iter', __kind: 'string', __container: container, __idx: k, members: {} },
                false,
              );
            }
          }
          return endVal;
        }
        const arr =
          kind === 'c_array'
            ? (container.v as { target: JscppVal[] }).target
            : (container.v as { __items: JscppVal[] }).__items;
        for (let k = start; k < end; k++) {
          if (compareJscppValues(rt, arr[k], target) === 0) {
            if (kind === 'c_array') {
              return rt.val(beginVal.t, { target: arr, position: k }, false);
            }
            return rt.val(
              iterType,
              { __cfKind: 'iter', __kind: 'array', __container: container, __idx: k, members: {} },
              false,
            );
          }
        }
        return endVal;
      },
      'global',
      'find',
      ['?'],
      iterType,
    );
  }

  if (!('count' in gVars)) {
    rt.regFunc(
      (_rt: JscppRt, _this: unknown, beginVal: JscppVal, endVal: JscppVal, target: JscppVal) => {
        const sliceInfo = resolveSliceForIterPair(rt, beginVal, endVal);
        if (!sliceInfo) return rt.val(rt.intTypeLiteral, 0);
        const { kind, start, end, container } = sliceInfo;
        let cnt = 0;
        if (kind === 'string') {
          const s = String((container.v as { __str?: string }).__str ?? '');
          const code = Number(target.v);
          for (let k = start; k < end; k++) {
            if (s.charCodeAt(k) === code) cnt++;
          }
          return rt.val(rt.intTypeLiteral, cnt);
        }
        const arr =
          kind === 'c_array'
            ? (container.v as { target: JscppVal[] }).target
            : (container.v as { __items: JscppVal[] }).__items;
        for (let k = start; k < end; k++) {
          if (compareJscppValues(rt, arr[k], target) === 0) cnt++;
        }
        return rt.val(rt.intTypeLiteral, cnt);
      },
      'global',
      'count',
      ['?'],
      rt.intTypeLiteral,
    );
  }

  const makeBoundFn = (isUpper: boolean) =>
    (_rt: JscppRt, _this: unknown, beginVal: JscppVal, endVal: JscppVal, target: JscppVal) => {
      const sliceInfo = resolveSliceForIterPair(rt, beginVal, endVal);
      if (!sliceInfo) return endVal;
      const { kind, start, end, container } = sliceInfo;
      const arr =
        kind === 'c_array'
          ? (container.v as { target: JscppVal[] }).target
          : (container.v as { __items: JscppVal[] }).__items;
      let lo = start;
      let hi = end;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        const cmp = compareJscppValues(rt, arr[mid], target);
        if (isUpper ? cmp <= 0 : cmp < 0) lo = mid + 1;
        else hi = mid;
      }
      if (kind === 'c_array') {
        return rt.val(beginVal.t, { target: arr, position: lo }, false);
      }
      return rt.val(
        iterType,
        { __cfKind: 'iter', __kind: 'array', __container: container, __idx: lo, members: {} },
        false,
      );
    };

  if (!('lower_bound' in gVars)) {
    rt.regFunc(makeBoundFn(false), 'global', 'lower_bound', ['?'], iterType);
  }
  if (!('upper_bound' in gVars)) {
    rt.regFunc(makeBoundFn(true), 'global', 'upper_bound', ['?'], iterType);
  }
  if (!('binary_search' in gVars)) {
    rt.regFunc(
      (_rt: JscppRt, _this: unknown, beginVal: JscppVal, endVal: JscppVal, target: JscppVal) => {
        const sliceInfo = resolveSliceForIterPair(rt, beginVal, endVal);
        if (!sliceInfo) return rt.val(rt.boolTypeLiteral, 0);
        const { kind, start, end, container } = sliceInfo;
        const arr =
          kind === 'c_array'
            ? (container.v as { target: JscppVal[] }).target
            : (container.v as { __items: JscppVal[] }).__items;
        let lo = start;
        let hi = end;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          const cmp = compareJscppValues(rt, arr[mid], target);
          if (cmp < 0) lo = mid + 1;
          else hi = mid;
        }
        return rt.val(
          rt.boolTypeLiteral,
          lo < end && compareJscppValues(rt, arr[lo], target) === 0 ? 1 : 0,
        );
      },
      'global',
      'binary_search',
      ['?'],
      rt.boolTypeLiteral,
    );
  }

  const makeExtremumFn = (isMax: boolean) =>
    (_rt: JscppRt, _this: unknown, beginVal: JscppVal, endVal: JscppVal) => {
      const sliceInfo = resolveSliceForIterPair(rt, beginVal, endVal);
      if (!sliceInfo || sliceInfo.start >= sliceInfo.end) return endVal;
      const { kind, start, end, container } = sliceInfo;
      const arr =
        kind === 'c_array'
          ? (container.v as { target: JscppVal[] }).target
          : (container.v as { __items: JscppVal[] }).__items;
      let best = start;
      for (let k = start + 1; k < end; k++) {
        const cmp = compareJscppValues(rt, arr[k], arr[best]);
        if (isMax ? cmp > 0 : cmp < 0) best = k;
      }
      if (kind === 'c_array') {
        return rt.val(beginVal.t, { target: arr, position: best }, false);
      }
      return rt.val(
        iterType,
        { __cfKind: 'iter', __kind: 'array', __container: container, __idx: best, members: {} },
        false,
      );
    };
  if (!('min_element' in gVars)) {
    rt.regFunc(makeExtremumFn(false), 'global', 'min_element', ['?'], iterType);
  }
  if (!('max_element' in gVars)) {
    rt.regFunc(makeExtremumFn(true), 'global', 'max_element', ['?'], iterType);
  }
  if (!('unique' in gVars)) {
    rt.regFunc(
      (_rt: JscppRt, _this: unknown, beginVal: JscppVal, endVal: JscppVal) => {
        const sliceInfo = resolveSliceForIterPair(rt, beginVal, endVal);
        if (!sliceInfo || sliceInfo.start >= sliceInfo.end) return endVal;
        const { kind, start, end, container } = sliceInfo;
        const arr =
          kind === 'c_array'
            ? (container.v as { target: JscppVal[] }).target
            : (container.v as { __items: JscppVal[] }).__items;
        let write = start + 1;
        for (let read = start + 1; read < end; read++) {
          if (compareJscppValues(rt, arr[read], arr[write - 1]) !== 0) {
            arr[write] = deepCloneJscppVal(rt, arr[read]);
            write++;
          }
        }
        if (kind === 'c_array') {
          return rt.val(beginVal.t, { target: arr, position: write }, false);
        }
        return rt.val(
          iterType,
          { __cfKind: 'iter', __kind: 'array', __container: container, __idx: write, members: {} },
          false,
        );
      },
      'global',
      'unique',
      ['?'],
      iterType,
    );
  }

  if (!('accumulate' in gVars)) {
    rt.regFunc(
      (_rt: JscppRt, _this: unknown, beginVal: JscppVal, endVal: JscppVal, initVal: JscppVal) => {
        const sliceInfo = resolveSliceForIterPair(rt, beginVal, endVal);
        if (!sliceInfo) return initVal;
        const { kind, start, end, container } = sliceInfo;
        const arr =
          kind === 'c_array'
            ? (container.v as { target: JscppVal[] }).target
            : (container.v as { __items: JscppVal[] }).__items;
        if (is64BitType(initVal.t)) {
          let acc = toBigIntExact(initVal.v);
          for (let k = start; k < end; k++) {
            acc = wrap64(initVal.t, acc + toBigIntExact(arr[k].v));
          }
          return rt.val(initVal.t, acc);
        }
        let acc = Number(initVal.v);
        for (let k = start; k < end; k++) {
          acc += Number(arr[k].v);
        }
        return rt.val(initVal.t, acc);
      },
      'global',
      'accumulate',
      ['?'],
      rt.voidTypeLiteral,
    );
  }

  const gcdImpl = (_rt: JscppRt, _this: unknown, a: JscppVal, b: JscppVal) => {
    if (is64BitType(a.t) || is64BitType(b.t)) {
      let x = toBigIntExact(a.v);
      let y = toBigIntExact(b.v);
      if (x < 0n) x = -x;
      if (y < 0n) y = -y;
      while (y !== 0n) {
        const t = x % y;
        x = y;
        y = t;
      }
      const resType =
        is64BitUnsignedName(a.t.name) || is64BitUnsignedName(b.t.name)
          ? rt.primitiveType('unsigned long long')
          : rt.primitiveType('long long');
      return rt.val(resType, x);
    }
    let x = Math.abs(Math.trunc(Number(a.v)));
    let y = Math.abs(Math.trunc(Number(b.v)));
    while (y !== 0) {
      const t = x % y;
      x = y;
      y = t;
    }
    return rt.val(a.t, x);
  };
  if (!('gcd' in gVars)) rt.regFunc(gcdImpl, 'global', 'gcd', ['?'], rt.voidTypeLiteral);
  if (!('__gcd' in gVars)) rt.regFunc(gcdImpl, 'global', '__gcd', ['?'], rt.voidTypeLiteral);
  if (!('lcm' in gVars)) {
    rt.regFunc(
      (_rt: JscppRt, _this: unknown, a: JscppVal, b: JscppVal) => {
        if (is64BitType(a.t) || is64BitType(b.t)) {
          let x = toBigIntExact(a.v);
          let y = toBigIntExact(b.v);
          if (x < 0n) x = -x;
          if (y < 0n) y = -y;
          const resType =
            is64BitUnsignedName(a.t.name) || is64BitUnsignedName(b.t.name)
              ? rt.primitiveType('unsigned long long')
              : rt.primitiveType('long long');
          if (x === 0n || y === 0n) return rt.val(resType, 0n);
          const ax = x;
          const ay = y;
          while (y !== 0n) {
            const t = x % y;
            x = y;
            y = t;
          }
          return rt.val(resType, (ax / x) * ay);
        }
        let x = Math.abs(Math.trunc(Number(a.v)));
        let y = Math.abs(Math.trunc(Number(b.v)));
        if (x === 0 || y === 0) return rt.val(a.t, 0);
        const ax = x;
        const ay = y;
        while (y !== 0) {
          const t = x % y;
          x = y;
          y = t;
        }
        return rt.val(a.t, (ax / x) * ay);
      },
      'global',
      'lcm',
      ['?'],
      rt.voidTypeLiteral,
    );
  }

  if (!('to_string' in gVars)) {
    rt.regFunc(
      (_rt: JscppRt, _this: unknown, val: JscppVal) => {
        if (rt.isPrimitiveType(val) && rt.isBoolType(val.t)) {
          return makeStringVal(rt, val.v ? '1' : '0');
        }
        return makeStringVal(rt, String(val.v));
      },
      'global',
      'to_string',
      ['?'],
      strType,
    );
  }

  const makeStoi = (t: JscppType, isFloat: boolean) =>
    (_rt: JscppRt, _this: unknown, s: JscppVal, _pos?: JscppVal, baseVal?: JscppVal) => {
      const str = extractJsString(rt, s).trim();
      if (!isFloat && is64BitType(t)) {
        const base = baseVal !== undefined ? Number(baseVal.v) || 10 : 10;
        try {
          return rt.val(t, parseBigIntPrefix(str, base));
        } catch {
          rt.raiseException(`invalid_argument: stoll("${str}")`);
        }
      }
      const parsed = isFloat ? Number.parseFloat(str) : Number.parseInt(str, 10);
      if (Number.isNaN(parsed)) rt.raiseException(`invalid_argument: stoi("${str}")`);
      return rt.val(t, parsed);
    };
  if (!('stoi' in gVars)) rt.regFunc(makeStoi(rt.intTypeLiteral, false), 'global', 'stoi', ['?'], rt.intTypeLiteral);
  if (!('stol' in gVars)) rt.regFunc(makeStoi(rt.longTypeLiteral, false), 'global', 'stol', ['?'], rt.longTypeLiteral);
  if (!('stoll' in gVars)) rt.regFunc(makeStoi(rt.primitiveType('long long'), false), 'global', 'stoll', ['?'], rt.primitiveType('long long'));
  if (!('stoull' in gVars)) rt.regFunc(makeStoi(rt.primitiveType('unsigned long long'), false), 'global', 'stoull', ['?'], rt.primitiveType('unsigned long long'));
  if (!('stod' in gVars)) rt.regFunc(makeStoi(rt.doubleTypeLiteral, true), 'global', 'stod', ['?'], rt.doubleTypeLiteral);
  if (!('stof' in gVars)) rt.regFunc(makeStoi(rt.floatTypeLiteral, true), 'global', 'stof', ['?'], rt.floatTypeLiteral);

  // Competitive-programming bit manipulation builtins
  const toUnsignedBits = (val: JscppVal, bits: 32 | 64): bigint => {
    const bi = typeof val.v === 'bigint' ? val.v : BigInt(Math.trunc(Number(val.v)));
    return bits === 64 ? BigInt.asUintN(64, bi) : BigInt.asUintN(32, bi);
  };
  const popcountBig = (x: bigint): number => {
    let v = x;
    let c = 0;
    while (v !== 0n) {
      v &= v - 1n;
      c++;
    }
    return c;
  };
  const clzBig = (x: bigint, bits: 32 | 64): number => {
    if (x === 0n) return bits;
    let lead = 0;
    for (let i = bits - 1; i >= 0; i--) {
      if ((x >> BigInt(i)) & 1n) break;
      lead++;
    }
    return lead;
  };
  const ctzBig = (x: bigint, bits: 32 | 64): number => {
    if (x === 0n) return bits;
    let trail = 0;
    let v = x;
    while ((v & 1n) === 0n) {
      v >>= 1n;
      trail++;
    }
    return trail;
  };

  if (!('__builtin_popcount' in gVars)) {
    rt.regFunc((_rt: JscppRt, _this: unknown, x: JscppVal) => rt.val(rt.intTypeLiteral, popcountBig(toUnsignedBits(x, 32))), 'global', '__builtin_popcount', ['?'], rt.intTypeLiteral);
  }
  if (!('__builtin_popcountl' in gVars)) {
    rt.regFunc((_rt: JscppRt, _this: unknown, x: JscppVal) => rt.val(rt.intTypeLiteral, popcountBig(toUnsignedBits(x, 64))), 'global', '__builtin_popcountl', ['?'], rt.intTypeLiteral);
  }
  if (!('__builtin_popcountll' in gVars)) {
    rt.regFunc((_rt: JscppRt, _this: unknown, x: JscppVal) => rt.val(rt.intTypeLiteral, popcountBig(toUnsignedBits(x, 64))), 'global', '__builtin_popcountll', ['?'], rt.intTypeLiteral);
  }
  if (!('__builtin_clz' in gVars)) {
    rt.regFunc((_rt: JscppRt, _this: unknown, x: JscppVal) => rt.val(rt.intTypeLiteral, clzBig(toUnsignedBits(x, 32), 32)), 'global', '__builtin_clz', ['?'], rt.intTypeLiteral);
  }
  if (!('__builtin_clzll' in gVars)) {
    rt.regFunc((_rt: JscppRt, _this: unknown, x: JscppVal) => rt.val(rt.intTypeLiteral, clzBig(toUnsignedBits(x, 64), 64)), 'global', '__builtin_clzll', ['?'], rt.intTypeLiteral);
  }
  if (!('__builtin_ctz' in gVars)) {
    rt.regFunc((_rt: JscppRt, _this: unknown, x: JscppVal) => rt.val(rt.intTypeLiteral, ctzBig(toUnsignedBits(x, 32), 32)), 'global', '__builtin_ctz', ['?'], rt.intTypeLiteral);
  }
  if (!('__builtin_ctzll' in gVars)) {
    rt.regFunc((_rt: JscppRt, _this: unknown, x: JscppVal) => rt.val(rt.intTypeLiteral, ctzBig(toUnsignedBits(x, 64), 64)), 'global', '__builtin_ctzll', ['?'], rt.intTypeLiteral);
  }
  if (!('__builtin_parity' in gVars)) {
    rt.regFunc((_rt: JscppRt, _this: unknown, x: JscppVal) => rt.val(rt.intTypeLiteral, popcountBig(toUnsignedBits(x, 32)) & 1), 'global', '__builtin_parity', ['?'], rt.intTypeLiteral);
  }
  if (!('__builtin_parityll' in gVars)) {
    rt.regFunc((_rt: JscppRt, _this: unknown, x: JscppVal) => rt.val(rt.intTypeLiteral, popcountBig(toUnsignedBits(x, 64)) & 1), 'global', '__builtin_parityll', ['?'], rt.intTypeLiteral);
  }

  // Competitive-programming ordering & permutation helpers
  const makeSortSliceFn = (comp?: JscppVal, reverseOrder = false) => {
    const isDescMarker =
      reverseOrder ||
      (comp?.t?.type === 'class' &&
        comp.t.name === '__cf_comp_marker' &&
        (comp.v as { __dir?: string }).__dir === 'desc');
    const isCustomFn = comp && (rt.isFunctionType(comp.t) || rt.isFunctionPointerType(comp.t));
    return (a: JscppVal, b: JscppVal) => {
      if (isCustomFn && comp) {
        const cmp = runJscppComparator(rt, comp, a, b) ? -1 : runJscppComparator(rt, comp, b, a) ? 1 : 0;
        return reverseOrder ? -cmp : cmp;
      }
      const cmp = compareJscppValues(rt, a, b);
      return isDescMarker ? -cmp : cmp;
    };
  };

  if (!('stable_sort' in gVars)) {
    rt.regFunc(
      (_rt: JscppRt, _this: unknown, beginVal: JscppVal, endVal: JscppVal, comp?: JscppVal) => {
        const sliceInfo = resolveSliceForIterPair(rt, beginVal, endVal);
        if (!sliceInfo) return;
        const { kind, start, end, reverseOrder, container } = sliceInfo;
        if (kind === 'string') {
          const s = String((container.v as { __str?: string }).__str ?? '');
          const isDesc =
            Boolean(reverseOrder) ||
            (comp?.t?.type === 'class' &&
              comp.t.name === '__cf_comp_marker' &&
              (comp.v as { __dir?: string }).__dir === 'desc');
          const chars = s.slice(start, end).split('');
          chars.sort((a, b) => (isDesc ? (b < a ? -1 : b > a ? 1 : 0) : a < b ? -1 : a > b ? 1 : 0));
          (container.v as { __str: string }).__str = s.slice(0, start) + chars.join('') + s.slice(end);
          return;
        }
        const arr =
          kind === 'c_array'
            ? (container.v as { target: JscppVal[] }).target
            : (container.v as { __items: JscppVal[] }).__items;
        const cmpFn = makeSortSliceFn(comp, Boolean(reverseOrder));
        const sub = arr.slice(start, end).map((val, idx) => ({ val, idx }));
        sub.sort((a, b) => cmpFn(a.val, b.val) || a.idx - b.idx);
        for (let k = 0; k < sub.length; k++) {
          arr[start + k] = sub[k].val;
        }
      },
      'global',
      'stable_sort',
      ['?'],
      rt.voidTypeLiteral,
    );
  }

  const getIterIndex = (kind: string, itVal: JscppVal): number => {
    if (kind === 'c_array') return Number((itVal.v as { position?: number }).position ?? 0);
    return Number((itVal.v as { __idx?: number }).__idx ?? 0);
  };

  if (!('partial_sort' in gVars)) {
    rt.regFunc(
      (_rt: JscppRt, _this: unknown, beginVal: JscppVal, midVal: JscppVal, endVal: JscppVal, comp?: JscppVal) => {
        const sliceInfo = resolveSliceForIterPair(rt, beginVal, endVal);
        if (!sliceInfo || sliceInfo.start >= sliceInfo.end) return;
        const { kind, start, end, reverseOrder, container } = sliceInfo;
        const midIdx = Math.max(start, Math.min(end, getIterIndex(kind, midVal)));
        if (kind === 'string') {
          const s = String((container.v as { __str?: string }).__str ?? '');
          const isDesc =
            Boolean(reverseOrder) ||
            (comp?.t?.type === 'class' &&
              comp.t.name === '__cf_comp_marker' &&
              (comp.v as { __dir?: string }).__dir === 'desc');
          const chars = s.slice(start, end).split('');
          chars.sort((a, b) => (isDesc ? (b < a ? -1 : b > a ? 1 : 0) : a < b ? -1 : a > b ? 1 : 0));
          (container.v as { __str: string }).__str = s.slice(0, start) + chars.join('') + s.slice(end);
          return;
        }
        const arr =
          kind === 'c_array'
            ? (container.v as { target: JscppVal[] }).target
            : (container.v as { __items: JscppVal[] }).__items;
        const sub = arr.slice(start, end);
        sub.sort(makeSortSliceFn(comp, Boolean(reverseOrder)));
        for (let k = 0; k < sub.length; k++) {
          if (start + k < midIdx || k < sub.length) arr[start + k] = sub[k];
        }
      },
      'global',
      'partial_sort',
      ['?'],
      rt.voidTypeLiteral,
    );
  }

  if (!('nth_element' in gVars)) {
    rt.regFunc(
      (_rt: JscppRt, _this: unknown, beginVal: JscppVal, nthVal: JscppVal, endVal: JscppVal, comp?: JscppVal) => {
        const sliceInfo = resolveSliceForIterPair(rt, beginVal, endVal);
        if (!sliceInfo || sliceInfo.start >= sliceInfo.end) return;
        const { kind, start, end, reverseOrder, container } = sliceInfo;
        void nthVal;
        if (kind === 'string') {
          const s = String((container.v as { __str?: string }).__str ?? '');
          const isDesc =
            Boolean(reverseOrder) ||
            (comp?.t?.type === 'class' &&
              comp.t.name === '__cf_comp_marker' &&
              (comp.v as { __dir?: string }).__dir === 'desc');
          const chars = s.slice(start, end).split('');
          chars.sort((a, b) => (isDesc ? (b < a ? -1 : b > a ? 1 : 0) : a < b ? -1 : a > b ? 1 : 0));
          (container.v as { __str: string }).__str = s.slice(0, start) + chars.join('') + s.slice(end);
          return;
        }
        const arr =
          kind === 'c_array'
            ? (container.v as { target: JscppVal[] }).target
            : (container.v as { __items: JscppVal[] }).__items;
        const sub = arr.slice(start, end);
        sub.sort(makeSortSliceFn(comp, Boolean(reverseOrder)));
        for (let k = 0; k < sub.length; k++) {
          arr[start + k] = sub[k];
        }
      },
      'global',
      'nth_element',
      ['?'],
      rt.voidTypeLiteral,
    );
  }

  const makePermutationFn = (isPrev: boolean) =>
    (_rt: JscppRt, _this: unknown, beginVal: JscppVal, endVal: JscppVal, comp?: JscppVal) => {
      const sliceInfo = resolveSliceForIterPair(rt, beginVal, endVal);
      if (!sliceInfo || sliceInfo.end - sliceInfo.start <= 1) {
        return rt.val(rt.boolTypeLiteral, 0);
      }
      const { kind, start, end, container } = sliceInfo;
      const reverseSlice = <T,>(items: T[], lo: number, hi: number) => {
        let l = lo;
        let r = hi - 1;
        while (l < r) {
          const tmp = items[l];
          items[l] = items[r];
          items[r] = tmp;
          l++;
          r--;
        }
      };
      if (kind === 'string') {
        const s = String((container.v as { __str?: string }).__str ?? '');
        const chars = s.slice(start, end).split('');
        let i = chars.length - 2;
        while (i >= 0 && (isPrev ? chars[i] <= chars[i + 1] : chars[i] >= chars[i + 1])) i--;
        if (i < 0) {
          chars.reverse();
          (container.v as { __str: string }).__str = s.slice(0, start) + chars.join('') + s.slice(end);
          return rt.val(rt.boolTypeLiteral, 0);
        }
        let j = chars.length - 1;
        while (isPrev ? chars[j] >= chars[i] : chars[j] <= chars[i]) j--;
        const tmp = chars[i];
        chars[i] = chars[j];
        chars[j] = tmp;
        reverseSlice(chars, i + 1, chars.length);
        (container.v as { __str: string }).__str = s.slice(0, start) + chars.join('') + s.slice(end);
        return rt.val(rt.boolTypeLiteral, 1);
      }
      const arr =
        kind === 'c_array'
          ? (container.v as { target: JscppVal[] }).target
          : (container.v as { __items: JscppVal[] }).__items;
      const cmp = makeSortSliceFn(comp, false);
      let i = end - 2;
      while (i >= start && (isPrev ? cmp(arr[i], arr[i + 1]) <= 0 : cmp(arr[i], arr[i + 1]) >= 0)) {
        i--;
      }
      if (i < start) {
        reverseSlice(arr, start, end);
        return rt.val(rt.boolTypeLiteral, 0);
      }
      let j = end - 1;
      while (isPrev ? cmp(arr[j], arr[i]) >= 0 : cmp(arr[j], arr[i]) <= 0) j--;
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
      reverseSlice(arr, i + 1, end);
      return rt.val(rt.boolTypeLiteral, 1);
    };

  if (!('next_permutation' in gVars)) {
    rt.regFunc(makePermutationFn(false), 'global', 'next_permutation', ['?'], rt.boolTypeLiteral);
  }
  if (!('prev_permutation' in gVars)) {
    rt.regFunc(makePermutationFn(true), 'global', 'prev_permutation', ['?'], rt.boolTypeLiteral);
  }
}

function loadCppStlRuntime(
  rtRaw: unknown,
  pendingSpecs: Map<string, StlTypeSpec> | null,
): void {
  const rt = rtRaw as JscppRt & { [STL_RUNTIME_PATCHED]?: boolean };
  const extHelpers: CppStlRuntimeHelpers = {
    resolveTypeByName,
    makeZeroDefaultValue,
    coerceToType,
    deepCloneJscppVal,
    extractJsString,
    makeStringVal,
    compareJscppValues,
    regOpAny,
  };

  if (!rt || rt[STL_RUNTIME_PATCHED]) {
    // Even if already patched, ensure any dynamic specs are registered
    if (pendingSpecs) {
      const iterType = getOrCreateIterType(rt);
      registerDynamicSpecs(rt, pendingSpecs, iterType, extHelpers);
    }
    return;
  }
  rt[STL_RUNTIME_PATCHED] = true;

  patch64BitLongLongRuntime(rt);

  // Ensure `__cf_auto` & `__cf_ref` classes + dynamic `defVar` & `cast` support
  for (const dynCls of ['__cf_auto', '__cf_ref']) {
    const dynSig = `[${dynCls}]`;
    if (!(dynSig in rt.types)) {
      rt.newClass(dynCls, []);
      rt.types[dynSig].father = 'object';
    }
  }

  const origDefVar = rt.defVar;
  rt.defVar = function patchedDefVar(varname: string, type: JscppType, initval?: JscppVal) {
    if (type?.type === 'class' && type.name === '__cf_ref' && initval) {
      const vc = this.scope[this.scope.length - 1];
      vc.variables[varname] = initval;
      initval.left = true;
      return;
    }
    if (type?.type === 'class' && type.name === '__cf_auto' && initval?.t) {
      const kind = (initval.v as { __cfKind?: string } | undefined)?.__cfKind;
      if (kind === 'iter' && initval.v && typeof initval.v === 'object') {
        const clonedIter = this.val(initval.t, { ...initval.v, members: {} }, true);
        return origDefVar.call(this, varname, clonedIter.t, clonedIter);
      }
      const cloned =
        initval.t.type === 'class' && kind && kind !== 'iter' && kind !== 'sstream'
          ? deepCloneJscppVal(this, initval)
          : initval;
      return origDefVar.call(this, varname, cloned.t, cloned);
    }
    if (varname !== '__cf_self' && type?.type === 'class' && initval && initval.t?.type === 'class') {
      const kind = (initval.v as { __cfKind?: string } | undefined)?.__cfKind;
      if (kind === 'iter' && initval.v && typeof initval.v === 'object') {
        const clonedIter = this.val(type, { ...initval.v, members: {} }, true);
        return origDefVar.call(this, varname, type, clonedIter);
      }
      if (kind && kind !== 'iter' && kind !== 'sstream') {
        return origDefVar.call(this, varname, type, deepCloneJscppVal(this, initval));
      }
    }
    return origDefVar.call(this, varname, type, initval);
  };

  const origCastable = rt.castable;
  rt.castable = function patchedCastable(type1: JscppType, type2: JscppType) {
    // Note JSCPP calls castable(fromType, toType)
    if (type1 && type2) {
      if (
        (type1.type === 'class' && (type1.name === '__cf_auto' || type1.name === '__cf_ref')) ||
        (type2.type === 'class' && (type2.name === '__cf_auto' || type2.name === '__cf_ref'))
      ) {
        return true;
      }
      if (type2.type === 'class' && type2.name === '__cf_string') {
        if (type1.type === 'class' && type1.name === '__cf_string') return true;
        if (
          type1.type === 'pointer' &&
          (type1.eleType?.name === 'char' || type1.targetType?.name === 'char')
        ) {
          return true;
        }
        if (type1.type === 'primitive' && type1.name === 'char') {
          return true;
        }
      }
      if (type2.type === 'class' && type2.name?.startsWith('__cf_bitset__')) {
        if (
          rt.isNumericType(type1) ||
          (type1.type === 'class' && type1.name === '__cf_string') ||
          (type1.type === 'pointer' &&
            (type1.eleType?.name === 'char' || type1.targetType?.name === 'char'))
        ) {
          return true;
        }
      }
      if (
        type1.type === 'class' &&
        type2.type === 'class' &&
        ((type1.name?.startsWith('__cf_tuple__') && type2.name?.startsWith('__cf_tuple__')) ||
          (type1.name?.startsWith('__cf_pair__') && type2.name?.startsWith('__cf_pair__')) ||
          type1.name === '__cf_init_list')
      ) {
        return true;
      }
      if (type1.type === 'class' && type2.type === 'primitive' && type2.name === 'bool') {
        const sig = rt.getTypeSignature(type1);
        if (rt.types[sig]?.handlers?.['o(bool)']) {
          return true;
        }
      }
      if (type1.type === 'class' || type2.type === 'class') {
        return rt.isTypeEqualTo(type1, type2);
      }
    }
    return origCastable.call(this, type1, type2);
  };

  const origCast = rt.cast;
  rt.cast = function patchedCast(type: JscppType, value: JscppVal) {
    if (
      type?.type === 'primitive' &&
      type.name?.startsWith('unsigned') &&
      value &&
      rt.isNumericType(value)
    ) {
      if (is64BitType(type)) {
        const bi = toBigIntExact(rt.isFloatType?.(value.t) ? Math.trunc(Number(value.v)) : value.v);
        return rt.val(type, wrap64(type, bi));
      }
      const num = typeof value.v === 'boolean' ? (value.v ? 1 : 0) : Number(value.v);
      if (num < 0) {
        const bits =
          type.name === 'unsigned char'
            ? 8
            : type.name === 'unsigned short' || type.name === 'unsigned short int'
              ? 16
              : 32;
        const wrapped = Number(BigInt.asUintN(bits, BigInt(Math.trunc(num))));
        return rt.val(type, wrapped);
      }
    }
    if (type?.type === 'class') {
      if (type.name === '__cf_auto' || type.name === '__cf_ref') {
        return value;
      }
      if (type.name === '__cf_string') {
        if (value?.t?.type === 'class' && value.t.name === '__cf_string') {
          return value;
        }
        return makeStringVal(rt, extractJsString(rt, value));
      }
      if (type.name?.startsWith('__cf_bitset__')) {
        if (value?.t && rt.isTypeEqualTo(value.t, type)) return value;
        const makeFn = rt.scope[0]?.variables[`__cf_make__${type.name}`];
        if (makeFn?.v && typeof (makeFn.v as { target?: (...a: unknown[]) => unknown }).target === 'function') {
          return (makeFn.v as { target: (...a: unknown[]) => JscppVal }).target(rt, null, value);
        }
      }
      if (
        (type.name?.startsWith('__cf_tuple__') &&
          value?.t?.type === 'class' &&
          value.t.name?.startsWith('__cf_tuple__')) ||
        (type.name?.startsWith('__cf_pair__') &&
          value?.t?.type === 'class' &&
          value.t.name?.startsWith('__cf_pair__')) ||
        value?.t?.name === '__cf_init_list'
      ) {
        if (value?.t && rt.isTypeEqualTo(value.t, type)) return value;
        return coerceToType(rt, type, value);
      }
      if (value?.t && rt.isTypeEqualTo(value.t, type)) {
        return value;
      }
    }
    return origCast.call(this, type, value);
  };

  const iterType = getOrCreateIterType(rt);
  const strType = registerStringClass(rt, iterType);
  registerStringstreamClass(rt, extHelpers);
  registerGlobalStlHelpers(rt, strType, iterType);
  registerExtensionGlobals(rt, extHelpers);

  if (pendingSpecs) {
    registerDynamicSpecs(rt, pendingSpecs, iterType, extHelpers);
  }
}

function registerDynamicSpecs(
  rt: JscppRt,
  specs: Map<string, StlTypeSpec>,
  iterType: JscppType,
  extHelpers: CppStlRuntimeHelpers,
): void {
  // Register inner dependencies first (pairs before tuples/arrays/structs/maps/sets/vectors)
  const orderedSpecs = [...specs.values()].sort((a, b) => {
    const rank = (k: StlTypeSpec['kind']) =>
      k === 'string' || k === 'auto' || k === 'sstream' || k === 'bitset'
        ? 0
        : k === 'pair' || k === 'tuple'
          ? 1
          : k === 'struct'
            ? 2
            : 3;
    return rank(a.kind) - rank(b.kind);
  });

  for (const spec of orderedSpecs) {
    switch (spec.kind) {
      case 'sstream':
        registerStringstreamClass(rt, extHelpers);
        break;
      case 'pair':
        registerPairSpec(rt, spec);
        break;
      case 'array':
        registerStdArraySpec(rt, spec, iterType, extHelpers);
        break;
      case 'bitset':
        registerBitsetSpec(rt, spec, extHelpers);
        break;
      case 'tuple':
        registerTupleSpec(rt, spec, extHelpers);
        break;
      case 'struct':
        registerUserStructSpec(rt, spec, extHelpers);
        break;
      case 'vector':
      case 'deque':
      case 'list':
        registerVectorOrDequeSpec(rt, spec, iterType);
        break;
      case 'set':
      case 'unordered_set':
      case 'multiset':
        registerSetSpec(rt, spec, iterType);
        break;
      case 'map':
      case 'multimap':
      case 'unordered_map':
        registerMapSpec(rt, spec, iterType);
        break;
      case 'stack':
      case 'queue':
      case 'priority_queue':
        registerAdapterSpec(rt, spec);
        break;
      default:
        break;
    }
  }
}

let includesInstalled = false;

export function installCppStlIncludes(
  JSCPP: { includes: Record<string, { load: (rt: unknown) => void }> },
  getPendingSpecs: () => Map<string, StlTypeSpec> | null,
): void {
  if (includesInstalled) return;
  includesInstalled = true;
  const inc = JSCPP.includes;

  // Wrap iostream so `<iostream>` automatically unlocks STL types (`std::string`, `min/max/swap`, etc.)
  const origIostream = inc.iostream;
  if (origIostream) {
    inc.iostream = {
      load(rt: unknown) {
        origIostream.load(rt);
        loadCppStlRuntime(rt, getPendingSpecs());
      },
    };
  }

  // Wrap cstdio & stdio.h so pure C/C++ programs get 64-bit long long, fixed `puts` (trailing `\n`),
  // `%lld`/`%lf`/`%zu`/`%i` in `printf`/`sprintf`/`scanf`/`sscanf`, plus captured stdin!
  const CSTDIO_PATCHED = Symbol('cf_cstdio_patched');
  const wrapCstdio = (origMod: { load: (rt: unknown) => void }) => ({
    load(rtRaw: unknown) {
      const rt = rtRaw as JscppRt & { [CSTDIO_PATCHED]?: boolean };
      if (rt[CSTDIO_PATCHED]) return;
      rt[CSTDIO_PATCHED] = true;
      // Intercept stdio.drain() while origMod loads so we capture the initial stdin buffer
      // instead of losing it to cstdio's private local `input_stream` variable.
      let capturedDrain: string | null = null;
      const stdioObj = rt.config?.stdio as { drain: () => string | null; write: (s: string) => void } | undefined;
      const origDrain = stdioObj?.drain?.bind(stdioObj);
      if (stdioObj && origDrain) {
        stdioObj.drain = () => {
          const val = origDrain();
          if (val !== null && val !== undefined && capturedDrain === null) {
            capturedDrain = String(val);
          }
          return val;
        };
      }
      try {
        origMod.load(rtRaw);
      } finally {
        if (stdioObj && origDrain) {
          stdioObj.drain = origDrain;
        }
      }
      patch64BitLongLongRuntime(rt);
      const charPtr = rt.normalPointerType(rt.charTypeLiteral);
      const gVars = rt.scope[0].variables;
      const gHandlers = (rt.types as Record<string, { handlers?: Record<string, unknown> }>)['global']?.handlers;
      const replaceGlobalFunc = (name: string) => {
        delete gVars[name];
        if (gHandlers) delete gHandlers[name];
      };

      const fmtValue = (spec: string, val: JscppVal | undefined): string => {
        const m = /^%([-+ #0]*)(\d*)(?:\.(\d+))?(?:hh|h|ll|l|z|j|t)?([diuoxXfFeEgGaAcsp%])$/.exec(spec);
        if (!m || !val) return spec;
        const flags = m[1] || '';
        const width = m[2] ? Number.parseInt(m[2], 10) : 0;
        const prec = m[3] !== undefined ? Number.parseInt(m[3], 10) : undefined;
        const conv = m[4];
        let out = '';
        const signPlus = flags.includes('+');
        const signSpace = flags.includes(' ');
        const leftAlign = flags.includes('-');
        const zeroPad = flags.includes('0') && !leftAlign;
        const altForm = flags.includes('#');

        if (conv === 's') {
          out = extractJsString(rt, val);
          if (prec !== undefined) out = out.slice(0, prec);
        } else if (conv === 'c') {
          out = String.fromCharCode(Number(val.v) & 0xff);
        } else if (conv === 'd' || conv === 'i') {
          if (typeof val.v === 'bigint' || spec.includes('ll')) {
            const bi = BigInt.asIntN(64, toBigIntExact(val.v));
            const neg = bi < 0n;
            const absBi = neg ? -bi : bi;
            let digits = absBi.toString(10);
            if (prec !== undefined) digits = digits.padStart(prec, '0');
            const prefix = neg ? '-' : signPlus ? '+' : signSpace ? ' ' : '';
            if (width > prefix.length + digits.length && zeroPad && prec === undefined) {
              out = prefix + digits.padStart(width - prefix.length, '0');
            } else {
              out = prefix + digits;
            }
          } else {
            const n = Math.trunc(Number(val.v));
            const neg = n < 0;
            let digits = String(Math.abs(n));
            if (prec !== undefined) digits = digits.padStart(prec, '0');
            const prefix = neg ? '-' : signPlus ? '+' : signSpace ? ' ' : '';
            if (width > prefix.length + digits.length && zeroPad && prec === undefined) {
              out = prefix + digits.padStart(width - prefix.length, '0');
            } else {
              out = prefix + digits;
            }
          }
        } else if (conv === 'u' || conv === 'x' || conv === 'X' || conv === 'o') {
          const bi = toBigIntExact(val.v);
          const u =
            spec.includes('ll') || typeof val.v === 'bigint'
              ? BigInt.asUintN(64, bi)
              : BigInt.asUintN(32, bi);
          const base = conv === 'u' ? 10 : conv === 'o' ? 8 : 16;
          let digits = u.toString(base);
          if (conv === 'X') digits = digits.toUpperCase();
          if (prec !== undefined) digits = digits.padStart(prec, '0');
          const prefix = altForm && u !== 0n ? (conv === 'x' ? '0x' : conv === 'X' ? '0X' : conv === 'o' ? '0' : '') : '';
          if (width > prefix.length + digits.length && zeroPad && prec === undefined) {
            out = prefix + digits.padStart(width - prefix.length, '0');
          } else {
            out = prefix + digits;
          }
        } else if (conv === 'f' || conv === 'F') {
          const n = Number(val.v);
          const p = prec ?? 6;
          const neg = n < 0 || Object.is(n, -0);
          const prefix = neg ? '-' : signPlus ? '+' : signSpace ? ' ' : '';
          const body = Math.abs(n).toFixed(p);
          out = prefix + body;
        } else if (conv === 'e' || conv === 'E') {
          const n = Number(val.v);
          const p = prec ?? 6;
          let body = n.toExponential(p).replace(/e([+-])(\d)$/, 'e$10$2');
          if (conv === 'E') body = body.toUpperCase();
          out = body;
        } else if (conv === 'g' || conv === 'G') {
          const n = Number(val.v);
          const p = prec === undefined ? 6 : Math.max(1, prec);
          let body = n.toPrecision(p);
          if (body.includes('.') && !altForm) body = body.replace(/\.?0+(?=$|e)/i, '');
          if (conv === 'G') body = body.toUpperCase();
          out = body;
        } else if (conv === 'p') {
          out = '0x' + Math.abs(Math.trunc(Number(val.v) || 0)).toString(16);
        } else {
          out = String(val.v ?? '');
        }
        if (width > out.length) {
          const pad = width - out.length;
          if (leftAlign) out = out + ' '.repeat(pad);
          else if (zeroPad && /^[+-]/.test(out) && (conv === 'f' || conv === 'F' || conv === 'e' || conv === 'E' || conv === 'g' || conv === 'G')) {
            out = out[0] + '0'.repeat(pad) + out.slice(1);
          } else if (zeroPad && (conv === 'f' || conv === 'F' || conv === 'e' || conv === 'E' || conv === 'g' || conv === 'G')) {
            out = '0'.repeat(pad) + out;
          } else {
            out = ' '.repeat(pad) + out;
          }
        }
        return out;
      };

      const runFormat = (fmtVal: JscppVal, params: JscppVal[]): string => {
        const fmt = rt.getStringFromCharArray(fmtVal);
        let idx = 0;
        return fmt.replace(
          /%%|%[-+ #0]*(?:\d+)?(?:\.\d+)?(?:hh|h|ll|l|z|j|t)?[diuoxXfFeEgGaAcsp]/g,
          (token) => {
            if (token === '%%') return '%';
            return fmtValue(token, params[idx++]);
          },
        );
      };

      // Override puts to include trailing `\n` per C standard
      replaceGlobalFunc('puts');
      rt.regFunc(
        (_rt: JscppRt, _this: unknown, charPtrVal: JscppVal) => {
          const s = rt.getStringFromCharArray(charPtrVal) + '\n';
          (rt.config as { stdio: { write: (x: string) => void } }).stdio.write(s);
          return rt.val(rt.intTypeLiteral, s.length);
        },
        'global',
        'puts',
        [charPtr],
        rt.intTypeLiteral,
      );

      // Override printf & sprintf to support `%lld`, `%llu`, `%ld`, `%lf`, `%zu`, `%i`, etc.
      replaceGlobalFunc('printf');
      rt.regFunc(
        (_rt: JscppRt, _this: unknown, fmtVal: JscppVal, ...params: JscppVal[]) => {
          const s = runFormat(fmtVal, params);
          (rt.config as { stdio: { write: (x: string) => void } }).stdio.write(s);
          return rt.val(rt.intTypeLiteral, s.length);
        },
        'global',
        'printf',
        [charPtr, '?'],
        rt.intTypeLiteral,
      );

      replaceGlobalFunc('sprintf');
      rt.regFunc(
        (_rt: JscppRt, _this: unknown, targetVal: JscppVal, fmtVal: JscppVal, ...params: JscppVal[]) => {
          const s = runFormat(fmtVal, params);
          const arr = targetVal.v as { target: JscppVal[]; position: number };
          const base = arr.position ?? 0;
          for (let i = 0; i < s.length; i++) {
            arr.target[base + i] = rt.val(rt.charTypeLiteral, s.charCodeAt(i));
          }
          arr.target[base + s.length] = rt.val(rt.charTypeLiteral, 0);
          return rt.val(rt.intTypeLiteral, s.length);
        },
        'global',
        'sprintf',
        [charPtr, charPtr, '?'],
        rt.intTypeLiteral,
      );

      // Shared stdin buffer (syncs with `cin.v.buf` if `<iostream>` already drained `stdio.drain()`)
      let sharedBuf: string | null = capturedDrain;
      const syncFromCin = () => {
        const cinState = rt.scope[0]?.variables['cin']?.v as { buf?: string } | undefined;
        if (cinState && typeof cinState.buf === 'string') return cinState;
        return null;
      };
      const getBuf = () => {
        const cinState = syncFromCin();
        if (cinState && typeof cinState.buf === 'string') return cinState.buf;
        if (sharedBuf === null) {
          const d = (rt.config as { stdio: { drain: () => string | null } }).stdio.drain();
          sharedBuf = d ?? '';
        }
        return sharedBuf;
      };
      const setBuf = (rest: string) => {
        const cinState = syncFromCin();
        if (cinState) cinState.buf = rest;
        else sharedBuf = rest;
      };

      const parseWithScanf = (buf: string, fmt: string, args: JscppVal[]): { count: number; rest: string } => {
        let rest = buf;
        let count = 0;
        let argIdx = 0;
        let fi = 0;
        while (fi < fmt.length) {
          if (/\s/.test(fmt[fi])) {
            rest = rest.replace(/^\s+/, '');
            while (fi < fmt.length && /\s/.test(fmt[fi])) fi++;
            continue;
          }
          if (fmt[fi] !== '%') {
            if (rest[0] === fmt[fi]) {
              rest = rest.slice(1);
              fi++;
              continue;
            }
            break;
          }
          fi++;
          if (fmt[fi] === '%') {
            if (rest[0] === '%') { rest = rest.slice(1); fi++; continue; }
            break;
          }
          const m = /^(\*)?(\d+)?(?:hh|h|ll|l|z|j|t)?([diuoxXfFeEgGcs])/.exec(fmt.slice(fi));
          if (!m) break;
          fi += m[0].length;
          const suppress = Boolean(m[1]);
          const maxW = m[2] ? Number.parseInt(m[2], 10) : Infinity;
          const conv = m[3];
          if (conv !== 'c') rest = rest.replace(/^\s+/, '');
          if (rest.length === 0) {
            return { count: count === 0 ? -1 : count, rest };
          }
          const slice = Number.isFinite(maxW) ? rest.slice(0, maxW) : rest;
          let consumed = 0;
          let rawStr: string | null = null;
          if (conv === 'c') {
            const n = Number.isFinite(maxW) ? Math.min(maxW, rest.length) : 1;
            rawStr = rest.slice(0, n);
            consumed = rawStr.length;
          } else if (conv === 's') {
            const sm = /^\S+/.exec(slice);
            if (!sm) break;
            rawStr = sm[0];
            consumed = rawStr.length;
          } else if (conv === 'x' || conv === 'X') {
            const xm = /^[-+]?(?:0[xX])?[0-9a-fA-F]+/.exec(slice);
            if (!xm) break;
            rawStr = xm[0];
            consumed = rawStr.length;
          } else if (conv === 'o') {
            const om = /^[-+]?[0-7]+/.exec(slice);
            if (!om) break;
            rawStr = om[0];
            consumed = rawStr.length;
          } else if (conv === 'f' || conv === 'F' || conv === 'e' || conv === 'E' || conv === 'g' || conv === 'G') {
            const fm = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/.exec(slice);
            if (!fm) break;
            rawStr = fm[0];
            consumed = rawStr.length;
          } else {
            const dm = /^[-+]?(?:0[xX][0-9a-fA-F]+|\d+)/.exec(slice);
            if (!dm) break;
            rawStr = dm[0];
            consumed = rawStr.length;
          }
          if (rawStr === null) break;
          rest = rest.slice(consumed);
          if (suppress) continue;
          const target = args[argIdx++];
          if (!target) break;
          if (conv === 's' || (conv === 'c' && rt.isArrayType(target))) {
            const arr = target.v as { target: JscppVal[]; position: number };
            const base = arr.position ?? 0;
            for (let k = 0; k < rawStr.length; k++) {
              arr.target[base + k] = rt.val(rt.charTypeLiteral, rawStr.charCodeAt(k));
            }
            if (conv === 's') {
              arr.target[base + rawStr.length] = rt.val(rt.charTypeLiteral, 0);
            }
          } else if (conv === 'c') {
            const ptr = target.v as { target: JscppVal };
            ptr.target.v = rawStr.charCodeAt(0);
          } else if (conv === 'f' || conv === 'F' || conv === 'e' || conv === 'E' || conv === 'g' || conv === 'G') {
            const ptr = target.v as { target: JscppVal };
            ptr.target.v = Number.parseFloat(rawStr);
          } else {
            const base =
              conv === 'x' || conv === 'X'
                ? 16
                : conv === 'o'
                  ? 8
                  : conv === 'i' && /^[-+]?0[xX]/.test(rawStr)
                    ? 16
                    : conv === 'i' && /^[-+]?0[0-7]/.test(rawStr)
                      ? 8
                      : 10;
            const ptr = target.v as { target: JscppVal };
            if (is64BitType(ptr.target.t)) {
              try {
                ptr.target.v = wrap64(ptr.target.t, parseBigIntPrefix(rawStr, base));
              } catch {
                break;
              }
            } else {
              const num = Number.parseInt(rawStr, base);
              ptr.target.v = rt.val(ptr.target.t, num).v;
            }
          }
          count++;
        }
        return { count, rest };
      };

      replaceGlobalFunc('scanf');
      rt.regFunc(
        (_rt: JscppRt, _this: unknown, fmtVal: JscppVal, ...args: JscppVal[]) => {
          const fmt = rt.getStringFromCharArray(fmtVal);
          const res = parseWithScanf(getBuf(), fmt, args);
          setBuf(res.rest);
          return rt.val(rt.intTypeLiteral, res.count);
        },
        'global',
        'scanf',
        [charPtr, '?'],
        rt.intTypeLiteral,
      );

      replaceGlobalFunc('sscanf');
      rt.regFunc(
        (_rt: JscppRt, _this: unknown, srcVal: JscppVal, fmtVal: JscppVal, ...args: JscppVal[]) => {
          const src = rt.getStringFromCharArray(srcVal);
          const fmt = rt.getStringFromCharArray(fmtVal);
          const res = parseWithScanf(src, fmt, args);
          return rt.val(rt.intTypeLiteral, res.count);
        },
        'global',
        'sscanf',
        [charPtr, charPtr, '?'],
        rt.intTypeLiteral,
      );
    },
  });

  const origCstdio = inc.cstdio || inc['stdio.h'];
  if (origCstdio) {
    const wrappedCstdio = wrapCstdio(origCstdio);
    if (inc.cstdio) inc.cstdio = wrappedCstdio;
    if (inc['stdio.h']) inc['stdio.h'] = wrappedCstdio;
  }

  // Wrap iomanip to fix JSCPP stripping trailing zeros from integers in setprecision (e.g. `100` -> `1`)
  const origIomanip = inc.iomanip;
  if (origIomanip) {
    const IOMANIP_PATCHED = Symbol('cf_iomanip_patched');
    inc.iomanip = {
      load(rtRaw: unknown) {
        const rt = rtRaw as JscppRt & { [IOMANIP_PATCHED]?: boolean };
        origIomanip.load(rtRaw);
        if (rt[IOMANIP_PATCHED]) return;
        rt[IOMANIP_PATCHED] = true;
        const ostreamHandlers = rt.types['[ostream]']?.handlers;
        const shiftEntry = ostreamHandlers?.['o(<<)'];
        const manipFn = shiftEntry?.functions?.['[iomanipulator]'];
        if (shiftEntry?.functions && manipFn) {
          shiftEntry.functions['[iomanipulator]'] = (_rt: JscppRt, _cout: JscppVal, m: JscppVal) => {
            const res = manipFn(_rt, _cout, m) as JscppVal & {
              manipulators?: {
                config: Record<string, unknown>;
                active: Record<string, unknown>;
                use: (o: JscppVal) => JscppVal;
              };
            };
            const manips = res?.manipulators;
            if (manips && !(manips as { __cfPatched?: boolean }).__cfPatched) {
              (manips as { __cfPatched?: boolean }).__cfPatched = true;
              const origUse = manips.use.bind(manips);
              manips.use = (o: JscppVal): JscppVal => {
                if (rt.isNumericType(o) && rt.isFloatType(o) && !manips.active.fixed && manips.active.setprecision != null) {
                  const p = Math.max(1, Number(manips.config.setprecision ?? 6));
                  const raw = Number(o.v).toPrecision(p);
                  let tarStr = raw;
                  if (raw.includes('e') || raw.includes('E')) {
                    tarStr = raw.replace(/\.?0+(e[+-]?\d+)$/i, '$1');
                  } else if (raw.includes('.')) {
                    tarStr = raw.replace(/\.?0+$/, '');
                  }
                  if (manips.active.setw != null) {
                    const fill = manips.active.setfill != null ? String(manips.config.setfill) : ' ';
                    const width = Number(manips.config.setw ?? 0);
                    while (tarStr.length < width) tarStr = fill + tarStr;
                    delete manips.active.setw;
                  }
                  return rt.makeCharArrayFromString(tarStr);
                }
                return origUse(o);
              };
            }
            return res;
          };
        }
      },
    };
  }

  // Ensure pure C math/stdlib/cstring programs also get core numeric fixes (Math.trunc div, unsigned wrap, memset, round)
  const wrappedCoreModules = new Map<{ load: (rt: unknown) => void }, { load: (rt: unknown) => void }>();
  for (const coreName of ['cmath', 'math.h', 'cstdlib', 'stdlib.h', 'cstring', 'string.h']) {
    const origMod = inc[coreName];
    if (!origMod) continue;
    if (wrappedCoreModules.has(origMod)) {
      inc[coreName] = wrappedCoreModules.get(origMod)!;
      continue;
    }
    const isMath = coreName === 'cmath' || coreName === 'math.h';
    const isStdlib = coreName === 'cstdlib' || coreName === 'stdlib.h';
    const isCstring = coreName === 'cstring' || coreName === 'string.h';
    const wrapped = {
      load(rtRaw: unknown) {
        const rt = rtRaw as JscppRt;
        const gVars = rt.scope[0].variables;
        const gHandlers = (rt.types as Record<string, { handlers?: Record<string, unknown> }>)['global']?.handlers;
        if (isStdlib) {
          // Remove pre-registered labs if STL loaded first (e.g. via <bits/stdc++.h>) so cstdlib won't throw duplicate error
          delete gVars['labs'];
          if (gHandlers) delete gHandlers['labs'];
        }
        origMod.load(rtRaw);
        patch64BitLongLongRuntime(rt);
        const hasGlobal = (name: string) => name in gVars || Boolean(gHandlers && name in gHandlers);
        if (isMath) {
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
        }
        if (isStdlib) {
          // Fix JSCPP div() and ldiv() using Math.floor instead of Math.trunc for negative numerators
          const replaceDiv = (fnName: string, typeLit: JscppType, resName: string) => {
            if (!(resName in gVars) && `[${resName}]` in rt.types) {
              delete gVars[fnName];
              if (gHandlers) delete gHandlers[fnName];
              const resType: JscppType = { type: 'class', name: resName };
              rt.regFunc(
                (_rt: JscppRt, _this: unknown, numer: JscppVal, denom: JscppVal) => {
                  const n = Number(numer.v);
                  const d = Number(denom.v);
                  if (d === 0) rt.raiseException('divided by zero');
                  return {
                    t: resType,
                    v: {
                      members: {
                        quot: rt.val(typeLit, Math.trunc(n / d)),
                        rem: rt.val(typeLit, n % d),
                      },
                    },
                  };
                },
                'global',
                fnName,
                [typeLit, typeLit],
                resType,
              );
            }
          };
          replaceDiv('div', rt.intTypeLiteral, 'div_t');
          replaceDiv('ldiv', rt.longTypeLiteral, 'ldiv_t');
        }
        if (isCstring) {
          if (!hasGlobal('memset')) {
            const fillWalk = (node: JscppVal, byteVal: number) => {
              if (!node || typeof node !== 'object') return;
              if (rt.isArrayType(node) && Array.isArray((node.v as { target?: JscppVal[] })?.target)) {
                for (const elem of (node.v as { target: JscppVal[] }).target) fillWalk(elem, byteVal);
                return;
              }
              if (rt.isPrimitiveType(node)) {
                const b = byteVal & 0xff;
                if (b === 0) node.v = 0;
                else if (b === 0xff && !rt.isCharType(node.t)) node.v = -1;
                else if (rt.isCharType(node.t)) node.v = b;
                else node.v = ((b << 24) | (b << 16) | (b << 8) | b) | 0;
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
      },
    };
    wrappedCoreModules.set(origMod, wrapped);
    inc[coreName] = wrapped;
  }

  const stlLoader = {
    load(rt: unknown) {
      // Ensure iostream (cout/cin) is available when a file includes only <vector>/<set>/etc.
      const rtObj = rt as JscppRt;
      if (!rtObj.config.loadedLibraries.includes('iostream') && inc.iostream) {
        rtObj.config.loadedLibraries.push('iostream');
        inc.iostream.load(rt);
      }
      loadCppStlRuntime(rt, getPendingSpecs());
    },
  };

  const stlHeaders = [
    'set',
    'unordered_set',
    'vector',
    'deque',
    'list',
    'map',
    'unordered_map',
    'stack',
    'queue',
    'string',
    'algorithm',
    'utility',
    'numeric',
    'array',
    'bitset',
    'tuple',
    'climits',
    'limits',
    'limits.h',
    'cstdint',
    'stdint.h',
    'stdbool.h',
    'cassert',
    'assert.h',
    'sstream',
    'functional',
    'iterator',
  ];

  for (const header of stlHeaders) {
    if (!inc[header]) {
      inc[header] = stlLoader;
    }
  }

  const coreNames = [
    'iostream',
    'cstdio',
    'cmath',
    'cstring',
    'cstdlib',
    'cctype',
    'ctime',
    'iomanip',
  ];
  inc.bits_stdcpp = {
    load(rt: unknown) {
      const rtObj = rt as JscppRt;
      for (const name of coreNames) {
        if (!rtObj.config.loadedLibraries.includes(name)) {
          rtObj.config.loadedLibraries.push(name);
          inc[name]?.load(rt);
        }
      }
      loadCppStlRuntime(rt, getPendingSpecs());
    },
  };
}

function consumeCppStlCanonicalType(raw: string): { display: string; rest: string } {
  if (!raw) return { display: '', rest: '' };
  if (raw.startsWith('__cf_string')) {
    return { display: 'string', rest: raw.slice('__cf_string'.length) };
  }
  if (raw.startsWith('__cf_sstream')) {
    return { display: 'stringstream', rest: raw.slice('__cf_sstream'.length) };
  }
  if (raw.startsWith('__cf_iter')) {
    return { display: 'iterator', rest: raw.slice('__cf_iter'.length) };
  }
  if (raw.startsWith('__cf_auto')) {
    return { display: 'auto', rest: raw.slice('__cf_auto'.length) };
  }
  if (raw.startsWith('__cf_ref')) {
    return { display: 'auto&', rest: raw.slice('__cf_ref'.length) };
  }
  if (raw.startsWith('__cf_bitset__')) {
    const restAfter = raw.slice('__cf_bitset__'.length);
    const sep = restAfter.indexOf('__');
    const sizeTok = sep === -1 ? restAfter : restAfter.slice(0, sep);
    const rest = sep === -1 ? '' : restAfter.slice(sep);
    return { display: `bitset<${sizeTok}>`, rest };
  }
  if (raw.startsWith('__cf_arr__')) {
    const elem = consumeCppStlCanonicalType(raw.slice('__cf_arr__'.length));
    const afterSep = elem.rest.startsWith('__') ? elem.rest.slice(2) : elem.rest;
    const sep = afterSep.indexOf('__');
    const sizeTok = sep === -1 ? afterSep : afterSep.slice(0, sep);
    const rest = sep === -1 ? '' : afterSep.slice(sep);
    return { display: `array<${elem.display}, ${sizeTok}>`, rest };
  }
  if (raw.startsWith('__cf_tuple__')) {
    let cursor = raw.slice('__cf_tuple__'.length);
    const parts: string[] = [];
    while (cursor.length > 0) {
      const next = consumeCppStlCanonicalType(cursor);
      if (!next.display) break;
      parts.push(next.display);
      cursor = next.rest.startsWith('__') ? next.rest.slice(2) : '';
    }
    return { display: `tuple<${parts.join(', ')}>`, rest: '' };
  }

  const singleArgContainers: Array<[string, string]> = [
    ['__cf_set__', 'set'],
    ['__cf_uset__', 'unordered_set'],
    ['__cf_mset__', 'multiset'],
    ['__cf_vec__', 'vector'],
    ['__cf_deque__', 'deque'],
    ['__cf_list__', 'list'],
    ['__cf_stack__', 'stack'],
    ['__cf_queue__', 'queue'],
  ];
  for (const [prefix, label] of singleArgContainers) {
    if (raw.startsWith(prefix)) {
      const inner = consumeCppStlCanonicalType(raw.slice(prefix.length));
      return { display: `${label}<${inner.display}>`, rest: inner.rest };
    }
  }

  if (raw.startsWith('__cf_pq_min__')) {
    const inner = consumeCppStlCanonicalType(raw.slice('__cf_pq_min__'.length));
    return {
      display: `priority_queue<${inner.display}, vector<${inner.display}>, greater<${inner.display}>>`,
      rest: inner.rest,
    };
  }
  if (raw.startsWith('__cf_pq__')) {
    const inner = consumeCppStlCanonicalType(raw.slice('__cf_pq__'.length));
    return { display: `priority_queue<${inner.display}>`, rest: inner.rest };
  }

  const twoArgContainers: Array<[string, string]> = [
    ['__cf_map_desc__', 'map'],
    ['__cf_map__', 'map'],
    ['__cf_mmap_desc__', 'multimap'],
    ['__cf_mmap__', 'multimap'],
    ['__cf_umap__', 'unordered_map'],
    ['__cf_pair__', 'pair'],
  ];
  for (const [prefix, label] of twoArgContainers) {
    if (raw.startsWith(prefix)) {
      const first = consumeCppStlCanonicalType(raw.slice(prefix.length));
      const afterSep = first.rest.startsWith('__') ? first.rest.slice(2) : first.rest;
      const second = consumeCppStlCanonicalType(afterSep);
      return { display: `${label}<${first.display}, ${second.display}>`, rest: second.rest };
    }
  }

  const sepIdx = raw.indexOf('__');
  const token = sepIdx === -1 ? raw : raw.slice(0, sepIdx);
  const rest = sepIdx === -1 ? '' : raw.slice(sepIdx);

  let display = token;
  if (token === 'll') display = 'long long';
  else if (token === 'ull') display = 'unsigned long long';
  else if (token === 'uint') display = 'unsigned int';
  else if (token === 'ulong') display = 'unsigned long';
  else if (token === 'uchar') display = 'unsigned char';
  else if (token === 'schar') display = 'signed char';

  return { display, rest };
}

export function formatCppStlTypeName(rawType: string): string {
  if (!rawType) return rawType;
  if (!rawType.startsWith('__cf_') && rawType !== 'll' && rawType !== 'ull') {
    return rawType;
  }
  return consumeCppStlCanonicalType(rawType).display || rawType;
}

export function formatCppStlValue(
  val: unknown,
  formatInner: (item: unknown, depth: number) => string,
  depth: number,
): string | null {
  if (!val || typeof val !== 'object') return null;
  const v = (val as { v?: unknown }).v;
  if (!v || typeof v !== 'object') return null;
  const bag = v as {
    __cfKind?: string;
    __str?: string;
    __bits?: number[];
    __buf?: string;
    __items?: unknown[];
    __mapEntries?: Array<{ key: unknown; val: unknown }>;
    __idx?: number;
    __container?: { v?: { __items?: unknown[]; __str?: string; __mapEntries?: unknown[] } };
    members?: Record<string, unknown>;
  };
  if (!bag.__cfKind) return null;

  if (bag.__cfKind === 'string') {
    const str = String(bag.__str ?? '');
    const clipped = str.length > 96 ? `${str.slice(0, 93)}...` : str;
    return JSON.stringify(clipped);
  }
  if (bag.__cfKind === 'sstream') {
    const buf = String(bag.__buf ?? '');
    const clipped = buf.length > 64 ? `${buf.slice(0, 61)}...` : buf;
    return `sstream(${JSON.stringify(clipped)})`;
  }
  if (bag.__cfKind === 'bitset' && Array.isArray(bag.__bits)) {
    let bitsStr = '';
    for (let i = bag.__bits.length - 1; i >= 0; i--) bitsStr += bag.__bits[i] ? '1' : '0';
    return bitsStr;
  }
  if (bag.__cfKind === 'pair' && bag.members) {
    return `(${formatInner(bag.members.first, depth + 1)}, ${formatInner(bag.members.second, depth + 1)})`;
  }
  if (bag.__cfKind === 'tuple' && Array.isArray(bag.__items)) {
    const slice = bag.__items.slice(0, 12).map((x) => formatInner(x, depth + 1));
    return `(${slice.join(', ')})`;
  }
  if (bag.__cfKind === 'struct' && bag.members) {
    const entries = Object.entries(bag.members).map(
      ([k, mv]) => `${k}=${formatInner(mv, depth + 1)}`,
    );
    return `{${entries.join(', ')}}`;
  }
  if (bag.__cfKind === 'set' || bag.__cfKind === 'unordered_set' || bag.__cfKind === 'multiset') {
    const items = Array.isArray(bag.__items) ? bag.__items : [];
    const slice = items.slice(0, 20).map((x) => formatInner(x, depth + 1));
    return `{${slice.join(', ')}${items.length > 20 ? ', ...' : ''}}`;
  }
  if (
    bag.__cfKind === 'vector' ||
    bag.__cfKind === 'deque' ||
    bag.__cfKind === 'list' ||
    bag.__cfKind === 'array' ||
    bag.__cfKind === 'stack' ||
    bag.__cfKind === 'queue' ||
    bag.__cfKind === 'priority_queue'
  ) {
    const items = Array.isArray(bag.__items) ? bag.__items : [];
    const slice = items.slice(0, 24).map((x) => formatInner(x, depth + 1));
    return `[${slice.join(', ')}${items.length > 24 ? ', ...' : ''}]`;
  }
  if (bag.__cfKind === 'map' || bag.__cfKind === 'multimap' || bag.__cfKind === 'unordered_map') {
    const entries = Array.isArray(bag.__mapEntries) ? bag.__mapEntries : [];
    const slice = entries
      .slice(0, 16)
      .map((e) => `${formatInner(e.key, depth + 1)}: ${formatInner(e.val, depth + 1)}`);
    return `{${slice.join(', ')}${entries.length > 16 ? ', ...' : ''}}`;
  }
  if (bag.__cfKind === 'iter') {
    const idx = Number(bag.__idx ?? 0);
    const cv = bag.__container?.v;
    if (cv?.__str !== undefined) {
      return idx < 0 || idx >= cv.__str.length ? 'end()' : `-> ${JSON.stringify(cv.__str[idx])}`;
    }
    if (Array.isArray(cv?.__items)) {
      return idx < 0 || idx >= cv.__items.length ? 'end()' : `-> ${formatInner(cv.__items[idx], depth + 1)}`;
    }
    if (Array.isArray(cv?.__mapEntries)) {
      return idx < 0 || idx >= cv.__mapEntries.length ? 'end()' : `-> [${idx}]`;
    }
    return `iter(${idx})`;
  }
  return null;
}
