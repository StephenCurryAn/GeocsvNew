/** Evaluate a restricted arithmetic expression over a column of study rows. */
export function evaluateFormula(
  expression: string,
  rows: Record<string, unknown>[],
  allowed: string[],
): { values: (number | null)[]; inputs: string[] } {
  if (expression.length > 2000) throw new Error('公式过长');
  const tokens: string[] = [];
  const re = /\s+|\[[^\]\r\n]+\]|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|[a-zA-Z]+|[+\-*/(),]/gy;
  let match: RegExpExecArray | null;
  while (re.lastIndex < expression.length) {
    const pos = re.lastIndex;
    match = re.exec(expression);
    if (!match) throw new Error('公式含有不支持的字符，位置 ' + (pos + 1));
    if (!/^\s+$/.test(match[0])) tokens.push(match[0]);
    if (tokens.length > 500) throw new Error('公式过于复杂');
  }
  let i = 0;
  const inputs: string[] = [];
  const finite = (v: number): number | null => (Number.isFinite(v) ? v : null);
  type Values = (number | null)[];
  const apply = (a: Values, b: Values, fn: (x: number, y: number) => number): Values =>
    a.map((x, n) => (x === null || b[n] === null ? null : finite(fn(x, b[n]!))));
  const parsePrimary = (depth: number): Values => {
    if (depth > 60) throw new Error('公式嵌套过深');
    const t = tokens[i++];
    if (!t) throw new Error('公式不完整');
    if (t === '(') {
      const v = parseSum(depth + 1);
      if (tokens[i++] !== ')') throw new Error('缺少右括号');
      return v;
    }
    if (t === '+' || t === '-')
      return parsePrimary(depth + 1).map((x) => (x === null ? null : t === '-' ? -x : x));
    if (t.startsWith('[')) {
      const key = t.slice(1, -1);
      if (!allowed.includes(key)) throw new Error('未知字段：' + key);
      if (!inputs.includes(key)) inputs.push(key);
      return rows.map((r) => (typeof r[key] === 'number' ? finite(r[key] as number) : null));
    }
    if (/^(?:\d|\.)/.test(t)) {
      const n = Number(t);
      if (!Number.isFinite(n)) throw new Error('无效数值');
      return rows.map(() => n);
    }
    const name = t.toLowerCase();
    if (!['log', 'sqrt', 'zscore', 'minmax'].includes(name)) throw new Error('未知函数：' + t);
    if (tokens[i++] !== '(') throw new Error('函数需要括号');
    const v = parseSum(depth + 1);
    if (tokens[i++] !== ')') throw new Error('缺少右括号');
    if (name === 'log' || name === 'sqrt')
      return v.map((x) => (x === null ? null : finite(name === 'log' ? Math.log(x) : Math.sqrt(x))));
    const valid = v.filter((x): x is number => x !== null);
    if (!valid.length) return v;
    let min = Infinity,
      max = -Infinity,
      mean = 0;
    for (const x of valid) {
      min = Math.min(min, x);
      max = Math.max(max, x);
      mean += x / valid.length;
    }
    let variance = 0;
    if (name === 'zscore') for (const x of valid) variance += (x - mean) ** 2 / valid.length;
    const denominator = name === 'zscore' ? Math.sqrt(variance) : max - min;
    return v.map((x) =>
      x === null || !Number.isFinite(denominator) || denominator === 0
        ? null
        : finite((x - (name === 'zscore' ? mean : min)) / denominator),
    );
  };
  const parseProduct = (depth: number): Values => {
    let v = parsePrimary(depth);
    while (tokens[i] === '*' || tokens[i] === '/') {
      const op = tokens[i++],
        right = parsePrimary(depth);
      v = apply(v, right, (a, b) => (op === '*' ? a * b : b === 0 ? NaN : a / b));
    }
    return v;
  };
  const parseSum = (depth: number): Values => {
    let v = parseProduct(depth);
    while (tokens[i] === '+' || tokens[i] === '-') {
      const op = tokens[i++],
        right = parseProduct(depth);
      v = apply(v, right, (a, b) => (op === '+' ? a + b : a - b));
    }
    return v;
  };
  const values = parseSum(0);
  if (i !== tokens.length) throw new Error('公式含有多余内容');
  return { values, inputs };
}
