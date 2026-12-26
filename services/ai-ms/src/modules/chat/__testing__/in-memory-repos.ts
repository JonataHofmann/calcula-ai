/**
 * Repositórios em memória com o subconjunto da API do TypeORM usado por ConversationsService
 * (findOne/find/save/create/delete/update com `where` por igualdade). Evita Postgres nos unit tests.
 */
type Row = Record<string, unknown>;

export class InMemoryRepo<T extends Row> {
  rows: T[] = [];
  private tick = 0;
  /** Simula ON DELETE CASCADE: chamado com as linhas removidas. */
  onDelete?: (removed: T[]) => void;

  create(partial: Partial<T>): T {
    return { ...partial } as T;
  }

  private matches(row: T, where?: Partial<T>): boolean {
    return !where || Object.entries(where).every(([k, v]) => row[k] === v);
  }

  async findOne(opts: { where: Partial<T> }): Promise<T | null> {
    return this.rows.find((r) => this.matches(r, opts.where)) ?? null;
  }

  async find(opts: { where?: Partial<T>; order?: Record<string, 'ASC' | 'DESC'> } = {}): Promise<T[]> {
    const out = this.rows.filter((r) => this.matches(r, opts.where));
    const [key, dir] = Object.entries(opts.order ?? {})[0] ?? [];
    if (key) {
      out.sort((a, b) => {
        const av = (a[key] as Date).getTime();
        const bv = (b[key] as Date).getTime();
        return dir === 'DESC' ? bv - av : av - bv;
      });
    }
    return out;
  }

  async save(entity: T): Promise<T> {
    const now = new Date(Date.now() + this.tick++);
    const idx = this.rows.findIndex((r) => r.id === entity.id);
    const withDates = { createdAt: now, updatedAt: now, ...entity } as T;
    if (idx >= 0) this.rows[idx] = { ...this.rows[idx], ...entity } as T;
    else this.rows.push(withDates);
    return idx >= 0 ? (this.rows[idx] as T) : withDates;
  }

  async delete(where: Partial<T>): Promise<{ affected: number }> {
    const removed = this.rows.filter((r) => this.matches(r, where));
    this.rows = this.rows.filter((r) => !this.matches(r, where));
    if (removed.length) this.onDelete?.(removed);
    return { affected: removed.length };
  }

  async update(where: Partial<T>, patch: Partial<T>): Promise<void> {
    this.rows = this.rows.map((r) => (this.matches(r, where) ? ({ ...r, ...patch } as T) : r));
  }
}
