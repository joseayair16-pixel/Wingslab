/**
 * Cliente Redis en memoria para el entorno de tests (NODE_ENV === 'test').
 * Mantiene la interfaz de ioredis que usa el backend (get/set/setex/del/incr/
 * expire/ttl/exists/mget/zset/scan/ping/multi) sin depender de un servidor real.
 * Esto vuelve el suite de integración hermético: se ejecuta sin Docker/Redis.
 */

type InMemoryEntry = { value: string; expiresAt: number | null };
type ZSetEntry = { score: number; member: string };

function compareZSetEntries(a: ZSetEntry, b: ZSetEntry): number {
  return a.score - b.score || Buffer.compare(Buffer.from(a.member), Buffer.from(b.member));
}

export class InMemoryRedis {
  private store = new Map<string, InMemoryEntry>();
  private zsets = new Map<string, Map<string, ZSetEntry>>();
  status = 'ready';

  on(): this {
    return this;
  }

  private isExpired(entry: InMemoryEntry): boolean {
    return entry.expiresAt !== null && entry.expiresAt <= Date.now();
  }

  private getEntry(key: string): InMemoryEntry | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (this.isExpired(entry)) {
      this.store.delete(key);
      return undefined;
    }
    return entry;
  }

  private setWithArgs(key: string, value: string, args: unknown[]): 'OK' | null {
    if (args.includes('NX') && this.getEntry(key)) return null;
    let expiresAt: number | null = null;
    for (let i = 0; i < args.length; i += 1) {
      const arg = args[i];
      if (arg === 'EX') {
        expiresAt = Date.now() + Number(args[i + 1]) * 1000;
      } else if (arg === 'PX') {
        expiresAt = Date.now() + Number(args[i + 1]);
      }
    }
    this.store.set(key, { value, expiresAt });
    return 'OK';
  }

  async get(key: string): Promise<string | null> {
    const entry = this.getEntry(key);
    return entry ? entry.value : null;
  }

  async set(key: string, value: string, ...args: unknown[]): Promise<'OK' | null> {
    return this.setWithArgs(key, value, args);
  }

  async setex(key: string, seconds: number, value: string): Promise<'OK'> {
    this.store.set(key, { value, expiresAt: Date.now() + seconds * 1000 });
    return 'OK';
  }

  async del(...keys: string[]): Promise<number> {
    let removed = 0;
    for (const key of keys) {
      if (this.store.delete(key)) removed += 1;
      if (this.zsets.delete(key)) removed += 1;
    }
    return removed;
  }

  async incr(key: string): Promise<number> {
    const current = Number(this.getEntry(key)?.value ?? '0');
    const next = current + 1;
    this.store.set(key, { value: String(next), expiresAt: this.getEntry(key)?.expiresAt ?? null });
    return next;
  }

  async decr(key: string): Promise<number> {
    const current = Number(this.getEntry(key)?.value ?? '0');
    const next = current - 1;
    this.store.set(key, { value: String(next), expiresAt: this.getEntry(key)?.expiresAt ?? null });
    return next;
  }

  async exists(...keys: string[]): Promise<number> {
    let count = 0;
    for (const key of keys) {
      if (this.getEntry(key)) count += 1;
    }
    return count;
  }

  async expire(key: string, seconds: number): Promise<number> {
    const entry = this.getEntry(key);
    if (!entry) return 0;
    entry.expiresAt = Date.now() + seconds * 1000;
    return 1;
  }

  async ttl(key: string): Promise<number> {
    const entry = this.getEntry(key);
    if (!entry) return -2;
    if (entry.expiresAt === null) return -1;
    return Math.max(0, Math.round((entry.expiresAt - Date.now()) / 1000));
  }

  async mget(...keys: string[]): Promise<Array<string | null>> {
    return keys.map((key) => this.getEntry(key)?.value ?? null);
  }

  async zadd(key: string, score: number, member: string): Promise<number>;
  async zadd(key: string, mode: 'NX', score: number, member: string): Promise<number>;
  async zadd(
    key: string,
    scoreOrMode: number | 'NX',
    memberOrScore: string | number,
    maybeMember?: string,
  ): Promise<number> {
    const onlyIfAbsent = scoreOrMode === 'NX';
    const score = onlyIfAbsent ? Number(memberOrScore) : scoreOrMode;
    const member = onlyIfAbsent ? maybeMember : String(memberOrScore);
    if (!member || !Number.isFinite(score)) throw new Error('Invalid sorted-set entry');
    if (!this.zsets.has(key)) this.zsets.set(key, new Map());
    const zset = this.zsets.get(key) as Map<string, ZSetEntry>;
    if (onlyIfAbsent && zset.has(member)) return 0;
    const added = zset.has(member) ? 0 : 1;
    zset.set(member, { score, member });
    return added;
  }

  async zrem(key: string, ...members: string[]): Promise<number> {
    const zset = this.zsets.get(key);
    if (!zset) return 0;
    let removed = 0;
    for (const member of members) {
      if (zset.delete(member)) removed += 1;
    }
    return removed;
  }

  async zrange(key: string, start: number, stop: number): Promise<string[]> {
    const zset = this.zsets.get(key);
    if (!zset) return [];
    const sorted = [...zset.values()].sort(compareZSetEntries);
    const from = start < 0 ? Math.max(sorted.length + start, 0) : start;
    const to = stop < 0 ? sorted.length + stop + 1 : stop + 1;
    return sorted.slice(from, Math.max(from, to)).map((e) => e.member);
  }

  async zcard(key: string): Promise<number> {
    return this.zsets.get(key)?.size ?? 0;
  }

  async zrank(key: string, member: string): Promise<number | null> {
    const zset = this.zsets.get(key);
    if (!zset) return null;
    const sorted = [...zset.values()].sort(compareZSetEntries);
    const index = sorted.findIndex((e) => e.member === member);
    return index === -1 ? null : index;
  }

  async scan(_cursor: string): Promise<[string, string[]]> {
    const keys = [...this.store.keys()].filter((key) => this.getEntry(key) !== undefined);
    return ['0', keys];
  }

  // Implements only the queue scripts; all mutations happen synchronously,
  // just as a Redis EVAL is atomic relative to other commands.
  async eval(script: string, numKeys: number, ...args: Array<string | number>): Promise<unknown> {
    if (numKeys !== 2) throw new Error('Unsupported Redis script');
    const [keyArg, prefixArg, orderArg, valueArg, nowArg, ttlArg] = args;
    const key = String(keyArg);
    const prefix = String(prefixArg);
    const order = String(orderArg);
    const queue = this.zsets.get(key) ?? new Map<string, ZSetEntry>();
    const sorted = () => [...queue.values()].sort(compareZSetEntries);
    if (script.startsWith('-- wingslab:queue-enqueue\n')) {
      const head = sorted()[0];
      const inserted = queue.has(order) ? 0 : 1;
      if (inserted) {
        const score = Number(valueArg);
        if (!Number.isFinite(score)) throw new Error('Invalid sorted-set score');
        if (head && score <= head.score) head.score = score - 1;
        queue.set(order, { score, member: order });
        this.zsets.set(key, queue);
        if (!head) this.setWithArgs(prefix + order, String(nowArg), ['EX', ttlArg]);
      }
      return [sorted().findIndex((entry) => entry.member === order) + 1, queue.size, inserted];
    }
    if (script.startsWith('-- wingslab:queue-dequeue\n')) {
      const head = sorted()[0];
      const removed = queue.delete(order);
      this.store.delete(prefix + order);
      let next = '';
      if (removed && head?.member === order) {
        next = sorted()[0]?.member ?? '';
        if (next) this.setWithArgs(prefix + next, String(valueArg), ['EX', nowArg]);
      }
      return [next, queue.size];
    }
    throw new Error('Unsupported Redis script');
  }

  async ping(): Promise<'PONG'> {
    return 'PONG';
  }

  async quit(): Promise<'OK'> {
    return 'OK';
  }

  multi(): InMemoryMulti {
    return new InMemoryMulti(this);
  }
}

class InMemoryMulti {
  private ops: Array<() => Promise<unknown>> = [];
  private redis: InMemoryRedis;

  constructor(redis: InMemoryRedis) {
    this.redis = redis;
  }

  incr(key: string): this {
    this.ops.push(() => this.redis.incr(key));
    return this;
  }

  expire(key: string, seconds: number): this {
    this.ops.push(() => this.redis.expire(key, seconds));
    return this;
  }

  async exec(): Promise<Array<[Error | null, unknown]>> {
    const results: Array<[Error | null, unknown]> = [];
    for (const op of this.ops) {
      try {
        results.push([null, await op()]);
      } catch (error) {
        results.push([error as Error, null]);
      }
    }
    return results;
  }
}
