import type { DebugStep, DebugVariable } from '../types/ide';

export interface WatchEvaluation {
  expression: string;
  value: string;
  error: boolean;
}

export type VariableMemoryShape =
  | {
      kind: 'pointer';
      isNull: boolean;
      target: string;
    }
  | {
      kind: 'array';
      elements: string[];
      truncated: boolean;
    }
  | {
      kind: 'primitive';
    };

function splitTopLevelArrayItems(inner: string): string[] {
  const items: string[] = [];
  let cur = '';
  let depth = 0;
  let quote: string | null = null;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (quote) {
      cur += ch;
      if (ch === '\\' && i + 1 < inner.length) {
        cur += inner[++i];
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === '[' || ch === '(' || ch === '{') depth++;
    else if ((ch === ']' || ch === ')' || ch === '}') && depth > 0) depth--;
    else if (ch === ',' && depth === 0) {
      items.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) items.push(cur.trim());
  return items;
}

export function parseVariableMemoryShape(v: DebugVariable): VariableMemoryShape {
  const val = v.value.trim();
  const typeLower = v.type.toLowerCase();

  if (val === 'nullptr' || val === 'NULL' || val.startsWith('->')) {
    return {
      kind: 'pointer',
      isNull: val === 'nullptr' || val === 'NULL',
      target: val.startsWith('->') ? val.slice(2).trim() : 'nullptr',
    };
  }

  if (typeLower.includes('*') && val === 'uninitialized') {
    return { kind: 'pointer', isNull: false, target: 'uninitialized' };
  }

  if (val.startsWith('[') && val.endsWith(']')) {
    const inner = val.slice(1, -1).trim();
    if (!inner) {
      return { kind: 'array', elements: [], truncated: false };
    }
    const rawItems = splitTopLevelArrayItems(inner);
    const truncated = rawItems[rawItems.length - 1] === '...';
    const elements = truncated ? rawItems.slice(0, -1) : rawItems;
    return { kind: 'array', elements, truncated };
  }

  return { kind: 'primitive' };
}

function parseWatchAtomValue(rawValue: string): unknown {
  const v = rawValue.trim();
  if (v === 'true' || v === 'True') return true;
  if (v === 'false' || v === 'False') return false;
  if (v === 'None' || v === 'nullptr' || v === 'NULL') return null;
  if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
  if (
    (v.startsWith('"') && v.endsWith('"')) ||
    (v.startsWith("'") && v.endsWith("'"))
  ) {
    return v.slice(1, -1);
  }
  return v;
}

function formatWatchValue(val: unknown): string {
  if (val === null) return 'null';
  if (val === undefined) return 'undefined';
  if (typeof val === 'boolean') return String(val);
  if (typeof val === 'number') {
    return Number.isInteger(val) ? String(val) : Number(val.toFixed(6)).toString();
  }
  if (typeof val === 'string') return val;
  if (Array.isArray(val)) return `[${val.join(', ')}]`;
  return String(val);
}

type Token =
  | { type: 'num'; value: number }
  | { type: 'str'; value: string }
  | { type: 'ident'; value: string }
  | { type: 'op'; value: string }
  | { type: 'paren'; value: '(' | ')' }
  | { type: 'bracket'; value: '[' | ']' };

function tokenizeWatchExpression(expr: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      let str = '';
      i++;
      while (i < expr.length && expr[i] !== quote) {
        if (expr[i] === '\\' && i + 1 < expr.length) {
          str += expr[i + 1];
          i += 2;
        } else {
          str += expr[i];
          i++;
        }
      }
      if (expr[i] !== quote) throw new Error('Unterminated string');
      i++;
      tokens.push({ type: 'str', value: str });
      continue;
    }
    if (/\d/.test(ch)) {
      let numStr = '';
      while (i < expr.length && /[\d.]/.test(expr[i])) {
        numStr += expr[i++];
      }
      const num = Number(numStr);
      if (!Number.isFinite(num)) throw new Error(`Invalid number: ${numStr}`);
      tokens.push({ type: 'num', value: num });
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      let ident = '';
      while (i < expr.length && /[A-Za-z0-9_]/.test(expr[i])) {
        ident += expr[i++];
      }
      tokens.push({ type: 'ident', value: ident });
      continue;
    }
    const two = expr.slice(i, i + 2);
    if (['==', '!=', '<=', '>=', '&&', '||', '//'].includes(two)) {
      tokens.push({ type: 'op', value: two });
      i += 2;
      continue;
    }
    if (['+', '-', '*', '/', '%', '<', '>', '!'].includes(ch)) {
      tokens.push({ type: 'op', value: ch });
      i++;
      continue;
    }
    if (ch === '(' || ch === ')') {
      tokens.push({ type: 'paren', value: ch });
      i++;
      continue;
    }
    if (ch === '[' || ch === ']') {
      tokens.push({ type: 'bracket', value: ch });
      i++;
      continue;
    }
    throw new Error(`Unsupported token "${ch}"`);
  }
  return tokens;
}

