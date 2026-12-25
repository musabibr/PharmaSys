import type { ProductFinding, StockCheckRepository, StockTotal } from '../repositories/sql/stock-check.repository';
import type { StockCheckDetails, StockCheckRow, StockMovementKind, StockRecord, UserPublic } from '../types/models';
import { addDaysISO, todayLocalISO } from '../common/dates';
import { hasPermission, resolvePermissions } from '../common/permissions';
import { openFindings } from '../common/stock-check';
import { Validate } from '../common/validation';
import { NotFoundError, ValidationError } from '../types/errors';

const KINDS: StockMovementKind[] = ['entered', 'bought', 'sold', 'returned', 'damaged', 'expired', 'found', 'corrected', 'counted', 'unknown'];

const unitsOf = (findings: ProductFinding[]) => findings.reduce((sum, f) => sum + f.units, 0);

/**
 * Is the stock right? Everything that came in and went explains what is on
 * hand. What stock counts found missing or too many in the last days is a
 * difference, unless it turned up again (common/stock-check.ts).
 */
export class StockCheckService {
  constructor(private readonly repo: StockCheckRepository) {}

  /** All products that are sold, and others only when they differ. */
  async getAll(days: number, user: UserPublic): Promise<StockCheckRow[]> {
    const since = this._since(days);
    const findings = new Map<number, ProductFinding[]>();
    for (const f of await this.repo.getFindings()) {
      const known = findings.get(f.product_id);
      if (known) known.push(f);
      else findings.set(f.product_id, [f]);
    }
    return (await this.repo.getTotals())
      .map((total) => this._check(total, findings.get(total.product_id) ?? [], since, user).row)
      .filter((row) => row.is_active || row.difference !== 0 || row.unexplained !== 0);
  }

  /** One product: what moved its stock, and which differences are still open. */
  async getOne(productId: number, days: number, user: UserPublic): Promise<StockCheckDetails> {
    const id = Validate.id(productId, 'Product');
    const since = this._since(days);
    const total = (await this.repo.getTotals()).find((row) => row.product_id === id);
    if (!total) throw new NotFoundError('Product', id);
    const { row, shown, unknown, worthOf } = this._check(total, await this.repo.getFindings(id), since, user);

    // What is shown as a difference isn't a movement as well.
    const open = { counted: shown, unknown };
    const movements = (await this.repo.getMovements(id)).flatMap((m) => {
      const left = m.kind === 'counted' || m.kind === 'unknown' ? open[m.kind] : [];
      const units = m.units + unitsOf(left);
      return units === 0 && m.records <= left.length ? [] : [{ ...m, units }];
    });
    return {
      ...row,
      movements: movements.sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind)),
      differences: shown.reverse().map((f) => {
        const { at, count_id, count_name, note, username } = f;
        return { units: 0 - f.units, at, count_id, count_name, note, username, ...worthOf([f]) };
      }),
      not_booked: await this.repo.getNotBooked(id, since),
    };
  }

  /** The invoices, sales, reports, … behind one kind of movement, a page at a time. */
  async getRecords(productId: number, kind: StockMovementKind, page = 1): Promise<{ data: StockRecord[]; total: number }> {
    if (!KINDS.includes(kind)) throw new ValidationError('Unknown kind of movement', 'kind');
    return await this.repo.getRecords(Validate.id(productId, 'Product'), kind, Validate.positiveInteger(page, 'Page'));
  }

  private _check({ unexplained: rest, unit_cost, came_in, adjusted, ...product }: StockTotal, findings: ProductFinding[], since: string, user: UserPublic) {
    const open = openFindings(findings);
    const shown = open.filter((f) => f.kind === 'count' && f.at >= since);
    const unknown = open.filter((f) => f.kind === 'unknown');
    const worthOf = (list: ProductFinding[]) => (hasPermission(user.role, resolvePermissions(user), 'inventory.view_costs')
      ? { worth: Math.round(Math.abs(list.reduce((sum, f) => sum + f.units * (f.unit_cost ?? unit_cost), 0))) } : {});
    // What is shown as a difference isn't in the other columns as well.
    const row: StockCheckRow = {
      ...product, came_in: came_in + unitsOf(unknown), adjusted: adjusted + unitsOf(shown),
      difference: 0 - unitsOf(shown), unexplained: rest - unitsOf(unknown), ...worthOf(shown),
    };
    return { row, shown, unknown, worthOf };
  }

  private _since(days: number): string {
    return addDaysISO(todayLocalISO(), -Validate.positiveInteger(days, 'Days'));
  }
}
