export interface CppToken {
  kind: 'ws' | 'comment' | 'prep' | 'str' | 'char' | 'ident' | 'num' | 'op' | 'punct';
  text: string;
}

export interface CppStructField {
  name: string;
  typeName: string;
  defaultTokens?: CppToken[];
}

export interface CppExtTypeSpec {
  canonicalName: string;
  displayName: string;
  kind:
    | 'string'
    | 'auto'
    | 'set'
    | 'unordered_set'
    | 'multiset'
    | 'vector'
    | 'deque'
    | 'list'
    | 'map'
    | 'multimap'
    | 'unordered_map'
    | 'stack'
    | 'queue'
    | 'priority_queue'
    | 'pair'
    | 'array'
    | 'bitset'
    | 'tuple'
    | 'sstream'
    | 'struct';
  elemType?: string;
  keyType?: string;
  valType?: string;
  minHeap?: boolean;
  fixedSize?: number;
  tupleTypes?: string[];
  structFields?: CppStructField[];
}

export function isTrivia(t: CppToken | undefined): boolean {
  return !t || t.kind === 'ws' || t.kind === 'comment';
}

export function nextCodeIdx(tokens: CppToken[], idx: number): number {
  let i = idx;
  while (i < tokens.length && isTrivia(tokens[i])) i++;
  return i;
}

export function prevCodeIdx(tokens: CppToken[], idx: number): number {
  let i = idx;
  while (i >= 0 && isTrivia(tokens[i])) i--;
  return i;
}

