import request from 'supertest';
import { createRestTestContext, authRequest, type RestTestContext } from './helpers/rest-client';

let ctx: RestTestContext;

beforeAll(async () => {
  ctx = await createRestTestContext();
});

afterAll(() => {
  ctx.destroy();
});

// ─── GET /api/v1/reports/today ───────────────────────────────────────────

describe('GET /api/v1/reports/today', () => {
  it('returns the first page', async () => {
    const res = await authRequest(ctx.app, ctx.tokens.admin)
      .get('/api/v1/reports/today')
      .expect(200);

    expect(res.body.data).toMatchObject({ sold: { today: 0 }, stock: { cost: expect.any(Number) }, todo: { expired: { batches: expect.any(Number) }, drawers: [] } });
  });

  it('rejects cashier without reports.dashboard permission', async () => {
    await authRequest(ctx.app, ctx.tokens.cashier)
      .get('/api/v1/reports/today')
      .expect(403);
  });

  it('rejects without token', async () => {
    await request(ctx.app).get('/api/v1/reports/today').expect(401);
  });
});

// ─── GET /api/v1/reports/profit ──────────────────────────────────────────────

describe('GET /api/v1/reports/profit', () => {
  const url = '/api/v1/reports/profit?from=2025-12-01&to=2026-02-28';

  it('answers for the days that are asked for', async () => {
    const res = await authRequest(ctx.app, ctx.tokens.admin).get(url).expect(200);
    expect(res.body.data).toMatchObject({ from: '2025-12-01', to: '2026-02-28', sales: expect.any(Number), left: expect.any(Number) });
  });

  it('is open to a pharmacist with perm_reports, but not to a cashier or a stranger', async () => {
    await authRequest(ctx.app, ctx.tokens.pharmacist).get(url).expect(200);
    await authRequest(ctx.app, ctx.tokens.cashier).get(url).expect(403);
    await request(ctx.app).get(url).expect(401);
  });

  it('refuses days that are missing or the wrong way round', async () => {
    await authRequest(ctx.app, ctx.tokens.admin).get('/api/v1/reports/profit').expect(400);
    await authRequest(ctx.app, ctx.tokens.admin).get('/api/v1/reports/profit?from=2026-02-02&to=2026-02-01').expect(400);
  });
});

// ─── GET /api/v1/reports/day ─────────────────────────────────────────────────

describe('GET /api/v1/reports/day', () => {
  it('answers for a day, but not to a cashier or a stranger', async () => {
    const res = await authRequest(ctx.app, ctx.tokens.admin).get('/api/v1/reports/day?date=2026-02-01').expect(200);
    expect(res.body.data).toMatchObject({ date: '2026-02-01', sold: { amount: 0 } });
    await authRequest(ctx.app, ctx.tokens.cashier).get('/api/v1/reports/day').expect(403);
    await request(ctx.app).get('/api/v1/reports/day').expect(401);
  });
});

// ─── GET /api/v1/reports/reorder ─────────────────────────────────────────────

describe('GET /api/v1/reports/reorder', () => {
  it('returns reorder recommendations', async () => {
    const res = await authRequest(ctx.app, ctx.tokens.admin)
      .get('/api/v1/reports/reorder')
      .expect(200);

    expect(res.body.data).toBeInstanceOf(Array);
  });

  it('rejects cashier', async () => {
    await authRequest(ctx.app, ctx.tokens.cashier)
      .get('/api/v1/reports/reorder')
      .expect(403);
  });
});

// ─── GET /api/v1/reports/dead-capital ────────────────────────────────────────

describe('GET /api/v1/reports/dead-capital', () => {
  it('returns dead capital items', async () => {
    const res = await authRequest(ctx.app, ctx.tokens.admin)
      .get('/api/v1/reports/dead-capital')
      .expect(200);

    expect(res.body.data).toBeInstanceOf(Array);
  });

  it('rejects cashier', async () => {
    await authRequest(ctx.app, ctx.tokens.cashier)
      .get('/api/v1/reports/dead-capital')
      .expect(403);
  });
});

// ─── GET /api/v1/reports/inventory-valuation ─────────────────────────────────

describe('GET /api/v1/reports/inventory-valuation', () => {
  it('returns inventory valuation', async () => {
    const res = await authRequest(ctx.app, ctx.tokens.admin)
      .get('/api/v1/reports/inventory-valuation')
      .expect(200);

    expect(res.body).toHaveProperty('data');
  });

  it('rejects cashier', async () => {
    await authRequest(ctx.app, ctx.tokens.cashier)
      .get('/api/v1/reports/inventory-valuation')
      .expect(403);
  });

  it('rejects without token', async () => {
    await request(ctx.app)
      .get('/api/v1/reports/inventory-valuation')
      .expect(401);
  });
});
