import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  member: true,
  userUpdates: [] as Record<string, unknown>[],
  serviceUpdates: [] as { patch: Record<string, unknown>; id: unknown }[],
}));

vi.mock('next/navigation', () => ({ redirect: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'user-1' } } }) },
    from: (table: string) => {
      const q: Record<string, unknown> = {};
      q.select = () => q;
      q.eq = () => q;
      q.limit = async () => ({ data: [], error: null });
      q.single = async () => ({
        data: table === 'org_members' && mocks.member ? { organization_id: 'org-2' } : null,
        error: null,
      });
      q.update = (patch: Record<string, unknown>) => {
        mocks.userUpdates.push(patch);
        return { eq: async () => ({ error: null }) };
      };
      return q;
    },
  }),
  createServiceClient: async () => ({
    from: () => ({
      select: () => ({ limit: async () => ({ data: [], error: null }) }),
      update: (patch: Record<string, unknown>) => ({
        eq: async (_column: string, id: unknown) => {
          mocks.serviceUpdates.push({ patch, id });
          return { error: null };
        },
      }),
    }),
  }),
}));

import { switchOrganization } from './organizations';

describe('switchOrganization', () => {
  beforeEach(() => {
    mocks.member = true;
    mocks.userUpdates.length = 0;
    mocks.serviceUpdates.length = 0;
  });

  it('writes the signed-in user’s own row with the service client', async () => {
    await switchOrganization('org-2');
    expect(mocks.userUpdates).toHaveLength(0);
    expect(mocks.serviceUpdates).toEqual([{ patch: expect.objectContaining({ organization_id: 'org-2' }), id: 'user-1' }]);
  });

  it('writes nothing when the user is not a member', async () => {
    mocks.member = false;
    await expect(switchOrganization('org-2')).rejects.toThrow('Not a member of this organization');
    expect(mocks.serviceUpdates).toHaveLength(0);
  });
});
