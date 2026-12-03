import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
test('additive indexes preserve query results and eliminate scans',()=>{
 const db=new DatabaseSync(':memory:');
 db.exec(`CREATE TABLE cine_manual_fallback_inbox(file_unique_id TEXT NOT NULL DEFAULT '');
 CREATE INDEX idx_cine_manual_inbox_unique ON cine_manual_fallback_inbox(file_unique_id) WHERE file_unique_id!='';
 CREATE TABLE radar_posts(updated_at TEXT NOT NULL,caption TEXT);
 CREATE TABLE cine_classic_deliveries(status TEXT,delete_state TEXT,delete_lock_until TEXT);
 INSERT INTO cine_manual_fallback_inbox VALUES ('a'),('a'),(''),('b');
 INSERT INTO radar_posts VALUES ('2026-12-01','a'),('2026-11-01','b'),('2026-12-02','c');
 INSERT INTO cine_classic_deliveries VALUES ('sent','deleting','2026-12-01'),('queued','deleting','2026-12-01');`);
 const cases=[["SELECT COUNT(*) n FROM cine_manual_fallback_inbox WHERE file_unique_id='a'","cine_opt_inbox_unique_lookup_v3"],["SELECT COUNT(*) n FROM cine_manual_fallback_inbox WHERE file_unique_id=''","cine_opt_inbox_unique_lookup_v3"],["SELECT caption FROM radar_posts WHERE updated_at>='2026-11-01' ORDER BY updated_at DESC LIMIT 2","cine_opt_radar_posts_updated_v3"],["SELECT count(*) n FROM cine_classic_deliveries WHERE status='sent' AND delete_state='deleting' AND delete_lock_until<'2026-12-02'","cine_opt_classic_delete_lock_v3"]];
 const before=cases.map(([q])=>db.prepare(q).all());
 const migration=readFileSync(new URL('../migrations/090_d1_read_efficiency_v3.sql',import.meta.url),'utf8');
 db.exec(migration);db.exec(migration);
 for(const [i,[q,index]] of cases.entries()){assert.deepEqual(db.prepare(q).all(),before[i]);assert.ok(db.prepare('EXPLAIN QUERY PLAN '+q).all().some(r=>r.detail.includes(index)));}
 db.close();
});
