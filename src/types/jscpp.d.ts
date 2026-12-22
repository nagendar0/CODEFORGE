declare module 'JSCPP' {
  export interface JSCPPDebuggerVariable {
    name?: string;
    type?: string;
    value?: unknown;
  }

  export interface JSCPPDebuggerHandle {
    next: () => unknown;
    nextNode: () => { sLine?: number; eLine?: number; type?: string } | undefined;
    variable: () => JSCPPDebuggerVariable[];
  }

  export interface JSCPPIncludeModule {
    load: (rt: unknown) => void;
  }

  export interface JSCPPConfig {
    stdio?: {
      drain?: () => string | null;
      write?: (text: string) => void;
    };
    includes?: Record<string, JSCPPIncludeModule>;
    unsigned_overflow?: 'error' | 'warn' | 'ignore';
    maxTimeout?: number;
    debug?: boolean;
  }

  export interface JSCPPApi {
    includes: Record<string, JSCPPIncludeModule>;
    run(code: string, stdin: string, config: JSCPPConfig & { debug: true }): JSCPPDebuggerHandle;
    run(code: string, stdin: string, config?: JSCPPConfig): number;
  }

  const JSCPP: JSCPPApi;
  export default JSCPP;
}

declare module 'JSCPP/lib/ast' {
  const ast: {
    parse: (txt: string, options?: Record<string, unknown>) => unknown;
    SyntaxError: new (...args: unknown[]) => Error;
  };
  export = ast;
}

declare module 'JSCPP/lib/preprocessor' {
  export function parse(rt: unknown, code: string): string;
}

declare module 'JSCPP/lib/rt' {
  export class CRuntime {
    constructor(config?: Record<string, unknown>);
  }
}

declare module 'pegjs-util' {
  export interface PegParseError {
    line: number;
    column: number;
    message: string;
    found: string;
    expected: unknown;
  }
  export function parse(
    parser: unknown,
    txt: string,
    options?: Record<string, unknown>,
  ): { ast: unknown; error: PegParseError | null };
}

