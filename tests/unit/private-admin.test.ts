import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { getEffectiveAdminUsers } from '../../worker/src/admin-auth.js';

describe('Private admin recovery', () => {
  it('keeps recovery private in the site and Worker configuration', () => {
    const worker = readFileSync('worker/wrangler.toml', 'utf8');
    expect(worker).not.toMatch(/^\s*(ADMIN_USERS_JSON|ADMIN_BOOTSTRAP_EMAILS)\s*=/m);
    expect(worker).toMatch(/\[secrets\]\s+required = \["ADMIN_BOOTSTRAP_EMAILS"\]/);
    const admin = readFileSync('_config.yml', 'utf8').split(/^admin:/m)[1].split(/^\S/m)[0];
    expect(admin).not.toMatch(/^\s*users:/m);
  });

  it('preserves scoped users and never adds fallback addresses to an active directory', async () => {
    const member = { email: 'member@example.test', name: 'Member', role: 'limited_admin', accessScopes: ['store'] };
    const users = [{ email: 'owner@example.test', role: 'super_admin' }, member];
    const env = {
      ADMIN_BOOTSTRAP_EMAILS: 'recovery@example.test',
      STORE_STATE: { get: async (key: string) => {
        expect(key).toBe('store-admin-users:v1');
        return { users };
      } }
    };
    const result = await getEffectiveAdminUsers(env);
    expect(result).toMatchObject(users);
    expect(result.every(({ source }) => source === 'kv')).toBe(true);
  });

  it('uses the secret only when no directory exists and propagates read failures', async () => {
    const env = { ADMIN_BOOTSTRAP_EMAILS: 'Recovery@example.test', STORE_STATE: { get: async () => null } };
    expect(await getEffectiveAdminUsers(env)).toMatchObject([
      { email: 'recovery@example.test', role: 'super_admin', source: 'bootstrap' }
    ]);
    expect(await getEffectiveAdminUsers({})).toEqual([]);
    const unavailable = { get: async () => { throw new Error('directory unavailable'); } };
    await expect(getEffectiveAdminUsers({ ...env, STORE_STATE: unavailable })).rejects.toThrow('directory unavailable');
  });
});
