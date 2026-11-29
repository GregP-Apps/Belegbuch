import { describe, expect, test } from 'vitest';
import { createMemoryRepo } from './memoryRepo';
import { runRepoContract, type RepoHarness } from './repoContract';

const memoryHarness: RepoHarness = {
  /** Fresh data per call: three sessions on one shared in-memory store. */
  async open() {
    const admin = createMemoryRepo({ signedInAs: 'u-anna' });
    return {
      admin,
      member: createMemoryRepo({ signedInAs: 'u-viktor', shareWith: admin }),
      signedOut: createMemoryRepo({ signedInAs: '', shareWith: admin }),
    };
  },
  adminLogin: { email: 'anna@example.test', password: 'whatever' },
  wrongLogin: { email: 'nobody@example.test', password: 'x' },
};

runRepoContract('memoryRepo', () => memoryHarness);

describe('memoryRepo specifics', () => {
  test('the injected clock stamps deletedAt', async () => {
    const r = createMemoryRepo({ signedInAs: 'u-anna', now: () => '2026-03-05T10:00:00Z' });
    const [prop] = await r.listProperties();
    const [payer] = await r.listPayers();
    const [cat] = await r.listCategories();
    const c = await r.createReceipt({
      supplier: 'A', invoiceDate: '2026-03-01', invoiceNo: '1', propertyId: prop.id, payerId: payer.id,
      paymentDate: '2026-03-02', paymentMethod: 'card', note: '', status: 'unchecked',
      lines: [{ netCents: 1, taxRate: 0, taxCents: 0, grossCents: 1, categoryId: cat.id }],
    }, [], 'k');
    await r.deleteReceipt(c.id);
    expect((await r.getReceipt(c.id)).deletedAt).toBe('2026-03-05T10:00:00Z');
  });
});
