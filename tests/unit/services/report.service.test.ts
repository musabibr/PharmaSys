import { ReportService } from '@core/services/report.service';
import { createMockReportRepo } from '../../helpers/mocks';

const deadCapital   = [{ product_id: 2, product_name: 'OldDrug', total_value: 2000 }];
const valuationResult = { items: [], total_cost: 0, total_value: 0 };

function createService() {
  const repo = createMockReportRepo();
  const svc  = new ReportService(repo as any, {} as any);
  return { svc, repo };
}

describe('ReportService', () => {
  // ═══════════════════════════════════════════════════════════════════════════
  // getDeadCapital
  // ═══════════════════════════════════════════════════════════════════════════
  describe('getDeadCapital', () => {
    it('returns dead capital items with default threshold', async () => {
      const { svc, repo } = createService();
      repo.getDeadCapital.mockResolvedValue(deadCapital);

      const result = await svc.getDeadCapital();
      expect(repo.getDeadCapital).toHaveBeenCalledWith(90);
      expect(result).toEqual(deadCapital);
    });

    it('passes custom threshold to repo', async () => {
      const { svc, repo } = createService();
      repo.getDeadCapital.mockResolvedValue([]);

      await svc.getDeadCapital(180);
      expect(repo.getDeadCapital).toHaveBeenCalledWith(180);
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // getInventoryValuation
  // ═══════════════════════════════════════════════════════════════════════════
  describe('getInventoryValuation', () => {
    it('returns valuation with empty filters by default', async () => {
      const { svc, repo } = createService();
      repo.getInventoryValuation.mockResolvedValue(valuationResult);

      const result = await svc.getInventoryValuation();
      expect(repo.getInventoryValuation).toHaveBeenCalledWith({});
      expect(result).toEqual(valuationResult);
    });

    it('passes filters to repo', async () => {
      const { svc, repo } = createService();
      repo.getInventoryValuation.mockResolvedValue(valuationResult);

      await svc.getInventoryValuation({ category_id: 1 });
      expect(repo.getInventoryValuation).toHaveBeenCalledWith({ category_id: 1 });
    });
  });
});
