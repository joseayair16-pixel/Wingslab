/**
 * Preparatory client protocol, not wired to the application. The adapter must
 * serialize ALL tabs/workers for a device across read/write/send and commit
 * durable writes before resolving. If it cannot, it must reject.
 */
export type PendingPushV2 = {
  sessionId: string;
  operationId: string;
  expectedRevision: string;
  token: string;
  action: 'register' | 'remove';
  platform?: string;
  appVersion?: number | null;
};

export interface PushV2PendingAdapter {
  exclusive<T>(work: () => Promise<T>): Promise<T>;
  read(): Promise<PendingPushV2 | null>;
  write(value: PendingPushV2): Promise<void>;
  /** Atomically persist the new revision and remove this exact pending operation. */
  complete(value: PendingPushV2, revision: string): Promise<void>;
  currentSessionId(): Promise<string | null>;
  send(value: PendingPushV2): Promise<{ status: 'applied' | 'replayed' | 'conflict' | 'unauthorized'; revision?: string }>;
}

export function createPushV2Pending(adapter: PushV2PendingAdapter) {
  return {
    /** Never replace an uncertain operation: retry it exactly or stop. */
    stage: (operation: PendingPushV2) => adapter.exclusive(async () => {
      if (await adapter.read()) throw new Error('Push operation already pending');
      if (await adapter.currentSessionId() !== operation.sessionId) throw new Error('Session changed');
      await adapter.write({ ...operation });
    }),
    retry: () => adapter.exclusive(async () => {
      const operation = await adapter.read();
      if (!operation) return { status: 'empty' as const };
      if (await adapter.currentSessionId() !== operation.sessionId) return { status: 'session-changed' as const };
      const result = await adapter.send({ ...operation });
      // Conflict is deliberately not rebased. A conflict revision is not
      // authority for an old session to create another operation.
      if (result.status === 'applied' || result.status === 'replayed') {
        if (!result.revision || !/^(0|[1-9][0-9]{0,18})$/.test(result.revision) ||
            BigInt(result.revision) !== BigInt(operation.expectedRevision) + 1n) {
          throw new Error('Invalid push revision');
        }
        await adapter.complete(operation, result.revision);
      }
      return result;
    }),
  };
}