export function preserveNewlines(tokens: CppToken[], start: number, end: number): string {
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

export function findMatchingDelim(
  tokens: CppToken[],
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

export function splitTopLevelCommas(tokens: CppToken[]): CppToken[][] {
  const parts: CppToken[][] = [];
  let cur: CppToken[] = [];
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

export function tokenizeSnippet(source: string): CppToken[] {
  const tokens: CppToken[] = [];
  const n = source.length;
  let i = 0;

  while (i < n) {
    const ch = source[i];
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
    if (ch === '/' && source[i + 1] === '/') {
      let j = i + 2;
      while (j < n && source[j] !== '\n') j++;
      tokens.push({ kind: 'comment', text: source.slice(i, j) });
      i = j;
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      let j = i + 2;
      while (j < n && !(source[j] === '*' && source[j + 1] === '/')) j++;
      if (j < n) j += 2;
      tokens.push({ kind: 'comment', text: source.slice(i, j) });
      i = j;
      continue;
    }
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

interface MacroDef {
  params: string[] | null;
  body: CppToken[];
}

function expandMacroTokensOnce(tokens: CppToken[], macros: Map<string, MacroDef>): {
  tokens: CppToken[];
  changed: boolean;
} {
  if (macros.size === 0) return { tokens, changed: false };
  const out: CppToken[] = [];
  let changed = false;
  let i = 0;

  while (i < tokens.length) {
    const t = tokens[i];
    if (t.kind === 'ident') {
      const def = macros.get(t.text);
      if (def) {
        if (def.params === null) {
          changed = true;
          out.push(...def.body.map((b) => ({ ...b })));
          i++;
          continue;
        }
        const openP = nextCodeIdx(tokens, i + 1);
        if (openP < tokens.length && tokens[openP].text === '(') {
          const closeP = findMatchingDelim(tokens, openP, '(', ')');
          if (closeP !== -1) {
            const rawArgs = splitTopLevelCommas(tokens.slice(openP + 1, closeP));
            const argMap = new Map<string, CppToken[]>();
            for (let p = 0; p < def.params.length; p++) {
              argMap.set(def.params[p], rawArgs[p] ?? []);
            }
            const expandedBody: CppToken[] = [];
            for (const bt of def.body) {
              if (bt.kind === 'ident' && argMap.has(bt.text)) {
                expandedBody.push(...argMap.get(bt.text)!.map((a) => ({ ...a })));
              } else {
                expandedBody.push({ ...bt });
              }
            }
            const nl = preserveNewlines(tokens, i, closeP);
            out.push(...expandedBody);
            if (nl) out.push({ kind: 'ws', text: nl });
            changed = true;
            i = closeP + 1;
            continue;
          }
        }
      }
    }
    out.push(t);
    i++;
  }

  return { tokens: out, changed };
}

export function expandPreprocessorMacros(tokens: CppToken[]): CppToken[] {
  const macros = new Map<string, MacroDef>();
  macros.set('__cplusplus', { params: null, body: [{ kind: 'num', text: '201703' }] });
  const condStack: Array<{ parentActive: boolean; active: boolean; matched: boolean }> = [];
  const isActive = () => condStack.every((c) => c.active);

  const stage1: CppToken[] = [];

  for (const t of tokens) {
    if (t.kind === 'prep') {
      const nl = (t.text.match(/\n/g) ?? []).length;
      const nlText = nl > 0 ? '\n'.repeat(nl) : '';
      const stripped = t.text.replace(/\\\r?\n/g, ' ').trim();
      const bodyMatch = stripped.match(/^#\s*([A-Za-z_]\w*)(?:\s+(.*))?$/s);
      const dirName = bodyMatch?.[1] ?? '';
      const rest = (bodyMatch?.[2] ?? '').trim();

      if (dirName === 'ifdef' || dirName === 'ifndef') {
        const macroName = rest.split(/\s+/)[0] ?? '';
        const defined = macros.has(macroName);
        const take = dirName === 'ifdef' ? defined : !defined;
        const parent = isActive();
        condStack.push({ parentActive: parent, active: parent && take, matched: take });
        if (nlText) stage1.push({ kind: 'ws', text: nlText });
        continue;
      }

      if (dirName === 'if') {
        const parent = isActive();
        const take = rest !== '0' && rest !== 'false';
        condStack.push({ parentActive: parent, active: parent && take, matched: take });
        if (nlText) stage1.push({ kind: 'ws', text: nlText });
        continue;
      }

      if (dirName === 'elif') {
        const top = condStack[condStack.length - 1];
        if (top) {
          const take = !top.matched && rest !== '0' && rest !== 'false';
          top.active = top.parentActive && take;
          if (take) top.matched = true;
        }
        if (nlText) stage1.push({ kind: 'ws', text: nlText });
        continue;
      }

      if (dirName === 'else') {
        const top = condStack[condStack.length - 1];
        if (top) {
          top.active = top.parentActive && !top.matched;
          top.matched = true;
        }
        if (nlText) stage1.push({ kind: 'ws', text: nlText });
        continue;
      }

      if (dirName === 'endif') {
        condStack.pop();
        if (nlText) stage1.push({ kind: 'ws', text: nlText });
        continue;
      }

      if (!isActive()) {
        if (nlText) stage1.push({ kind: 'ws', text: nlText });
        continue;
      }

      if (dirName === 'pragma') {
        if (nlText) stage1.push({ kind: 'ws', text: nlText });
        continue;
      }

      if (dirName === 'undef') {
        const name = rest.split(/\s+/)[0];
        if (name) macros.delete(name);
        if (nlText) stage1.push({ kind: 'ws', text: nlText });
        continue;
      }

      if (dirName === 'define') {
        const fnMatch = rest.match(/^([A-Za-z_]\w*)\(([^)]*)\)(?:\s+(.*))?$/s);
        if (fnMatch) {
          const name = fnMatch[1];
          const params = fnMatch[2]
            .split(',')
            .map((p) => p.trim())
            .filter(Boolean);
          const bodyStr = (fnMatch[3] ?? '').trim();
          macros.set(name, { params, body: tokenizeSnippet(bodyStr) });
        } else {
          const objMatch = rest.match(/^([A-Za-z_]\w*)(?:\s+(.*))?$/s);
          if (objMatch) {
            const name = objMatch[1];
            const bodyStr = (objMatch[2] ?? '').trim();
            macros.set(name, { params: null, body: tokenizeSnippet(bodyStr) });
          }
        }
        if (nlText) stage1.push({ kind: 'ws', text: nlText });
        continue;
      }

      // Preserve `#include` etc.
      stage1.push(t);
      continue;
    }

    if (!isActive()) {
      const nl = preserveNewlines([t], 0, 0);
      if (nl) stage1.push({ kind: 'ws', text: nl });
      continue;
    }

    stage1.push(t);
  }

  let expanded = stage1;
  for (let pass = 0; pass < 10; pass++) {
    const res = expandMacroTokensOnce(expanded, macros);
    expanded = res.tokens;
    if (!res.changed || expanded.length > 80000) break;
  }

  return expanded;
}

export function expandEnums(tokens: CppToken[]): CppToken[] {
  const enumAliases = new Map<string, CppToken[]>();
  const scopedEnumMembers = new Map<string, Set<string>>();
  const stage1: CppToken[] = [];
  let i = 0;

  while (i < tokens.length) {
    const t = tokens[i];
    if (t.kind === 'ident' && t.text === 'enum') {
      let cur = nextCodeIdx(tokens, i + 1);
      const isEnumClass = tokens[cur]?.kind === 'ident' && tokens[cur].text === 'class';
      if (isEnumClass) cur = nextCodeIdx(tokens, cur + 1);

      let enumName: string | null = null;
      if (tokens[cur]?.kind === 'ident') {
        enumName = tokens[cur].text;
        cur = nextCodeIdx(tokens, cur + 1);
      }

      // Optional `: UnderlyingType`
      if (tokens[cur]?.text === ':') {
        cur = nextCodeIdx(tokens, cur + 1);
        while (cur < tokens.length && tokens[cur].text !== '{' && tokens[cur].text !== ';') cur++;
      }

      if (cur < tokens.length && tokens[cur].text === '{') {
        const closeB = findMatchingDelim(tokens, cur, '{', '}');
        if (closeB !== -1) {
          const afterB = nextCodeIdx(tokens, closeB + 1);
          const entries = splitTopLevelCommas(tokens.slice(cur + 1, closeB));
          const members = new Set<string>();
          const declTokens: CppToken[] = [];
          let prevExpr: CppToken[] | null = null;
          let autoVal = 0;

          for (const entry of entries) {
            const clean = entry.filter((x) => !isTrivia(x));
            if (clean.length === 0 || clean[0].kind !== 'ident') continue;
            const mName = clean[0].text;
            members.add(mName);
            const eqIdx = clean.findIndex((x) => x.text === '=');
            let valTokens: CppToken[];
            if (eqIdx !== -1 && eqIdx + 1 < clean.length) {
              valTokens = clean.slice(eqIdx + 1);
              prevExpr = valTokens;
              if (valTokens.length === 1 && valTokens[0].kind === 'num') {
                const parsed = Number.parseInt(valTokens[0].text, 10);
                if (!Number.isNaN(parsed)) {
                  autoVal = parsed + 1;
                  prevExpr = null;
                }
              }
            } else if (prevExpr) {
              valTokens = [
                { kind: 'punct', text: '(' },
                ...prevExpr,
                { kind: 'punct', text: ')' },
                { kind: 'op', text: '+' },
                { kind: 'num', text: '1' },
              ];
              prevExpr = valTokens;
            } else {
              valTokens = [{ kind: 'num', text: String(autoVal) }];
              autoVal++;
            }

            if (declTokens.length > 0) {
              declTokens.push({ kind: 'punct', text: ',' });
              declTokens.push({ kind: 'ws', text: ' ' });
            }
            declTokens.push({ kind: 'ident', text: mName });
            declTokens.push({ kind: 'ws', text: ' ' });
            declTokens.push({ kind: 'op', text: '=' });
            declTokens.push({ kind: 'ws', text: ' ' });
            declTokens.push(...valTokens);
          }

          if (enumName) {
            enumAliases.set(enumName, [{ kind: 'ident', text: 'int' }]);
            if (isEnumClass) {
              scopedEnumMembers.set(enumName, members);
            }
          }

          const endSemi = tokens[afterB]?.text === ';' ? afterB : closeB;
          const nl = preserveNewlines(tokens, i, endSemi);
          if (declTokens.length > 0) {
            stage1.push({ kind: 'ident', text: 'const' });
            stage1.push({ kind: 'ws', text: ' ' });
            stage1.push({ kind: 'ident', text: 'int' });
            stage1.push({ kind: 'ws', text: ' ' });
            stage1.push(...declTokens);
            stage1.push({ kind: 'punct', text: ';' });
          }
          if (nl) stage1.push({ kind: 'ws', text: nl });
          i = endSemi + 1;
          continue;
        }
      }
    }

    stage1.push(t);
    i++;
  }

  if (enumAliases.size === 0 && scopedEnumMembers.size === 0) return stage1;

  const out: CppToken[] = [];
  let k = 0;
  while (k < stage1.length) {
    const t = stage1[k];
    if (t.kind === 'ident' && scopedEnumMembers.has(t.text)) {
      const scopeIdx = nextCodeIdx(stage1, k + 1);
      const memIdx = nextCodeIdx(stage1, scopeIdx + 1);
      if (
        stage1[scopeIdx]?.text === '::' &&
        memIdx < stage1.length &&
        stage1[memIdx].kind === 'ident' &&
        scopedEnumMembers.get(t.text)!.has(stage1[memIdx].text)
      ) {
        const nl = preserveNewlines(stage1, k, memIdx);
        out.push({ kind: 'ident', text: stage1[memIdx].text });
        if (nl) out.push({ kind: 'ws', text: nl });
        k = memIdx + 1;
        continue;
      }
    }
    if (t.kind === 'ident' && enumAliases.has(t.text)) {
      const prev = prevCodeIdx(stage1, k - 1);
      const prevTxt = prev >= 0 ? stage1[prev].text : '';
      if (prevTxt !== '.' && prevTxt !== '->') {
        out.push({ kind: 'ident', text: 'int' });
        k++;
        continue;
      }
    }
    out.push(t);
    k++;
  }
  return out;
}

export function expandTypeAliases(tokens: CppToken[]): CppToken[] {
  const aliases = new Map<string, CppToken[]>();
  const out: CppToken[] = [];
  let i = 0;

  const substituteAliases = (slice: CppToken[]): CppToken[] => {
    if (aliases.size === 0) return slice;
    const res: CppToken[] = [];
    for (let k = 0; k < slice.length; k++) {
      const tok = slice[k];
      if (tok.kind === 'ident' && aliases.has(tok.text)) {
        const prev = prevCodeIdx(slice, k - 1);
        const prevTxt = prev >= 0 ? slice[prev].text : '';
        if (prevTxt !== '.' && prevTxt !== '->') {
          res.push(...aliases.get(tok.text)!.map((a) => ({ ...a })));
          continue;
        }
      }
      res.push(tok);
    }
    return res;
  };

  while (i < tokens.length) {
    const t = tokens[i];

    // `typedef <type...> <alias>;`
    if (t.kind === 'ident' && t.text === 'typedef') {
      let endSemi = i + 1;
      let bDepth = 0;
      let pDepth = 0;
      let aDepth = 0;
      while (endSemi < tokens.length) {
        const ct = tokens[endSemi];
        if (ct.text === '{') bDepth++;
        else if (ct.text === '}') bDepth = Math.max(0, bDepth - 1);
        else if (ct.text === '(') pDepth++;
        else if (ct.text === ')') pDepth = Math.max(0, pDepth - 1);
        else if (ct.text === '<' && pDepth === 0) aDepth++;
        else if (ct.text === '>' && pDepth === 0 && aDepth > 0) aDepth--;
        else if (ct.text === '>>' && pDepth === 0 && aDepth > 0) aDepth = Math.max(0, aDepth - 2);
        else if (ct.text === ';' && bDepth === 0 && pDepth === 0 && aDepth === 0) break;
        endSemi++;
      }
      if (endSemi < tokens.length && tokens[endSemi].text === ';') {
        const inner = tokens.slice(i + 1, endSemi);
        const hasBraces = inner.some((x) => x.text === '{');
        const hasParenFn = inner.some((x) => x.text === '(');
        if (!hasBraces && !hasParenFn) {
          const lastCode = prevCodeIdx(inner, inner.length - 1);
          if (lastCode > 0 && inner[lastCode].kind === 'ident') {
            const aliasName = inner[lastCode].text;
            const target = substituteAliases(inner.slice(0, lastCode)).filter((x, idx, arr) => {
              if (x.kind === 'ws' && (idx === 0 || idx === arr.length - 1)) return false;
              return true;
            });
            aliases.set(aliasName, target);
            const nl = preserveNewlines(tokens, i, endSemi);
            if (nl) out.push({ kind: 'ws', text: nl });
            i = endSemi + 1;
            continue;
          }
        }
      }
    }

    // `using <alias> = <type...>;` (not `using namespace ...`)
    if (t.kind === 'ident' && t.text === 'using') {
      const nameIdx = nextCodeIdx(tokens, i + 1);
      const eqIdx = nextCodeIdx(tokens, nameIdx + 1);
      if (
        nameIdx < tokens.length &&
        tokens[nameIdx].kind === 'ident' &&
        tokens[nameIdx].text !== 'namespace' &&
        eqIdx < tokens.length &&
        tokens[eqIdx].text === '='
      ) {
        let endSemi = eqIdx + 1;
        let bDepth = 0;
        let pDepth = 0;
        let aDepth = 0;
        while (endSemi < tokens.length) {
          const ct = tokens[endSemi];
          if (ct.text === '{') bDepth++;
          else if (ct.text === '}') bDepth = Math.max(0, bDepth - 1);
          else if (ct.text === '(') pDepth++;
          else if (ct.text === ')') pDepth = Math.max(0, pDepth - 1);
          else if (ct.text === '<' && pDepth === 0) aDepth++;
          else if (ct.text === '>' && pDepth === 0 && aDepth > 0) aDepth--;
          else if (ct.text === '>>' && pDepth === 0 && aDepth > 0) aDepth = Math.max(0, aDepth - 2);
          else if (ct.text === ';' && bDepth === 0 && pDepth === 0 && aDepth === 0) break;
          endSemi++;
        }
        if (endSemi < tokens.length && tokens[endSemi].text === ';') {
          const aliasName = tokens[nameIdx].text;
          const target = substituteAliases(tokens.slice(eqIdx + 1, endSemi)).filter(
            (x, idx, arr) => !(x.kind === 'ws' && (idx === 0 || idx === arr.length - 1)),
          );
          aliases.set(aliasName, target);
          const nl = preserveNewlines(tokens, i, endSemi);
          if (nl) out.push({ kind: 'ws', text: nl });
          i = endSemi + 1;
          continue;
        }
      }
    }

    if (t.kind === 'ident' && aliases.has(t.text)) {
      const prev = prevCodeIdx(tokens, i - 1);
      const prevTxt = prev >= 0 ? tokens[prev].text : '';
      if (prevTxt !== '.' && prevTxt !== '->') {
        const next = nextCodeIdx(tokens, i + 1);
        // Expand alias unless it's being shadowed as a local variable name after a type
        out.push(...aliases.get(t.text)!.map((a) => ({ ...a })));
        const after = tokens[next];
        if (after && (after.kind === 'ident' || after.kind === 'num')) {
          out.push({ kind: 'ws', text: ' ' });
        }
        i++;
        continue;
      }
    }

    out.push(t);
    i++;
  }

  return out;
}

export function extractAndLowerUserStructs(
  tokens: CppToken[],
  specs: Map<string, CppExtTypeSpec>,
  canonicalTypeFromTokens: (
    raw: CppToken[],
    specs: Map<string, CppExtTypeSpec>,
  ) => { canonical: string; display: string },
  resolveTemplatesFn: (tokens: CppToken[], specs: Map<string, CppExtTypeSpec>) => CppToken[],
): CppToken[] {
  const structMethods = new Map<string, Set<string>>();
  const structFieldsMap = new Map<string, Set<string>>();
  const structNames = new Set<string>();
  const stage1: CppToken[] = [];
  let i = 0;

  while (i < tokens.length) {
    const t = tokens[i];
    const isTypedefStruct =
      t.kind === 'ident' &&
      t.text === 'typedef' &&
      tokens[nextCodeIdx(tokens, i + 1)]?.text === 'struct';

    if (
      isTypedefStruct ||
      (t.kind === 'ident' && (t.text === 'struct' || t.text === 'class'))
    ) {
      let cur = nextCodeIdx(tokens, i + 1);
      if (isTypedefStruct) cur = nextCodeIdx(tokens, cur + 1);

      let structName: string | null = null;
      if (tokens[cur]?.kind === 'ident') {
        structName = tokens[cur].text;
        cur = nextCodeIdx(tokens, cur + 1);
      }

      if (cur < tokens.length && tokens[cur].text === '{') {
        const closeB = findMatchingDelim(tokens, cur, '{', '}');
        if (closeB !== -1) {
          // Find trailing declarators or alias before `;`
          let semiIdx = closeB + 1;
          while (semiIdx < tokens.length && tokens[semiIdx].text !== ';') semiIdx++;
          if (semiIdx < tokens.length) {
            const afterBraceTokens = tokens
              .slice(closeB + 1, semiIdx)
              .filter((x) => !isTrivia(x));
            if (isTypedefStruct && afterBraceTokens.length > 0 && afterBraceTokens[0].kind === 'ident') {
              structName = afterBraceTokens[0].text;
            }
            if (structName) {
              const fields: CppStructField[] = [];
              const fieldNames = new Set<string>();
              const methodNames = new Set<string>();
              const ctorArities = new Set<number>();
              const hoistedMethods: CppToken[] = [];

              type RawMemberEntry =
                | {
                    kind: 'method';
                    name: string;
                    isCtor: boolean;
                    retToks: CppToken[];
                    rawParams: CppToken[];
                    initListToks: CppToken[];
                    bodyToks: CppToken[];
                  }
                | { kind: 'field'; declSlice: CppToken[] };

              const entries: RawMemberEntry[] = [];
              const body = tokens.slice(cur + 1, closeB);
              let bi = 0;

              while (bi < body.length) {
                const bt = body[bi];
                if (isTrivia(bt)) {
                  bi++;
                  continue;
                }
                // Access specifier `public:` / `private:` / `protected:`
                if (
                  bt.kind === 'ident' &&
                  (bt.text === 'public' || bt.text === 'private' || bt.text === 'protected') &&
                  body[nextCodeIdx(body, bi + 1)]?.text === ':'
                ) {
                  bi = nextCodeIdx(body, bi + 1) + 1;
                  continue;
                }

                // Scan statement up to `;` or function `{...}`
                let scan = bi;
                let parenOpen = -1;
                let paramClose = -1;
                let seenEq = false;
                let pDepth = 0;
                while (scan < body.length) {
                  const st = body[scan];
                  if (st.text === '=' && pDepth === 0) seenEq = true;
                  if (st.text === '(') {
                    if (parenOpen === -1 && !seenEq && pDepth === 0) parenOpen = scan;
                    pDepth++;
                  } else if (st.text === ')') {
                    pDepth = Math.max(0, pDepth - 1);
                    if (parenOpen !== -1 && pDepth === 0 && paramClose === -1) {
                      paramClose = scan;
                    }
                  }
                  if (pDepth === 0 && st.text === ';') break;
                  if (pDepth === 0 && st.text === '{') {
                    if (parenOpen !== -1 && paramClose !== -1) break;
                    if (seenEq) {
                      const innerClose = findMatchingDelim(body, scan, '{', '}');
                      if (innerClose !== -1) {
                        scan = innerClose + 1;
                        continue;
                      }
                    }
                    break;
                  }
                  scan++;
                }

                if (scan < body.length && body[scan].text === '{' && parenOpen !== -1 && paramClose !== -1) {
                  const methodClose = findMatchingDelim(body, scan, '{', '}');
                  if (methodClose !== -1) {
                    const headerBeforeP = body
                      .slice(bi, parenOpen)
                      .filter((x) => !isTrivia(x) && x.text !== 'inline' && x.text !== 'virtual');
                    const mNameTok = headerBeforeP[headerBeforeP.length - 1];
                    const retToks = headerBeforeP.slice(0, -1);
                    const isCtor = mNameTok?.text === structName && retToks.length === 0;

                    if (mNameTok && mNameTok.kind === 'ident') {
                      const rawParams = body.slice(parenOpen + 1, paramClose);
                      const initListToks = body.slice(paramClose + 1, scan);
                      const bodyToks = body.slice(scan + 1, methodClose);
                      entries.push({
                        kind: 'method',
                        name: mNameTok.text,
                        isCtor,
                        retToks,
                        rawParams,
                        initListToks,
                        bodyToks,
                      });
                    }
                    bi = methodClose + 1;
                    continue;
                  }
                }

                // Field declaration up to `;`
                let semi = bi;
                let aDepth = 0;
                pDepth = 0;
                let brDepth = 0;
                while (semi < body.length) {
                  const st = body[semi];
                  if (st.text === '(') pDepth++;
                  else if (st.text === ')') pDepth = Math.max(0, pDepth - 1);
                  else if (st.text === '{') brDepth++;
                  else if (st.text === '}') brDepth = Math.max(0, brDepth - 1);
                  else if (st.text === '<' && pDepth === 0 && brDepth === 0) aDepth++;
                  else if (st.text === '>' && pDepth === 0 && brDepth === 0 && aDepth > 0) aDepth--;
                  else if (st.text === '>>' && pDepth === 0 && brDepth === 0 && aDepth > 0)
                    aDepth = Math.max(0, aDepth - 2);
                  else if (st.text === ';' && aDepth === 0 && pDepth === 0 && brDepth === 0) break;
                  semi++;
                }

                if (semi < body.length) {
                  entries.push({ kind: 'field', declSlice: body.slice(bi, semi) });
                  bi = semi + 1;
                  continue;
                }
                bi++;
              }

              // Pass A: collect all fields first so methods defined before fields still resolve them
              for (const ent of entries) {
                if (ent.kind !== 'field') continue;
                const commaGroups = splitTopLevelCommas(ent.declSlice);
                if (commaGroups.length === 0) continue;
                const firstGroup = commaGroups[0];
                const eqIdx = firstGroup.findIndex((x) => x.text === '=');
                const head = eqIdx === -1 ? firstGroup : firstGroup.slice(0, eqIdx);
                const lastIdentIdx = prevCodeIdx(head, head.length - 1);
                if (lastIdentIdx > 0 && head[lastIdentIdx].kind === 'ident') {
                  const typeSlice = head.slice(0, lastIdentIdx);
                  const typeResolved = canonicalTypeFromTokens(typeSlice, specs);
                  const firstFieldName = head[lastIdentIdx].text;
                  fields.push({
                    name: firstFieldName,
                    typeName: typeResolved.canonical,
                    defaultTokens: eqIdx !== -1 ? firstGroup.slice(eqIdx + 1) : undefined,
                  });
                  fieldNames.add(firstFieldName);

                  for (let g = 1; g < commaGroups.length; g++) {
                    const grp = commaGroups[g];
                    const gEq = grp.findIndex((x) => x.text === '=');
                    const gHead = (gEq === -1 ? grp : grp.slice(0, gEq)).filter(
                      (x) => !isTrivia(x) && x.text !== '*' && x.text !== '&',
                    );
                    if (gHead.length > 0 && gHead[0].kind === 'ident') {
                      const fn = gHead[0].text;
                      fields.push({
                        name: fn,
                        typeName: typeResolved.canonical,
                        defaultTokens: gEq !== -1 ? grp.slice(gEq + 1) : undefined,
                      });
                      fieldNames.add(fn);
                    }
                  }
                }
              }

              // Pass B: lower methods & constructors
              const isLocalTypeTok = (txt: string) =>
                txt === 'int' ||
                txt === 'long' ||
                txt === 'short' ||
                txt === 'char' ||
                txt === 'bool' ||
                txt === 'float' ||
                txt === 'double' ||
                txt === 'signed' ||
                txt === 'unsigned' ||
                txt === 'auto' ||
                txt === 'const' ||
                txt.startsWith('__cf_');

              const rewriteMemberRefs = (
                srcToks: CppToken[],
                shadowedParams: Set<string>,
              ): CppToken[] => {
                const res: CppToken[] = [];
                const shadowStack: Array<Set<string>> = [new Set(shadowedParams)];
                const isShadowed = (name: string) =>
                  shadowStack.some((s) => s.has(name));
                for (let mb = 0; mb < srcToks.length; mb++) {
                  const mt = srcToks[mb];
                  if (mt.text === '{') {
                    shadowStack.push(new Set());
                    res.push(mt);
                    continue;
                  }
                  if (mt.text === '}') {
                    if (shadowStack.length > 1) shadowStack.pop();
                    res.push(mt);
                    continue;
                  }
                  if (
                    mt.kind === 'ident' &&
                    mt.text === 'this' &&
                    srcToks[nextCodeIdx(srcToks, mb + 1)]?.text === '->'
                  ) {
                    res.push({ kind: 'ident', text: '__cf_self' });
                    res.push({ kind: 'punct', text: '.' });
                    mb = nextCodeIdx(srcToks, mb + 1);
                    continue;
                  }
                  if (mt.kind === 'ident' && fieldNames.has(mt.text)) {
                    const prev = prevCodeIdx(srcToks, mb - 1);
                    const prevTxt = prev >= 0 ? srcToks[prev].text : '';
                    if (prevTxt === '.' || prevTxt === '->') {
                      res.push(mt);
                      continue;
                    }
                    if (isLocalTypeTok(prevTxt)) {
                      shadowStack[shadowStack.length - 1].add(mt.text);
                      res.push(mt);
                      continue;
                    }
                    if (!isShadowed(mt.text)) {
                      res.push({ kind: 'ident', text: '__cf_self' });
                      res.push({ kind: 'punct', text: '.' });
                      res.push(mt);
                      continue;
                    }
                  }
                  res.push(mt);
                }
                return res;
              };

              const collapseSingleLine = (arr: CppToken[]): CppToken[] =>
                arr.map((x) =>
                  x.kind === 'ws' && x.text.includes('\n') ? { kind: 'ws' as const, text: ' ' } : x,
                );

              for (const ent of entries) {
                if (ent.kind !== 'method') continue;
                const resolvedParams = resolveTemplatesFn(ent.rawParams, specs);
                const paramGroups =
                  nextCodeIdx(resolvedParams, 0) < resolvedParams.length
                    ? splitTopLevelCommas(resolvedParams)
                    : [];
                const paramNames = new Set<string>();
                for (const grp of paramGroups) {
                  const codeParts = grp.filter((x) => !isTrivia(x) && x.text !== '=');
                  // Find parameter name (last ident before optional `= default`)
                  const eqPos = grp.findIndex((x) => x.text === '=');
                  const head = eqPos === -1 ? grp : grp.slice(0, eqPos);
                  const lastId = prevCodeIdx(head, head.length - 1);
                  if (lastId >= 0 && head[lastId].kind === 'ident') {
                    paramNames.add(head[lastId].text);
                  } else if (codeParts.length > 0 && codeParts[codeParts.length - 1].kind === 'ident') {
                    paramNames.add(codeParts[codeParts.length - 1].text);
                  }
                }

                if (ent.isCtor) {
                  const arity = paramGroups.length;
                  ctorArities.add(arity);

                  const initAssignTokens: CppToken[] = [];
                  const colonPos = nextCodeIdx(ent.initListToks, 0);
                  if (colonPos < ent.initListToks.length && ent.initListToks[colonPos].text === ':') {
                    const initGroups = splitTopLevelCommas(ent.initListToks.slice(colonPos + 1));
                    for (const grp of initGroups) {
                      const fIdx = nextCodeIdx(grp, 0);
                      const fTok = grp[fIdx];
                      const openIdx = nextCodeIdx(grp, fIdx + 1);
                      if (
                        fTok?.kind === 'ident' &&
                        (grp[openIdx]?.text === '(' || grp[openIdx]?.text === '{')
                      ) {
                        const oCh = grp[openIdx].text;
                        const cCh = oCh === '(' ? ')' : '}';
                        const clIdx = findMatchingDelim(grp, openIdx, oCh, cCh);
                        if (clIdx !== -1) {
                          const exprInner = rewriteMemberRefs(
                            grp.slice(openIdx + 1, clIdx),
                            paramNames,
                          );
                          initAssignTokens.push(
                            { kind: 'ident', text: '__cf_self' },
                            { kind: 'punct', text: '.' },
                            { kind: 'ident', text: fTok.text },
                            { kind: 'op', text: '=' },
                            { kind: 'punct', text: '(' },
                            ...exprInner,
                            { kind: 'punct', text: ')' },
                            { kind: 'punct', text: ';' },
                            { kind: 'ws', text: ' ' },
                          );
                        }
                      }
                    }
                  }

                  const rewrittenCtorBody = collapseSingleLine(
                    rewriteMemberRefs(ent.bodyToks, paramNames),
                  );

                  hoistedMethods.push(
                    { kind: 'ident', text: structName },
                    { kind: 'ws', text: ' ' },
                    { kind: 'ident', text: `__cf_ctor_${structName}_${arity}` },
                    { kind: 'punct', text: '(' },
                    ...collapseSingleLine(resolvedParams),
                    { kind: 'punct', text: ')' },
                    { kind: 'punct', text: '{' },
                    { kind: 'ident', text: structName },
                    { kind: 'ws', text: ' ' },
                    { kind: 'ident', text: '__cf_self' },
                    { kind: 'punct', text: ';' },
                    { kind: 'ws', text: ' ' },
                    ...collapseSingleLine(initAssignTokens),
                    ...rewrittenCtorBody,
                    { kind: 'ws', text: ' ' },
                    { kind: 'ident', text: 'return' },
                    { kind: 'ws', text: ' ' },
                    { kind: 'ident', text: '__cf_self' },
                    { kind: 'punct', text: ';' },
                    { kind: 'punct', text: '}' },
                  );
                } else {
                  methodNames.add(ent.name);
                  const resolvedRet = resolveTemplatesFn(ent.retToks, specs);
                  const rewrittenBody = collapseSingleLine(
                    rewriteMemberRefs(ent.bodyToks, paramNames),
                  );
                  hoistedMethods.push(
                    ...collapseSingleLine(resolvedRet),
                    { kind: 'ws', text: ' ' },
                    { kind: 'ident', text: `__cf_m_${structName}_${ent.name}` },
                    { kind: 'punct', text: '(' },
                    { kind: 'ident', text: structName },
                    { kind: 'ws', text: ' ' },
                    { kind: 'ident', text: '__cf_self' },
                  );
                  if (nextCodeIdx(resolvedParams, 0) < resolvedParams.length) {
                    hoistedMethods.push({ kind: 'punct', text: ',' });
                    hoistedMethods.push({ kind: 'ws', text: ' ' });
                    hoistedMethods.push(...collapseSingleLine(resolvedParams));
                  }
                  hoistedMethods.push(
                    { kind: 'punct', text: ')' },
                    { kind: 'punct', text: '{' },
                    ...rewrittenBody,
                    { kind: 'punct', text: '}' },
                  );
                }
              }

              structNames.add(structName);
              structFieldsMap.set(structName, fieldNames);
              structMethods.set(structName, methodNames);
              const ctorMapTarget = ctorArities;
              specs.set(structName, {
                canonicalName: structName,
                displayName: structName,
                kind: 'struct',
                structFields: fields,
              });
              if (ctorMapTarget.size > 0) {
                specs.set(`__cf_ctor_meta__${structName}`, {
                  canonicalName: `__cf_ctor_meta__${structName}`,
                  displayName: structName,
                  kind: 'auto',
                  tupleTypes: [...ctorMapTarget].map(String),
                });
              }

              const nl = preserveNewlines(tokens, i, semiIdx);
              if (hoistedMethods.length > 0) {
                stage1.push(...hoistedMethods);
              }
              if (!isTypedefStruct && afterBraceTokens.length > 0) {
                stage1.push({ kind: 'ident', text: structName });
                stage1.push({ kind: 'ws', text: ' ' });
                stage1.push(...afterBraceTokens);
                stage1.push({ kind: 'punct', text: ';' });
              }
              if (nl) stage1.push({ kind: 'ws', text: nl });
              i = semiIdx + 1;
              continue;
            }
          }
        }
      }
    }

    stage1.push(t);
    i++;
  }

  if (structNames.size === 0) return stage1;

  // Recover per-struct constructor arities from specs metadata and clean up helper entry
  const structCtors = new Map<string, Set<number>>();
  for (const sn of structNames) {
    const metaKey = `__cf_ctor_meta__${sn}`;
    const meta = specs.get(metaKey);
    if (meta?.tupleTypes) {
      structCtors.set(sn, new Set(meta.tupleTypes.map((n) => Number(n))));
      specs.delete(metaKey);
    }
  }

  // Second pass: strip `struct StructName` -> `StructName`, rewrite struct constructors, and rewrite `expr.method(...)`
  const varTypes = new Map<string, string>();
  const extractPostfix = (buf: CppToken[]): CppToken[] | null => {
    let end = buf.length - 1;
    while (end >= 0 && isTrivia(buf[end])) end--;
    if (end < 0) return null;
    let cur = end;
    while (cur >= 0) {
      const tok = buf[cur];
      if (isTrivia(tok)) {
        cur--;
        continue;
      }
      if (tok.kind === 'punct' && (tok.text === ')' || tok.text === ']')) {
        const closeCh = tok.text;
        const openCh = closeCh === ')' ? '(' : '[';
        let depth = 1;
        let p = cur - 1;
        while (p >= 0 && depth > 0) {
          if (buf[p].text === closeCh) depth++;
          else if (buf[p].text === openCh) depth--;
          p--;
        }
        if (depth !== 0) return null;
        const openIdx = p + 1;
        const prev = prevCodeIdx(buf, openIdx - 1);
        const prevTok = prev >= 0 ? buf[prev] : undefined;
        if (prevTok && (prevTok.kind === 'ident' || prevTok.text === ')' || prevTok.text === ']')) {
          cur = prev;
          continue;
        }
        const slice = buf.slice(openIdx);
        buf.length = openIdx;
        return slice;
      }
      if (tok.kind === 'ident') {
        const prev = prevCodeIdx(buf, cur - 1);
        const prevTok = prev >= 0 ? buf[prev] : undefined;
        if (prevTok && prevTok.text === '.') {
          cur = prev - 1;
          continue;
        }
        const slice = buf.slice(cur);
        buf.length = cur;
        return slice;
      }
      return null;
    }
    return null;
  };

  const out: CppToken[] = [];
  let k = 0;
  let pDepth2 = 0;

  while (k < stage1.length) {
    const t = stage1[k];
    if (t.text === '(') pDepth2++;
    else if (t.text === ')') pDepth2 = Math.max(0, pDepth2 - 1);

    // Strip `struct` before known struct name
    if (t.kind === 'ident' && t.text === 'struct') {
      const next = nextCodeIdx(stage1, k + 1);
      if (next < stage1.length && structNames.has(stage1[next].text)) {
        const nl = preserveNewlines(stage1, k, next - 1);
        if (nl) out.push({ kind: 'ws', text: nl });
        k = next;
        continue;
      }
    }

    // Track variable declarations and rewrite custom struct constructor invocations
    if (t.kind === 'ident' && structNames.has(t.text)) {
      const ctors = structCtors.get(t.text);
      const next = nextCodeIdx(stage1, k + 1);
      const prev = prevCodeIdx(stage1, k - 1);
      const prevTok = prev >= 0 ? stage1[prev] : undefined;
      const isCastOrDecl =
        !prevTok ||
        (prevTok.text !== '.' && prevTok.text !== '->' && prevTok.text !== '__cf_ctor_skip');

      // Temporary constructor: `StructName(args)` or `StructName{args}`
      if (isCastOrDecl && ctors && (stage1[next]?.text === '(' || stage1[next]?.text === '{')) {
        const openCh = stage1[next].text;
        const closeCh = openCh === '(' ? ')' : '}';
        const closeIdx = findMatchingDelim(stage1, next, openCh, closeCh);
        if (closeIdx !== -1) {
          const inner = stage1.slice(next + 1, closeIdx);
          const arity = nextCodeIdx(inner, 0) < inner.length ? splitTopLevelCommas(inner).length : 0;
          if (ctors.has(arity)) {
            const nl = preserveNewlines(stage1, k, next);
            out.push({ kind: 'ident', text: `__cf_ctor_${t.text}_${arity}` });
            out.push({ kind: 'punct', text: '(' });
            if (nl) out.push({ kind: 'ws', text: nl });
            out.push(...inner);
            out.push({ kind: 'punct', text: ')' });
            k = closeIdx + 1;
            continue;
          }
        }
      }

      if (next < stage1.length && stage1[next].kind === 'ident') {
        const varTok = stage1[next];
        const afterNext = nextCodeIdx(stage1, next + 1);
        const afterTok = afterNext < stage1.length ? stage1[afterNext] : undefined;
        if (
          afterTok &&
          (afterTok.text === ';' ||
            afterTok.text === '=' ||
            afterTok.text === '(' ||
            afterTok.text === '{' ||
            afterTok.text === ',' ||
            afterTok.text === ')')
        ) {
          varTypes.set(varTok.text, t.text);
        }

        // Constructor calls on variable declaration: `StructName v(args);` or `StructName v;`
        if (
          ctors &&
          pDepth2 === 0 &&
          !varTok.text.startsWith('__cf_ctor_') &&
          !varTok.text.startsWith('__cf_m_') &&
          varTok.text !== '__cf_self'
        ) {
          if (afterTok && (afterTok.text === '(' || afterTok.text === '{')) {
            const openCh = afterTok.text;
            const closeCh = openCh === '(' ? ')' : '}';
            const closeIdx = findMatchingDelim(stage1, afterNext, openCh, closeCh);
            const afterClose = closeIdx !== -1 ? stage1[nextCodeIdx(stage1, closeIdx + 1)] : undefined;
            if (
              closeIdx !== -1 &&
              afterClose?.text !== '{' &&
              afterClose?.text !== ':'
            ) {
              const inner = stage1.slice(afterNext + 1, closeIdx);
              const arity =
                nextCodeIdx(inner, 0) < inner.length ? splitTopLevelCommas(inner).length : 0;
              if (ctors.has(arity)) {
                const nl = preserveNewlines(stage1, k, afterNext);
                out.push(t, { kind: 'ws', text: ' ' }, varTok, { kind: 'op', text: '=' });
                out.push({ kind: 'ident', text: `__cf_ctor_${t.text}_${arity}` });
                out.push({ kind: 'punct', text: '(' });
                if (nl) out.push({ kind: 'ws', text: nl });
                out.push(...inner);
                out.push({ kind: 'punct', text: ')' });
                k = closeIdx + 1;
                continue;
              }
            }
          } else if (
            afterTok &&
            (afterTok.text === ';' || afterTok.text === ',') &&
            ctors.has(0) &&
            prevTok?.text !== 'return'
          ) {
            out.push(
              t,
              { kind: 'ws', text: ' ' },
              varTok,
              { kind: 'op', text: '=' },
              { kind: 'ident', text: `__cf_ctor_${t.text}_0` },
              { kind: 'punct', text: '(' },
              { kind: 'punct', text: ')' },
            );
            k = next + 1;
            continue;
          }
        }
      }
    }

    // Rewrite `<expr>.method(args)` when `method` belongs to a struct
    if (t.kind === 'punct' && t.text === '.') {
      const memIdx = nextCodeIdx(stage1, k + 1);
      const openP = nextCodeIdx(stage1, memIdx + 1);
      if (
        memIdx < stage1.length &&
        stage1[memIdx].kind === 'ident' &&
        stage1[openP]?.text === '('
      ) {
        const mName = stage1[memIdx].text;
        const matchingStructs: string[] = [];
        for (const [sn, ms] of structMethods.entries()) {
          if (ms.has(mName)) matchingStructs.push(sn);
        }
        if (matchingStructs.length > 0) {
          const lhsSnapshotLen = out.length;
          const lhs = extractPostfix(out);
          if (lhs) {
            const firstIdent = lhs.find((x) => x.kind === 'ident')?.text;
            let resolvedStruct = firstIdent ? varTypes.get(firstIdent) : undefined;
            if (!resolvedStruct || !structMethods.get(resolvedStruct)?.has(mName)) {
              resolvedStruct = matchingStructs.length === 1 ? matchingStructs[0] : undefined;
            }
            if (resolvedStruct && structMethods.get(resolvedStruct)?.has(mName)) {
              const closeP = findMatchingDelim(stage1, openP, '(', ')');
              if (closeP !== -1) {
                const argSlice = stage1.slice(openP + 1, closeP);
                const hasArgs = nextCodeIdx(argSlice, 0) < argSlice.length;
                out.push({ kind: 'ident', text: `__cf_m_${resolvedStruct}_${mName}` });
                out.push({ kind: 'punct', text: '(' });
                out.push(...lhs);
                if (hasArgs) {
                  out.push({ kind: 'punct', text: ',' });
                  out.push({ kind: 'ws', text: ' ' });
                  out.push(...argSlice);
                }
                out.push({ kind: 'punct', text: ')' });
                k = closeP + 1;
                continue;
              }
            }
            // Restore out if not rewritten
            out.length = lhsSnapshotLen;
            out.push(...lhs);
          }
        }
      }
    }

    out.push(t);
    k++;
  }

  return out;
}

export function normalizeLambdas(tokens: CppToken[]): CppToken[] {
  const hoisted: CppToken[] = [];
  let lamCounter = 0;

  const inferLambdaReturnType = (bodyTokens: CppToken[]): string => {
    let hasReturnExpr = false;
    const isBoolOp = (txt: string) =>
      txt === '<' ||
      txt === '>' ||
      txt === '<=' ||
      txt === '>=' ||
      txt === '==' ||
      txt === '!=' ||
      txt === '&&' ||
      txt === '||' ||
      txt === 'true' ||
      txt === 'false';

    const inferExprType = (expr: CppToken[]): string => {
      const code = expr.filter((e) => !isTrivia(e));
      if (code.length === 0) return 'int';
      // Check for top-level ternary `cond ? thenExpr : elseExpr` and infer from branches
      let pDepth = 0;
      let bDepth = 0;
      let qIdx = -1;
      for (let k = 0; k < code.length; k++) {
        const tok = code[k];
        if (tok.text === '(') pDepth++;
        else if (tok.text === ')') pDepth = Math.max(0, pDepth - 1);
        else if (tok.text === '[') bDepth++;
        else if (tok.text === ']') bDepth = Math.max(0, bDepth - 1);
        else if (pDepth === 0 && bDepth === 0 && tok.text === '?') {
          qIdx = k;
          break;
        }
      }
      if (qIdx !== -1) {
        let qDepth = 0;
        pDepth = 0;
        bDepth = 0;
        let colonIdx = -1;
        for (let k = qIdx + 1; k < code.length; k++) {
          const tok = code[k];
          if (tok.text === '(') pDepth++;
          else if (tok.text === ')') pDepth = Math.max(0, pDepth - 1);
          else if (tok.text === '[') bDepth++;
          else if (tok.text === ']') bDepth = Math.max(0, bDepth - 1);
          else if (pDepth === 0 && bDepth === 0) {
            if (tok.text === '?') qDepth++;
            else if (tok.text === ':') {
              if (qDepth === 0) {
                colonIdx = k;
                break;
              }
              qDepth--;
            }
          }
        }
        if (colonIdx !== -1) {
          const tType = inferExprType(code.slice(qIdx + 1, colonIdx));
          const fType = inferExprType(code.slice(colonIdx + 1));
          if (tType === '__cf_string' || fType === '__cf_string') return '__cf_string';
          if (tType === 'double' || fType === 'double') return 'double';
          if (tType === 'bool' && fType === 'bool') return 'bool';
          return 'int';
        }
      }

      if (code.some((e) => e.kind === 'str')) return '__cf_string';
      if (code.some((e) => isBoolOp(e.text))) return 'bool';
      if (code.some((e) => e.kind === 'num' && e.text.includes('.'))) return 'double';
      return 'int';
    };

    for (let i = 0; i < bodyTokens.length; i++) {
      if (bodyTokens[i].kind === 'ident' && bodyTokens[i].text === 'return') {
        const next = nextCodeIdx(bodyTokens, i + 1);
        if (next >= bodyTokens.length || bodyTokens[next].text === ';') continue;
        hasReturnExpr = true;
        let end = next;
        while (end < bodyTokens.length && bodyTokens[end].text !== ';') end++;
        const inferred = inferExprType(bodyTokens.slice(next, end));
        if (inferred !== 'int') return inferred;
      }
    }
    return hasReturnExpr ? 'int' : 'void';
  };

  const out: CppToken[] = [];
  let i = 0;
  let lastIncludeEnd = 0;

  while (i < tokens.length) {
    const t = tokens[i];
    if (t.kind === 'prep') {
      out.push(t);
      lastIncludeEnd = out.length;
      i++;
      continue;
    }

    // Stateless lambda `[](params) [mutable] [-> ret] { body }`
    if (t.kind === 'punct' && t.text === '[') {
      const prev = prevCodeIdx(tokens, i - 1);
      const prevTok = prev >= 0 ? tokens[prev] : undefined;
      // Lambdas appear in expressions (after =, (, ,, return, :, ?), NOT after identifier/]/).
      const isExprPos =
        !prevTok ||
        (prevTok.kind !== 'ident' && prevTok.text !== ']' && prevTok.text !== ')');
      if (isExprPos) {
        const closeBr = findMatchingDelim(tokens, i, '[', ']');
        if (closeBr !== -1) {
          const captureSlice = tokens.slice(i + 1, closeBr).filter((x) => !isTrivia(x));
          const openP = nextCodeIdx(tokens, closeBr + 1);
          if (captureSlice.length === 0 && openP < tokens.length && tokens[openP].text === '(') {
            const closeP = findMatchingDelim(tokens, openP, '(', ')');
            if (closeP !== -1) {
              let scan = nextCodeIdx(tokens, closeP + 1);
              let explicitRet: CppToken[] | null = null;
              if (tokens[scan]?.text === 'mutable') scan = nextCodeIdx(tokens, scan + 1);
              if (tokens[scan]?.text === '->') {
                const retStart = scan + 1;
                let retEnd = retStart;
                while (retEnd < tokens.length && tokens[retEnd].text !== '{') retEnd++;
                explicitRet = tokens.slice(retStart, retEnd);
                scan = retEnd;
              }
              if (scan < tokens.length && tokens[scan].text === '{') {
                const closeBody = findMatchingDelim(tokens, scan, '{', '}');
                if (closeBody !== -1) {
                  const lamName = `__cf_lam${lamCounter++}`;
                  const paramTokens = tokens.slice(openP + 1, closeP);
                  const bodyTokens = tokens.slice(scan + 1, closeBody);
                  const retTokens = explicitRet
                    ? explicitRet
                    : [{ kind: 'ident' as const, text: inferLambdaReturnType(bodyTokens) }];

                  const collapse = (arr: CppToken[]) =>
                    arr.map((x) =>
                      x.kind === 'ws' && x.text.includes('\n')
                        ? { kind: 'ws' as const, text: ' ' }
                        : x,
                    );

                  hoisted.push(
                    ...collapse(retTokens),
                    { kind: 'ws', text: ' ' },
                    { kind: 'ident', text: lamName },
                    { kind: 'punct', text: '(' },
                    ...collapse(paramTokens),
                    { kind: 'punct', text: ')' },
                    { kind: 'punct', text: '{' },
                    ...collapse(bodyTokens),
                    { kind: 'punct', text: '}' },
                    { kind: 'ws', text: ' ' },
                  );

                  const nl = preserveNewlines(tokens, i, closeBody);
                  out.push({ kind: 'ident', text: lamName });
                  if (nl) out.push({ kind: 'ws', text: nl });
                  i = closeBody + 1;
                  continue;
                }
              }
            }
          }
        }
      }
    }

    out.push(t);
    i++;
  }

  if (hoisted.length === 0) return out;

  // Insert hoisted functions right after `using namespace std;` (if present) or after `#include`s on the same line (zero extra newlines)
  let insertPos = lastIncludeEnd;
  for (let idx = lastIncludeEnd; idx < out.length; idx++) {
    if (out[idx].kind === 'ident' && out[idx].text === 'using') {
      let semi = idx;
      while (semi < out.length && out[semi].text !== ';') semi++;
      if (semi < out.length) {
        insertPos = semi + 1;
        break;
      }
    }
    if (!isTrivia(out[idx])) break;
  }

  // Advance past any spaces/newlines right after insertPos so we prepend on the next code token's line without adding newlines
  while (insertPos < out.length && isTrivia(out[insertPos])) insertPos++;

  return [...out.slice(0, insertPos), ...hoisted, ...out.slice(insertPos)];
}

export function normalizePrimitiveReferences(
  tokens: CppToken[],
  specs?: Map<string, CppExtTypeSpec>,
): CppToken[] {
  const primTypes = new Set([
    'int',
    'long',
    'short',
    'char',
    'bool',
    'float',
    'double',
    'signed',
    'unsigned',
  ]);
  const isRefBaseType = (tok: CppToken | undefined): boolean =>
    Boolean(
      tok &&
        tok.kind === 'ident' &&
        (primTypes.has(tok.text) || tok.text.startsWith('__cf_') || Boolean(specs?.has(tok.text))),
    );
  const refParamsByFn = new Map<string, Set<number>>();
  const stage1: CppToken[] = [];
  let i = 0;

  while (i < tokens.length) {
    const t = tokens[i];
    if (t.kind === 'ident') {
      const openP = nextCodeIdx(tokens, i + 1);
      if (openP < tokens.length && tokens[openP].text === '(') {
        const prev = prevCodeIdx(tokens, i - 1);
        const prevTok = prev >= 0 ? tokens[prev] : undefined;
        // Possible function definition: `RetType fnName(params) {`
        if (
          t.text !== 'main' &&
          prevTok &&
          (prevTok.kind === 'ident' || prevTok.text === '*') &&
          prevTok.text !== 'return' &&
          prevTok.text !== 'else'
        ) {
          const closeP = findMatchingDelim(tokens, openP, '(', ')');
          if (closeP !== -1) {
            const openB = nextCodeIdx(tokens, closeP + 1);
            if (openB < tokens.length && tokens[openB].text === '{') {
              const closeB = findMatchingDelim(tokens, openB, '{', '}');
              if (closeB !== -1) {
                const fnName = t.text;
                const paramSlice = tokens.slice(openP + 1, closeP);
                const paramGroups = splitTopLevelCommas(paramSlice);
                const refIndices = new Set<number>();
                const refParamNames = new Set<string>();
                const newParamTokens: CppToken[] = [];

                for (let pIdx = 0; pIdx < paramGroups.length; pIdx++) {
                  const grp = paramGroups[pIdx];
                  if (pIdx > 0) {
                    newParamTokens.push({ kind: 'punct', text: ',' });
                  }
                  const hasConst = grp.some((x) => x.kind === 'ident' && x.text === 'const');
                  const ampIdx = grp.findIndex((x) => x.text === '&');
                  const codeParts = grp.filter((x) => !isTrivia(x));
                  const isSupportedRef =
                    !hasConst &&
                    ampIdx !== -1 &&
                    codeParts.length >= 2 &&
                    isRefBaseType(codeParts[0]);
                  const lastTok = codeParts[codeParts.length - 1];

                  if (isSupportedRef && lastTok?.kind === 'ident') {
                    refIndices.add(pIdx);
                    refParamNames.add(lastTok.text);
                    for (const pt of grp) {
                      if (pt.text === '&') {
                        newParamTokens.push({ kind: 'op', text: '*' });
                      } else if (pt === lastTok) {
                        newParamTokens.push({ kind: 'ident', text: `__cf_p_${lastTok.text}` });
                      } else {
                        newParamTokens.push(pt);
                      }
                    }
                  } else {
                    newParamTokens.push(...grp);
                  }
                }

                if (refIndices.size > 0) {
                  refParamsByFn.set(fnName, refIndices);
                  const body = tokens.slice(openB, closeB + 1);
                  const rewrittenBody: CppToken[] = [];
                  for (let bi = 0; bi < body.length; bi++) {
                    const bt = body[bi];
                    if (bt.kind === 'ident' && refParamNames.has(bt.text)) {
                      const prevB = prevCodeIdx(body, bi - 1);
                      const prevBTxt = prevB >= 0 ? body[prevB].text : '';
                      if (prevBTxt !== '.' && prevBTxt !== '->') {
                        rewrittenBody.push({ kind: 'punct', text: '(' });
                        rewrittenBody.push({ kind: 'op', text: '*' });
                        rewrittenBody.push({ kind: 'ident', text: `__cf_p_${bt.text}` });
                        rewrittenBody.push({ kind: 'punct', text: ')' });
                        continue;
                      }
                    }
                    rewrittenBody.push(bt);
                  }

                  stage1.push(t);
                  stage1.push(...tokens.slice(i + 1, openP + 1));
                  stage1.push(...newParamTokens);
                  stage1.push(...tokens.slice(closeP, openB));
                  stage1.push(...rewrittenBody);
                  i = closeB + 1;
                  continue;
                }
              }
            }
          }
        }
      }
    }
    stage1.push(t);
    i++;
  }

  if (refParamsByFn.size === 0) return stage1;

  // Rewrite call sites `fnName(a0, a1)` -> `fnName(&(a0), a1)` for ref param indices
  const out: CppToken[] = [];
  let k = 0;
  while (k < stage1.length) {
    const t = stage1[k];
    if (t.kind === 'ident' && refParamsByFn.has(t.text)) {
      const prev = prevCodeIdx(stage1, k - 1);
      const prevTok = prev >= 0 ? stage1[prev] : undefined;
      const openP = nextCodeIdx(stage1, k + 1);
      // Not a declaration/definition (no type identifier immediately before fnName)
      const isDef =
        prevTok &&
        prevTok.kind === 'ident' &&
        (isRefBaseType(prevTok) || prevTok.text === 'void');
      if (!isDef && openP < stage1.length && stage1[openP].text === '(') {
        const closeP = findMatchingDelim(stage1, openP, '(', ')');
        if (closeP !== -1) {
          const refSet = refParamsByFn.get(t.text)!;
          const argGroups = splitTopLevelCommas(stage1.slice(openP + 1, closeP));
          out.push(t);
          out.push(...stage1.slice(k + 1, openP + 1));
          for (let a = 0; a < argGroups.length; a++) {
            if (a > 0) out.push({ kind: 'punct', text: ',' });
            if (refSet.has(a)) {
              out.push({ kind: 'punct', text: '(' });
              out.push({ kind: 'op', text: '&' });
              out.push({ kind: 'punct', text: '(' });
              out.push(...argGroups[a]);
              out.push({ kind: 'punct', text: ')' });
              out.push({ kind: 'punct', text: ')' });
            } else {
              out.push(...argGroups[a]);
            }
          }
          out.push({ kind: 'punct', text: ')' });
          k = closeP + 1;
          continue;
        }
      }
    }
    out.push(t);
    k++;
  }

  return out;
}

export function normalizeNewDelete(
  tokens: CppToken[],
  specs?: Map<string, CppExtTypeSpec>,
): CppToken[] {
  const out: CppToken[] = [];
  let counter = 0;
  let i = 0;

  while (i < tokens.length) {
    const t = tokens[i];

    // `delete[] expr;` or `delete expr;` -> `0;`
    if (t.kind === 'ident' && t.text === 'delete') {
      let semi = i + 1;
      while (semi < tokens.length && tokens[semi].text !== ';') semi++;
      if (semi < tokens.length) {
        const nl = preserveNewlines(tokens, i, semi);
        out.push({ kind: 'num', text: '0' });
        out.push({ kind: 'punct', text: ';' });
        if (nl) out.push({ kind: 'ws', text: nl });
        i = semi + 1;
        continue;
      }
    }

    // `Type *var = new Type[size];` or `Type *var = new Type(init);` or `Type *var = new Type;`
    if (t.kind === 'ident' && t.text === 'new') {
      // Scan backwards in `out` for `Type * var =`
      const eqIdx = prevCodeIdx(out, out.length - 1);
      if (eqIdx >= 0 && out[eqIdx].text === '=') {
        const varIdx = prevCodeIdx(out, eqIdx - 1);
        const starIdx = prevCodeIdx(out, varIdx - 1);
        if (varIdx >= 0 && out[varIdx].kind === 'ident' && starIdx >= 0 && out[starIdx].text === '*') {
          // Walk back to statement boundary `;`, `{`, `}`, `)`
          let stmtStart = starIdx - 1;
          while (
            stmtStart >= 0 &&
            out[stmtStart].text !== ';' &&
            out[stmtStart].text !== '{' &&
            out[stmtStart].text !== '}' &&
            out[stmtStart].text !== ')'
          ) {
            stmtStart--;
          }
          const declTypeTokens = out.slice(stmtStart + 1, starIdx);
          const typeIdx = nextCodeIdx(tokens, i + 1);
          let scan = typeIdx;
          while (
            scan < tokens.length &&
            tokens[scan].text !== '[' &&
            tokens[scan].text !== '(' &&
            tokens[scan].text !== ';'
          ) {
            scan++;
          }
          const newTypeTokens = tokens.slice(typeIdx, scan);
          let semi = scan;
          while (semi < tokens.length && tokens[semi].text !== ';') semi++;

          if (semi < tokens.length) {
            const id = counter++;
            const varName = out[varIdx].text;
            const nlBefore = preserveNewlines(out, stmtStart + 1, eqIdx);
            const nlAfter = preserveNewlines(tokens, i, semi);

            if (tokens[scan]?.text === '[') {
              const closeBr = findMatchingDelim(tokens, scan, '[', ']');
              if (closeBr !== -1) {
                const sizeExpr = tokens.slice(scan + 1, closeBr);
                const arrVar = `__cf_na${id}`;
                out.length = stmtStart + 1;
                if (nlBefore) out.push({ kind: 'ws', text: nlBefore });
                out.push(...newTypeTokens);
                out.push({ kind: 'ws', text: ' ' });
                out.push({ kind: 'ident', text: arrVar });
                out.push({ kind: 'punct', text: '[' });
                out.push(...sizeExpr);
                out.push({ kind: 'punct', text: ']' });
                out.push({ kind: 'punct', text: ';' });
                out.push({ kind: 'ws', text: ' ' });
                out.push(...declTypeTokens);
                out.push({ kind: 'op', text: '*' });
                out.push({ kind: 'ident', text: varName });
                out.push({ kind: 'op', text: '=' });
                out.push({ kind: 'ident', text: arrVar });
                out.push({ kind: 'punct', text: ';' });
                if (nlAfter) out.push({ kind: 'ws', text: nlAfter });
                i = semi + 1;
                continue;
              }
            } else {
              const valVar = `__cf_nv${id}`;
              let initTokens: CppToken[] | null = null;
              if (tokens[scan]?.text === '(') {
                const closeP = findMatchingDelim(tokens, scan, '(', ')');
                if (closeP !== -1) {
                  initTokens = tokens.slice(scan + 1, closeP);
                }
              }
              const newFirstType = newTypeTokens.find((nt) => !isTrivia(nt))?.text ?? '';
              const isSpecType = Boolean(specs?.has(newFirstType) && newFirstType !== '__cf_auto');
              out.length = stmtStart + 1;
              if (nlBefore) out.push({ kind: 'ws', text: nlBefore });
              out.push(...newTypeTokens);
              out.push({ kind: 'ws', text: ' ' });
              out.push({ kind: 'ident', text: valVar });
              if (initTokens && nextCodeIdx(initTokens, 0) < initTokens.length) {
                if (isSpecType) {
                  out.push({ kind: 'punct', text: '(' });
                  out.push(...initTokens);
                  out.push({ kind: 'punct', text: ')' });
                } else {
                  out.push({ kind: 'op', text: '=' });
                  out.push({ kind: 'punct', text: '(' });
                  out.push(...initTokens);
                  out.push({ kind: 'punct', text: ')' });
                }
              }
              out.push({ kind: 'punct', text: ';' });
              out.push({ kind: 'ws', text: ' ' });
              out.push(...declTypeTokens);
              out.push({ kind: 'op', text: '*' });
              out.push({ kind: 'ident', text: varName });
              out.push({ kind: 'op', text: '=' });
              out.push({ kind: 'op', text: '&' });
              out.push({ kind: 'ident', text: valVar });
              out.push({ kind: 'punct', text: ';' });
              if (nlAfter) out.push({ kind: 'ws', text: nlAfter });
              i = semi + 1;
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

export function normalizeStructuredBindings(tokens: CppToken[], specs: Map<string, CppExtTypeSpec>): CppToken[] {
  const out: CppToken[] = [];
  let sbCounter = 0;
  let i = 0;

  while (i < tokens.length) {
    const t = tokens[i];

    // `for ([const] __cf_auto [&] [a, b, ...] : expr) { ... }`
    if (t.kind === 'ident' && t.text === 'for') {
      const openP = nextCodeIdx(tokens, i + 1);
      if (openP < tokens.length && tokens[openP].text === '(') {
        const closeP = findMatchingDelim(tokens, openP, '(', ')');
        if (closeP !== -1) {
          const inner = tokens.slice(openP + 1, closeP);
          const brOpen = inner.findIndex((x) => x.text === '[');
          const colonIdx = inner.findIndex((x) => x.text === ':');
          const hasAuto = inner.some((x) => x.text === '__cf_auto' || x.text === 'auto');
          if (hasAuto && brOpen !== -1 && colonIdx > brOpen) {
            const brClose = findMatchingDelim(inner, brOpen, '[', ']');
            if (brClose !== -1 && brClose < colonIdx) {
              const preBr = inner.slice(0, brOpen);
              const isConst = preBr.some((x) => x.text === 'const');
              const isRef = !isConst && preBr.some((x) => x.text === '&');
              const bindType = isRef ? '__cf_ref' : '__cf_auto';
              const names = splitTopLevelCommas(inner.slice(brOpen + 1, brClose))
                .map((g) => g.filter((x) => x.kind === 'ident')[0]?.text)
                .filter((x): x is string => Boolean(x));
              const exprTokens = inner.slice(colonIdx + 1);
              const bodyStart = nextCodeIdx(tokens, closeP + 1);
              if (names.length > 0 && bodyStart < tokens.length) {
                const isBraced = tokens[bodyStart].text === '{';
                const findStmtEnd = (start: number): number => {
                  let k = start;
                  let pd = 0;
                  let bd = 0;
                  while (k < tokens.length) {
                    const tk = tokens[k];
                    if (tk.text === '(') pd++;
                    else if (tk.text === ')') pd = Math.max(0, pd - 1);
                    else if (tk.text === '[') bd++;
                    else if (tk.text === ']') bd = Math.max(0, bd - 1);
                    else if (tk.text === '{' && pd === 0 && bd === 0) {
                      const close = findMatchingDelim(tokens, k, '{', '}');
                      return close === -1 ? tokens.length - 1 : close;
                    } else if (tk.text === ';' && pd === 0 && bd === 0) {
                      return k;
                    }
                    k++;
                  }
                  return tokens.length - 1;
                };
                const bodyEnd = isBraced
                  ? findMatchingDelim(tokens, bodyStart, '{', '}')
                  : findStmtEnd(bodyStart);
                if (bodyEnd !== -1) {
                  const id = sbCounter++;
                  const tmpVar = `__cf_sb${id}`;
                  specs.set('__cf_auto', { canonicalName: '__cf_auto', displayName: 'auto', kind: 'auto' });
                  const nlHdr = preserveNewlines(tokens, i, bodyStart);
                  out.push({ kind: 'ident', text: 'for' });
                  out.push({ kind: 'punct', text: '(' });
                  out.push({ kind: 'ident', text: bindType });
                  out.push({ kind: 'ws', text: ' ' });
                  out.push({ kind: 'ident', text: tmpVar });
                  out.push({ kind: 'punct', text: ':' });
                  out.push(...exprTokens);
                  out.push({ kind: 'punct', text: ')' });
                  out.push({ kind: 'punct', text: '{' });
                  out.push({ kind: 'ws', text: nlHdr + ' ' });
                  for (let idx = 0; idx < names.length; idx++) {
                    out.push({ kind: 'ident', text: bindType });
                    out.push({ kind: 'ws', text: ' ' });
                    out.push({ kind: 'ident', text: names[idx] });
                    out.push({ kind: 'op', text: '=' });
                    out.push({ kind: 'ident', text: '__cf_sb_get' });
                    out.push({ kind: 'punct', text: '(' });
                    out.push({ kind: 'ident', text: tmpVar });
                    out.push({ kind: 'punct', text: ',' });
                    out.push({ kind: 'num', text: String(idx) });
                    out.push({ kind: 'punct', text: ')' });
                    out.push({ kind: 'punct', text: ';' });
                    out.push({ kind: 'ws', text: ' ' });
                  }
                  if (isBraced) {
                    out.push(...normalizeStructuredBindings(tokens.slice(bodyStart + 1, bodyEnd + 1), specs));
                  } else {
                    out.push(...normalizeStructuredBindings(tokens.slice(bodyStart, bodyEnd + 1), specs));
                    out.push({ kind: 'punct', text: '}' });
                  }
                  i = bodyEnd + 1;
                  continue;
                }
              }
            }
          }
        }
      }
    }

    // Standalone `[const] __cf_auto [&] [a, b, ...] = expr;`
    if (t.kind === 'ident' && (t.text === '__cf_auto' || t.text === 'auto')) {
      let cur = nextCodeIdx(tokens, i + 1);
      let isRef = false;
      if (tokens[cur]?.text === '&') {
        const prev = prevCodeIdx(tokens, i - 1);
        const isConst = prev >= 0 && tokens[prev].text === 'const';
        isRef = !isConst;
        cur = nextCodeIdx(tokens, cur + 1);
      }
      if (tokens[cur]?.text === '[') {
        const brClose = findMatchingDelim(tokens, cur, '[', ']');
        const eqIdx = brClose !== -1 ? nextCodeIdx(tokens, brClose + 1) : -1;
        if (brClose !== -1 && tokens[eqIdx]?.text === '=') {
          let semi = eqIdx + 1;
          while (semi < tokens.length && tokens[semi].text !== ';') semi++;
          if (semi < tokens.length) {
            const names = splitTopLevelCommas(tokens.slice(cur + 1, brClose))
              .map((g) => g.filter((x) => x.kind === 'ident')[0]?.text)
              .filter((x): x is string => Boolean(x));
            if (names.length > 0) {
              const id = sbCounter++;
              const tmpVar = `__cf_sb${id}`;
              const bindType = isRef ? '__cf_ref' : '__cf_auto';
              const nl = preserveNewlines(tokens, i, semi);
              specs.set('__cf_auto', { canonicalName: '__cf_auto', displayName: 'auto', kind: 'auto' });
              out.push({ kind: 'ident', text: '__cf_auto' });
              out.push({ kind: 'ws', text: ' ' });
              out.push({ kind: 'ident', text: tmpVar });
              out.push({ kind: 'op', text: '=' });
              out.push({ kind: 'punct', text: '(' });
              out.push(...tokens.slice(eqIdx + 1, semi));
              out.push({ kind: 'punct', text: ')' });
              out.push({ kind: 'punct', text: ';' });
              for (let idx = 0; idx < names.length; idx++) {
                out.push({ kind: 'ws', text: ' ' });
                out.push({ kind: 'ident', text: bindType });
                out.push({ kind: 'ws', text: ' ' });
                out.push({ kind: 'ident', text: names[idx] });
                out.push({ kind: 'op', text: '=' });
                out.push({ kind: 'ident', text: '__cf_sb_get' });
                out.push({ kind: 'punct', text: '(' });
                out.push({ kind: 'ident', text: tmpVar });
                out.push({ kind: 'punct', text: ',' });
                out.push({ kind: 'num', text: String(idx) });
                out.push({ kind: 'punct', text: ')' });
                out.push({ kind: 'punct', text: ';' });
              }
              if (nl) out.push({ kind: 'ws', text: nl });
              i = semi + 1;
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

const MAX_SAFE_INT_BIG = 9007199254740991n;
const I64_MAX_BIG = 9223372036854775807n;

export function normalizeLongLongLiterals(tokens: CppToken[]): CppToken[] {
  const out: CppToken[] = [];
  for (const t of tokens) {
    if (t.kind === 'num') {
      const cleaned = t.text.replace(/'/g, '');
      const m = cleaned.match(/^(0[xX][0-9a-fA-F]+|0[bB][01]+|[0-9]+)(ull|ULL|ll|LL|ul|UL|u|U|l|L)?$/);
      if (m) {
        const digits = m[1];
        const suffix = (m[2] ?? '').toLowerCase();
        let bi: bigint | null = null;
        try {
          if (/^0[xX]/.test(digits) || /^0[bB]/.test(digits)) {
            bi = BigInt(digits);
          } else if (/^0[0-7]+$/.test(digits)) {
            bi = BigInt(`0o${digits.slice(1)}`);
          } else {
            bi = BigInt(digits);
          }
        } catch {
          bi = null;
        }
        const isLL = suffix === 'll' || suffix === 'ull';
        const beyondSafe = bi !== null && (bi > MAX_SAFE_INT_BIG || bi < -MAX_SAFE_INT_BIG);
        if (isLL || beyondSafe) {
          const isUnsigned =
            suffix === 'ull' ||
            suffix === 'ul' ||
            suffix === 'u' ||
            (bi !== null && bi > I64_MAX_BIG && suffix !== 'll');
          const helper = isUnsigned ? '__cf_u64' : '__cf_i64';
          out.push({ kind: 'ident', text: helper });
          out.push({ kind: 'punct', text: '(' });
          out.push({ kind: 'str', text: `"${digits}"` });
          out.push({ kind: 'punct', text: ')' });
          continue;
        }
      }
    }
    out.push(t);
  }
  return out;
}

export function normalizeBraceCallArgs(tokens: CppToken[], inInitList = false): CppToken[] {
  const out: CppToken[] = [];
  let i = 0;
  let parenDepth = 0;

  while (i < tokens.length) {
    const t = tokens[i];
    if (t.text === '(') {
      parenDepth++;
    } else if (t.text === ')') {
      parenDepth = Math.max(0, parenDepth - 1);
    } else if (t.text === '{' && (parenDepth > 0 || inInitList)) {
      const prev = prevCodeIdx(tokens, i - 1);
      const prevTxt = prev >= 0 ? tokens[prev].text : '';
      if (prevTxt === '(' || prevTxt === ',' || (inInitList && prev < 0)) {
        const closeB = findMatchingDelim(tokens, i, '{', '}');
        if (closeB !== -1) {
          const innerRaw = tokens.slice(i + 1, closeB);
          if (!innerRaw.some((x) => x.text === ';')) {
            const inner = normalizeBraceCallArgs(innerRaw, true);
            const nl = preserveNewlines(tokens, i, closeB);
            out.push({ kind: 'ident', text: '__cf_init_list' });
            out.push({ kind: 'punct', text: '(' });
            out.push(...inner);
            out.push({ kind: 'punct', text: ')' });
            if (nl) out.push({ kind: 'ws', text: nl });
            i = closeB + 1;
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

export function normalizeMultiDimArrayInits(tokens: CppToken[]): CppToken[] {
  const out: CppToken[] = [];
  let i = 0;
  let bDepth = 0;
  let pDepth = 0;

  const isTypeStarter = (txt: string) =>
    txt === 'int' ||
    txt === 'long' ||
    txt === 'short' ||
    txt === 'char' ||
    txt === 'bool' ||
    txt === 'float' ||
    txt === 'double' ||
    txt === 'signed' ||
    txt === 'unsigned' ||
    txt === 'const' ||
    txt.startsWith('__cf_');

  const emitInitAssignments = (
    varName: string,
    braceTokens: CppToken[],
    dimsCount: number,
    path: number[],
    dest: CppToken[],
  ) => {
    const groups = splitTopLevelCommas(braceTokens);
    for (let idx = 0; idx < groups.length; idx++) {
      const grp = groups[idx];
      const firstIdx = nextCodeIdx(grp, 0);
      if (firstIdx >= grp.length) continue;
      if (grp[firstIdx].text === '{') {
        const closeB = findMatchingDelim(grp, firstIdx, '{', '}');
        if (closeB !== -1) {
          emitInitAssignments(
            varName,
            grp.slice(firstIdx + 1, closeB),
            dimsCount,
            [...path, idx],
            dest,
          );
          continue;
        }
      }
      const fullPath = [...path, idx];
      while (fullPath.length < dimsCount) fullPath.push(0);
      dest.push({ kind: 'ws', text: ' ' });
      dest.push({ kind: 'ident', text: varName });
      for (const dimIdx of fullPath.slice(0, dimsCount)) {
        dest.push({ kind: 'punct', text: '[' });
        dest.push({ kind: 'num', text: String(dimIdx) });
        dest.push({ kind: 'punct', text: ']' });
      }
      dest.push({ kind: 'op', text: '=' });
      dest.push(...grp);
      dest.push({ kind: 'punct', text: ';' });
    }
  };

  while (i < tokens.length) {
    const t = tokens[i];
    if (t.text === '{') bDepth++;
    else if (t.text === '}') bDepth = Math.max(0, bDepth - 1);
    else if (t.text === '(') pDepth++;
    else if (t.text === ')') pDepth = Math.max(0, pDepth - 1);

    if (bDepth > 0 && pDepth === 0 && t.kind === 'ident') {
      const prev = prevCodeIdx(tokens, i - 1);
      const prevTxt = prev >= 0 ? tokens[prev].text : '';
      const firstBr = nextCodeIdx(tokens, i + 1);
      if (
        prev >= 0 &&
        isTypeStarter(prevTxt) &&
        firstBr < tokens.length &&
        tokens[firstBr].text === '['
      ) {
        let scan = firstBr;
        const dimsToks: CppToken[][] = [];
        while (scan < tokens.length && tokens[scan].text === '[') {
          const clBr = findMatchingDelim(tokens, scan, '[', ']');
          if (clBr === -1) break;
          dimsToks.push(tokens.slice(scan, clBr + 1));
          scan = nextCodeIdx(tokens, clBr + 1);
        }
        if (
          dimsToks.length >= 2 &&
          scan < tokens.length &&
          tokens[scan].text === '='
        ) {
          const eqNext = nextCodeIdx(tokens, scan + 1);
          if (eqNext < tokens.length && tokens[eqNext].text === '{') {
            const closeInit = findMatchingDelim(tokens, eqNext, '{', '}');
            const semiIdx = closeInit !== -1 ? nextCodeIdx(tokens, closeInit + 1) : -1;
            if (closeInit !== -1 && semiIdx !== -1 && tokens[semiIdx].text === ';') {
              const inner = tokens.slice(eqNext + 1, closeInit);
              const codeInner = inner.filter((x) => !isTrivia(x));
              const isZeroOrEmpty =
                codeInner.length === 0 ||
                (codeInner.length === 1 && codeInner[0].kind === 'num' && codeInner[0].text === '0');
              const constDims = dimsToks.map((dt) => {
                const c = dt.filter((x) => !isTrivia(x));
                return c.length === 3 && c[1].kind === 'num' ? Number.parseInt(c[1].text, 10) : NaN;
              });
              const hasConstDims = constDims.every((d) => Number.isFinite(d) && d > 0);
              const collapsedInner = inner.map((x) =>
                x.kind === 'ws' && x.text.includes('\n')
                  ? { kind: 'ws' as const, text: ' ' }
                  : x,
              );
              const topGroups = splitTopLevelCommas(collapsedInner).filter((g) =>
                g.some((x) => !isTrivia(x)),
              );
              const is2DFlat =
                dimsToks.length === 2 &&
                hasConstDims &&
                !collapsedInner.some((x) => x.text === '{');
              const is2DPartial =
                dimsToks.length === 2 &&
                hasConstDims &&
                !is2DFlat &&
                (topGroups.length < constDims[0] ||
                  topGroups.some((g) => {
                    const fi = nextCodeIdx(g, 0);
                    if (fi >= g.length || g[fi].text !== '{') return true;
                    const cl = findMatchingDelim(g, fi, '{', '}');
                    if (cl === -1) return false;
                    const sub = splitTopLevelCommas(g.slice(fi + 1, cl)).filter((sg) =>
                      sg.some((x) => !isTrivia(x)),
                    );
                    return sub.length < constDims[1];
                  }));
              if (dimsToks.length >= 3 || isZeroOrEmpty || is2DFlat || is2DPartial) {
                const nl = preserveNewlines(tokens, i, semiIdx);
                out.push(t);
                for (const dt of dimsToks) out.push(...dt);
                out.push({ kind: 'punct', text: ';' });
                out.push(
                  { kind: 'ws', text: ' ' },
                  { kind: 'ident', text: '__cf_zero_arr' },
                  { kind: 'punct', text: '(' },
                  { kind: 'ident', text: t.text },
                  { kind: 'punct', text: ')' },
                  { kind: 'punct', text: ';' },
                );
                if (!isZeroOrEmpty) {
                  if (is2DFlat) {
                    const cols = constDims[1];
                    const rows = constDims[0];
                    for (let idx = 0; idx < topGroups.length && idx < rows * cols; idx++) {
                      const r = Math.floor(idx / cols);
                      const c = idx % cols;
                      out.push(
                        { kind: 'ws', text: ' ' },
                        { kind: 'ident', text: t.text },
                        { kind: 'punct', text: '[' },
                        { kind: 'num', text: String(r) },
                        { kind: 'punct', text: ']' },
                        { kind: 'punct', text: '[' },
                        { kind: 'num', text: String(c) },
                        { kind: 'punct', text: ']' },
                        { kind: 'op', text: '=' },
                        ...topGroups[idx],
                        { kind: 'punct', text: ';' },
                      );
                    }
                  } else {
                    emitInitAssignments(t.text, collapsedInner, dimsToks.length, [], out);
                  }
                }
                if (nl) out.push({ kind: 'ws', text: nl });
                i = semiIdx + 1;
                continue;
              }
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
