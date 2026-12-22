import type { DebugTraceResult, ExecutionRequest, ExecutionResult } from '../types/ide';
import {
  debugInBrowserDirect,
  executeInBrowserDirect,
  prewarmBrowserRuntimesDirect,
} from '../utils/browserRuntime';

type WorkerRequestMessage =
  | {
      type: 'execute';
      jobId: string;
      request: ExecutionRequest;
      origin?: string;
    }
  | {
      type: 'debug';
      jobId: string;
      request: ExecutionRequest;
      origin?: string;
    }
  | {
      type: 'prewarm';
      includePython?: boolean;
      origin?: string;
    };

type WorkerResponseMessage =
  | {
      type: 'execute_result';
      jobId: string;
      result: ExecutionResult;
    }
  | {
      type: 'debug_result';
      jobId: string;
      trace: DebugTraceResult;
    }
  | {
      type: 'error';
      jobId: string;
      error: string;
    };

const ctx = self as unknown as {
  onmessage: ((event: MessageEvent<WorkerRequestMessage>) => void) | null;
  postMessage: (msg: WorkerResponseMessage) => void;
};

ctx.onmessage = async (event: MessageEvent<WorkerRequestMessage>) => {
  const msg = event.data;
  if (!msg) return;

  if (msg.type === 'prewarm') {
    prewarmBrowserRuntimesDirect({ includePython: msg.includePython, origin: msg.origin });
    return;
  }

  try {
    if (msg.type === 'execute') {
      const result = await executeInBrowserDirect(msg.request, msg.origin);
      ctx.postMessage({ type: 'execute_result', jobId: msg.jobId, result });
      return;
    }
    if (msg.type === 'debug') {
      const trace = await debugInBrowserDirect(msg.request, msg.origin);
      ctx.postMessage({ type: 'debug_result', jobId: msg.jobId, trace });
    }
  } catch (err) {
    ctx.postMessage({
      type: 'error',
      jobId: msg.jobId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
};
