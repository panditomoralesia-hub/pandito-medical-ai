import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';
import { sha256hex } from '../worker/lib/db';
import type { AppEnv } from '../worker/lib/types';
import { authRouter } from '../worker/routes/auth';

type Row = Record<string, unknown>;
class FakeD1 {
  users: Row[] = [{ id:'owner', tenant_id:null, email:'owner@example.com', password_hash:'x', full_name:'Owner', role:'superadmin', is_active:1, mfa_enabled:0 }];
  doctors: Row[] = [{ id:'doctor-1', tenant_id:'ginecologia', user_id:null, full_name:'Dra. Prueba', email:null, is_active:1 }];
  invites: Row[] = [];
  sessions = new Map<string, Row>();
  auditLog: Row[] = [];
  prepare(sql: string) {
    const db = this;
    const statement = {
      bind(...args: unknown[]) {
        return {
          async first<T>(): Promise<T|null> {
            if (sql.includes('FROM tenants')) return ({id:args[0]} as T);
            if (sql.includes('FROM users WHERE lower(email)')) {
              const u=db.users.find(x=>String(x.email).toLowerCase()===String(args[0]).toLowerCase());
              return (u?{id:u.id}:null) as T|null;
            }
            if (sql.includes('FROM user_invitations WHERE token_hash')) {
              const inv=db.invites.find(x=>x.token_hash===args[0]);
              return (inv?{...inv}:null) as T|null;
            }
            if (sql.includes('FROM sessions')) {
              const s=db.sessions.get(String(args[0])); if(!s) return null;
              const u=db.users.find(x=>x.id===s.user_id); if(!u) return null;
              return {...u,__session_expires_at:s.expires_at,__session_revoked_at:null,__session_last_seen_at:s.last_seen_at} as T;
            }
            if (sql.includes('INSERT INTO rate_limits')) return {count:1,window_start:new Date().toISOString()} as T;
            throw new Error(sql);
          },
          async all<T>() { return {results:[] as T[]}; },
          async run() {
            if (sql.includes('UPDATE user_invitations SET revoked_at')) {
              let changes=0; for(const inv of db.invites){ if(inv.tenant_id===args[2]&&String(inv.email).toLowerCase()===String(args[3]).toLowerCase()&&!inv.accepted_at&&!inv.revoked_at){inv.revoked_at=args[0];changes++;} }
              return {success:true,meta:{changes}};
            }
            if (sql.includes('INSERT INTO user_invitations')) {
              const [id,tenant_id,email,full_name,role,token_hash,invited_by_user_id,expires_at,created_at,updated_at]=args;
              db.invites.push({id,tenant_id,email,full_name,role,token_hash,invited_by_user_id,expires_at,created_at,updated_at,accepted_at:null,accepted_user_id:null,revoked_at:null});
              return {success:true,meta:{changes:1}};
            }
            if (sql.includes('UPDATE user_invitations SET accepted_at')) {
              const inv=db.invites.find(x=>x.id===args[2]);
              if(!inv||inv.accepted_at||inv.revoked_at||String(inv.expires_at)<=String(args[3])||db.users.some(u=>String(u.email).toLowerCase()===String(args[4]).toLowerCase())) return {success:true,meta:{changes:0}};
              inv.accepted_at=args[0]; inv.updated_at=args[1];
              return {success:true,meta:{changes:1}};
            }
            if (sql.includes('INSERT INTO users')) {
              const inv=db.invites.find(x=>x.id===args[4]&&x.accepted_at===args[5]&&!x.accepted_user_id);
              if(!inv) return {success:true,meta:{changes:0}};
              db.users.push({id:args[0],tenant_id:inv.tenant_id,email:inv.email,password_hash:args[1],full_name:inv.full_name,role:inv.role,is_active:1,mfa_enabled:0});
              return {success:true,meta:{changes:1}};
            }
            if (sql.includes('UPDATE user_invitations SET accepted_user_id')) {
              // FK real: accepted_user_id solo puede apuntar a un usuario ya insertado.
              if(!db.users.some(u=>u.id===args[0])) throw new Error('FOREIGN KEY constraint failed');
              const inv=db.invites.find(x=>x.id===args[2]&&x.accepted_at===args[3]&&!x.accepted_user_id);
              if(!inv) return {success:true,meta:{changes:0}};
              inv.accepted_user_id=args[0]; inv.updated_at=args[1];
              return {success:true,meta:{changes:1}};
            }
            if (sql.includes('UPDATE doctors SET user_id')) {
              const user=db.users.find(u=>u.id===args[8]&&u.tenant_id===args[9]&&u.role==='doctor'&&u.is_active===1);
              const candidates=db.doctors.filter(d=>d.tenant_id===args[2]&&!d.user_id&&d.is_active===1
                && (String(d.full_name).trim().toLowerCase()===String(args[3]).trim().toLowerCase()
                  || (d.email && String(d.email).toLowerCase()===String(args[4]).toLowerCase())));
              if(!user||candidates.length!==1) return {success:true,meta:{changes:0}};
              candidates[0].user_id=args[0]; candidates[0].updated_at=args[1];
              return {success:true,meta:{changes:1}};
            }
            if (sql.includes('INSERT INTO audit_logs')) { db.auditLog.push({args}); return {success:true,meta:{changes:1}}; }
            if (sql.includes('UPDATE sessions SET last_seen_at')) return {success:true,meta:{changes:1}};
            throw new Error(sql);
          },
        };
      },
      first<T>(){return statement.bind().first<T>();}, all<T>(){return statement.bind().all<T>();}, run(){return statement.bind().run();}
    };
    return statement;
  }
  async batch(stmts: Array<{run():Promise<unknown>}>) { const out=[]; for(const s of stmts) out.push(await s.run()); return out; }
}

