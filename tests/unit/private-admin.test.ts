import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ADMIN_USERS_KV_KEY, getEffectiveAdminUsers, handleAdminAuthStart,
  handleAdminAuthExchange, handleAdminSession
} from '../../worker/src/admin-auth.js';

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

  it('honors removal at sign-in, link exchange and session review', async () => {
    const state = new Map<string, string>();
    const kv = {
      async get(key: string, options?: { type?: string }) {
        const raw = state.get(key);
        return raw && options?.type === 'json' ? JSON.parse(raw) : raw ?? null;
      },
      async put(key: string, value: string) { state.set(key, value); },
      async delete(key: string) { state.delete(key); }
    };
    const email = 'recovery@example.test';
    const origin = 'https://app.test';
    const env = {
      STORE_STATE: kv, APP_MODE: 'test', ADMIN_EXPOSE_LOGIN_LINK: 'true',
      SITE_BASE: origin, CORS_ALLOWED_ORIGIN: origin,
      ADMIN_SESSION_SECRET: 'local-test-only', ADMIN_BOOTSTRAP_EMAILS: email
    };
    const request = (action: string) => new Request(origin + '/admin/auth/' + action, { method: 'POST' });
    async function start() {
      const response = await handleAdminAuthStart(request('start'), env, { email });
      expect(response.status).toBe(200);
      return (await response.json()).loginUrl;
    }
    const exchange = (url: string) => handleAdminAuthExchange(request('exchange'), env, {
      token: new URL(url).searchParams.get('admin_login')
    });

    // Bootstrap works on first run, then the saved directory owns access.
    const session = await exchange(await start());
    expect(session.status).toBe(200);
    const cookie = session.headers.get('Set-Cookie')!.split(';')[0];
    const checkSession = () => handleAdminSession(new Request(origin + '/admin/session', {
      headers: { Cookie: cookie }
    }), env);
    const owner = { email: 'owner@example.test', role: 'super_admin' };
    const member = { email, role: 'limited_admin', accessScopes: ['store'] };
    state.set(ADMIN_USERS_KV_KEY, JSON.stringify({ users: [owner, member] }));
    expect((await (await checkSession()).json()).user).toMatchObject(member);
    const pending = await start();
    state.set(ADMIN_USERS_KV_KEY, JSON.stringify({ users: [owner] }));
    expect((await checkSession()).status).toBe(401);
    expect((await exchange(pending)).status).toBe(401);
    expect(await start()).toBeUndefined();

    state.delete(ADMIN_USERS_KV_KEY);
    Object.assign(env, { ADMIN_USERS_JSON: JSON.stringify([owner]) });
    expect(await start()).toBeUndefined();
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
