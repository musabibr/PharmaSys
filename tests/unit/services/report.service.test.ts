import { ReportService } from '@core/services/report.service';
import { createMockReportRepo } from '../../helpers/mocks';

const reorderItems  = [{ product_id: 1, product_name: 'Aspirin', current_stock: 5, min_stock: 10 }];
const deadCapital   = [{ product_id: 2, product_name: 'OldDrug', total_value: 2000 }];
const valuationResult = { items: [], total_cost: 0, total_value: 0 };

function createService() {
  const repo = createMockReportRepo();
  const svc  = new ReportService(repo as any, {} as any);
  return { svc, repo };
}

describe('ReportService', () => {
  // ═══════════════════════════════════════════════════════════════════════════
  // getReorderRecommendations
  // ═══════════════════════════════════════════════════════════════════════════
  describe('getReorderRecommendations', () => {
    it('returns reorder recommendations', async () => {
      const { svc, repo } = createService();
      repo.getReorderRecommendations.mockResolvedValue(reorderItems);

      const result = await svc.getReorderRecommendations();
      expect(result).toEqual(reorderItems);
      expect(repo.getReorderRecommendations).toHaveBeenCalled();
    });

    it('returns empty array when nothing to reorder', async () => {
      const { svc, repo } = createService();
      repo.getReorderRecommendations.mockResolvedValue([]);
      expect(await svc.getReorderRecommendations()).toEqual([]);
    });
  });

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