describe('invitación segura al panel', () => {
  it('crea doctor, manda enlace fragmento y acepta una sola vez', async () => {
    const db = new FakeD1();
    const tokenHash = await sha256hex('session-token-12345678901234567890');
    db.sessions.set(tokenHash,{id:'s1',user_id:'owner',token_hash:tokenHash,expires_at:new Date(Date.now()+86400000).toISOString(),last_seen_at:new Date().toISOString(),created_at:new Date().toISOString()});
    const fetchMock = vi.fn(async (_url:string, _init?:RequestInit) => new Response(JSON.stringify({id:'email-1'}),{status:200,headers:{'Content-Type':'application/json'}}));
    vi.stubGlobal('fetch', fetchMock);
    const app = new Hono<AppEnv>(); app.route('/api/auth',authRouter);
    const env = {DB:db as unknown as D1Database,APP_ENV:'production',DEMO_MODE:'false',TIMEZONE:'America/Mexico_City',APP_BASE_URL:'https://app.recepcionmedica.com',RESEND_API_KEY:'test-key',RESEND_FROM_EMAIL:'Recepcion Medica <avisos@citas.recepcionmedica.com>'} as AppEnv['Bindings'];
    const created = await app.request('/api/auth/invitations',{method:'POST',headers:{'Content-Type':'application/json',Cookie:'__Host-pm_session=session-token-12345678901234567890'},body:JSON.stringify({email:'doctor@example.com',fullName:'Dra. Prueba',role:'doctor',tenantId:'ginecologia'})},env);
    expect(created.status).toBe(201);
    expect(db.invites).toHaveLength(1);
    expect(db.invites[0].role).toBe('doctor');
    const sent = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    const match = String(sent.text).match(/#token=([A-Za-z0-9_-]+)/);
    expect(match).toBeTruthy();
    expect(db.invites[0].token_hash).not.toContain(match![1]);
    const accept = () => app.request('/api/auth/invite/accept',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:match![1],password:'contrasena-segura-123',passwordConfirmation:'contrasena-segura-123'})},env);
    expect((await accept()).status).toBe(201);
    expect(db.users.find(u=>u.email==='doctor@example.com')?.role).toBe('doctor');
    expect(db.invites[0].accepted_user_id).toBe(db.users.find(u=>u.email==='doctor@example.com')?.id);
    expect(db.doctors[0].user_id).toBe(db.users.find(u=>u.email==='doctor@example.com')?.id);
    expect((await accept()).status).toBe(410);
    vi.unstubAllGlobals();
  });
});