export function evaluateWatchExpression(
  expression: string,
  step: DebugStep | null | undefined,
): WatchEvaluation {
  const trimmed = expression.trim();
  if (!trimmed) {
    return { expression, value: '', error: false };
  }
  if (!step) {
    return { expression: trimmed, value: '<not active>', error: true };
  }

  const varMap = new Map<string, DebugVariable>();
  for (const local of step.locals) {
    varMap.set(local.name, local);
  }

  // Exact variable match fast-path
  const directVar = varMap.get(trimmed);
  if (directVar) {
    return { expression: trimmed, value: directVar.value, error: false };
  }

  try {
    const tokens = tokenizeWatchExpression(trimmed);
    let pos = 0;
    const peek = () => tokens[pos];
    const consume = () => tokens[pos++];

    const resolveVar = (name: string): unknown => {
      if (name === 'true' || name === 'True') return true;
      if (name === 'false' || name === 'False') return false;
      if (name === 'None' || name === 'nullptr' || name === 'NULL') return null;
      const found = varMap.get(name);
      if (!found) {
        throw new Error(`"${name}" not in scope`);
      }
      const shape = parseVariableMemoryShape(found);
      if (shape.kind === 'array') {
        return shape.elements.map((el) => parseWatchAtomValue(el));
      }
      return parseWatchAtomValue(found.value);
    };

    const parseOr = (): unknown => {
      let left = parseAnd();
      while (peek()?.type === 'op' && (peek() as { value: string }).value === '||') {
        consume();
        const right = parseAnd();
        left = Boolean(left) || Boolean(right);
      }
      return left;
    };

    const parseAnd = (): unknown => {
      let left = parseEquality();
      while (peek()?.type === 'op' && (peek() as { value: string }).value === '&&') {
        consume();
        const right = parseEquality();
        left = Boolean(left) && Boolean(right);
      }
      return left;
    };

    const parseEquality = (): unknown => {
      let left = parseCompare();
      while (
        peek()?.type === 'op' &&
        ['==', '!='].includes((peek() as { value: string }).value)
      ) {
        const op = (consume() as { value: string }).value;
        const right = parseCompare();
        left = op === '==' ? left === right : left !== right;
      }
      return left;
    };

    const parseCompare = (): unknown => {
      let left = parseAddSub();
      while (
        peek()?.type === 'op' &&
        ['<', '>', '<=', '>='].includes((peek() as { value: string }).value)
      ) {
        const op = (consume() as { value: string }).value;
        const right = parseAddSub();
        const a = Number(left);
        const b = Number(right);
        if (op === '<') left = a < b;
        else if (op === '>') left = a > b;
        else if (op === '<=') left = a <= b;
        else left = a >= b;
      }
      return left;
    };

    const parseAddSub = (): unknown => {
      let left = parseMulDiv();
      while (
        peek()?.type === 'op' &&
        ['+', '-'].includes((peek() as { value: string }).value)
      ) {
        const op = (consume() as { value: string }).value;
        const right = parseMulDiv();
        if (op === '+') {
          left =
            typeof left === 'string' || typeof right === 'string'
              ? `${String(left)}${String(right)}`
              : Number(left) + Number(right);
        } else {
          left = Number(left) - Number(right);
        }
      }
      return left;
    };

    const parseMulDiv = (): unknown => {
      let left = parseUnary();
      while (
        peek()?.type === 'op' &&
        ['*', '/', '//', '%'].includes((peek() as { value: string }).value)
      ) {
        const op = (consume() as { value: string }).value;
        const right = parseUnary();
        const a = Number(left);
        const b = Number(right);
        if (op === '*') left = a * b;
        else if (op === '/') left = b === 0 ? 'Infinity' : a / b;
        else if (op === '//') left = b === 0 ? 'Infinity' : Math.trunc(a / b);
        else left = b === 0 ? 'NaN' : a % b;
      }
      return left;
    };

    const parseUnary = (): unknown => {
      const tok = peek();
      if (tok?.type === 'op') {
        if (tok.value === '-') {
          consume();
          return -Number(parseUnary());
        }
        if (tok.value === '!') {
          consume();
          return !parseUnary();
        }
        if (tok.value === '*') {
          consume();
          const nextTok = peek();
          if (nextTok?.type === 'ident') {
            consume();
            const ptrVar = varMap.get(nextTok.value);
            if (!ptrVar) throw new Error(`"${nextTok.value}" not in scope`);
            const shape = parseVariableMemoryShape(ptrVar);
            if (shape.kind === 'pointer') {
              if (shape.isNull) throw new Error('Dereferenced nullptr');
              return parseWatchAtomValue(shape.target);
            }
          }
          throw new Error('Pointer dereference requires pointer variable');
        }
      }
      return parsePostfix();
    };

    const parsePostfix = (): unknown => {
      let target = parsePrimary();
      while (peek()?.type === 'bracket' && (peek() as { value: string }).value === '[') {
        consume();
        const indexVal = parseOr();
        const closeTok = consume();
        if (!closeTok || closeTok.type !== 'bracket' || closeTok.value !== ']') {
          throw new Error('Expected ]');
        }
        const idx = Number(indexVal);
        if (!Number.isInteger(idx)) throw new Error('Index must be integer');
        if (Array.isArray(target)) {
          if (idx < 0 || idx >= target.length) throw new Error(`Index ${idx} out of range`);
          target = target[idx];
        } else if (typeof target === 'string') {
          if (idx < 0 || idx >= target.length) throw new Error(`Index ${idx} out of range`);
          target = target[idx];
        } else {
          throw new Error('Target is not indexable');
        }
      }
      return target;
    };

    const parsePrimary = (): unknown => {
      const tok = consume();
      if (!tok) throw new Error('Unexpected end of expression');
      if (tok.type === 'num') return tok.value;
      if (tok.type === 'str') return tok.value;
      if (tok.type === 'paren' && tok.value === '(') {
        const val = parseOr();
        const close = consume();
        if (!close || close.type !== 'paren' || close.value !== ')') {
          throw new Error('Expected )');
        }
        return val;
      }
      if (tok.type === 'ident') {
        if (tok.value === 'len' && peek()?.type === 'paren' && (peek() as { value: string }).value === '(') {
          consume();
          const inner = parseOr();
          const close = consume();
          if (!close || close.type !== 'paren' || close.value !== ')') {
            throw new Error('Expected )');
          }
          if (Array.isArray(inner) || typeof inner === 'string') {
            return inner.length;
          }
          throw new Error('len() requires list or string');
        }
        return resolveVar(tok.value);
      }
      throw new Error('Invalid expression syntax');
    };

    const result = parseOr();
    if (pos < tokens.length) {
      throw new Error('Unexpected trailing tokens');
    }
    return {
      expression: trimmed,
      value: formatWatchValue(result),
      error: false,
    };
  } catch (err) {
    return {
      expression: trimmed,
      value: err instanceof Error ? err.message : 'Cannot evaluate',
      error: true,
    };
  }
}

export function evaluateWatchExpressions(
  expressions: string[],
  step: DebugStep | null | undefined,
): WatchEvaluation[] {
  return expressions.map((expr) => evaluateWatchExpression(expr, step));
}
