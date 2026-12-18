export function normalizeTestOutput(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .join('\n')
    .trimEnd();
}

export function doesOutputMatchExpected(actual: string, expected: string): boolean {
  return normalizeTestOutput(actual) === normalizeTestOutput(expected);
}
