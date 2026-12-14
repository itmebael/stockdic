// Run from the workspace root with @electric-sql/pglite available.
// All writes use a disposable, in-memory PostgreSQL instance.
const {PGlite}=require(process.env.PGLITE_PATH||'@electric-sql/pglite')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const sql=process.env.STOCK_PREVIOUS_SQL
  ? fs.readFileSync(process.env.STOCK_PREVIOUS_SQL,'utf8')+'\n'+fs.readFileSync('supabase/stock-directory-upgrade.sql','utf8')
  : fs.readFileSync('supabase/stock-fresh-install.sql','utf8')
;(async()=>{
const db=new PGlite()
await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
create schema auth; grant usage on schema auth to authenticated,anon;
create table auth.users(id uuid default gen_random_uuid(), raw_app_meta_data jsonb, created_at timestamptz default now(), deleted_at timestamptz);
create function auth.jwt() returns jsonb language sql stable as $$select current_setting('test.claims',true)::jsonb$$;
create function auth.uid() returns uuid language sql stable as $$select null::uuid$$;
create schema storage; grant usage on schema storage to authenticated,anon;
create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
create table storage.objects(bucket_id text, name text);
grant select,insert,delete on storage.objects to authenticated,anon;
alter table storage.objects enable row level security;
create function storage.foldername(text) returns text[] language sql immutable as $$select string_to_array($1,'/')$$;`)
try { await db.exec(sql) }catch(e){console.error(sql.slice(e.position-140,Number(e.position)+140));throw e}
if(process.env.TEST_ISOLATION_PATCH) {
  const patch=fs.readFileSync('supabase/clinic-isolation.sql','utf8')
  await db.exec(patch)
  await db.exec(patch)
}
const one=async q=>(await db.query(q)).rows[0]
const sign=id=>db.query("select set_config('test.claims',$1,false)",[JSON.stringify({app_metadata:{stock_clinic:id,stock_clerk:"Demo"}})])
const put=t=>"insert into "+t+"(item_id,description,category,unit,clinic_branch,ending_quantity,unit_price) values ('001','Test','Group','PCS','Clinic',20,2.5)"
assert.equal((await db.query("select * from stock_clinics")).rows.length,0)
const a=crypto.randomUUID(),b=crypto.randomUUID()
async function create(id,name){
await db.query('insert into auth.users(raw_app_meta_data) values ($1)',[JSON.stringify({stock_clinic:id,new_clinic_name:name,new_clinic_color:'#458124'})])
}
await create(a,'Pasay Clinic')
const lateUser=await one("insert into auth.users(raw_app_meta_data) values ('{}') returning id")
const metadata={stock_clinic:b,new_clinic_name:'South',new_clinic_color:'#234567'}
await db.query('update auth.users set raw_app_meta_data=$1 where id=$2',[JSON.stringify(metadata),lateUser.id])
await db.query('update auth.users set raw_app_meta_data=$1 where id=$2',[JSON.stringify({...metadata,provider:'email'}),lateUser.id])
await assert.rejects(create(crypto.randomUUID(),'pasay'))
await db.exec('set role anon')
assert.equal((await db.query('select * from stock_clinics')).rows.length,2)
await assert.rejects(db.query('select * from stock_clinic_items'))
await db.exec('set role authenticated')
await sign(a)
await db.exec(put('stock_clinic_items'))
await sign(b)
assert.equal((await db.query('select * from stock_clinic_items')).rows.length,0)
await db.exec(put('stock_clinic_items'))
await db.exec("update stock_clinic_items set ending_quantity=5")
await sign(a)
assert.equal((await one('select ending_quantity from stock_clinic_items')).ending_quantity,'20')
await assert.rejects(db.exec("update stock_clinic_items set clinic_id='"+b+"'"))
console.log('Schema and clinic creation passed')
await db.exec("update stock_clinics set dashboard_color='#234567'")
assert.equal((await one("select count(*) as n from stock_clinics where dashboard_color is not null")).n,1)
await db.exec("update stock_clinic_items set stock_target=40,reorder_level=5")
await assert.rejects(db.exec("update stock_clinic_items set reorder_level=50"))
await db.exec("insert into departments(name,clinic_id) values ('Test',public.clerk_clinic())")
await db.exec("insert into department_requests(clinic_id,department_id,reference_number,request_date,status) values (public.clerk_clinic(),1,'ABC',current_date,'pending')")
assert.equal((await one("select stock_clerk_name from department_requests")).stock_clerk_name,'Demo')
await db.exec("insert into request_items(request_id,stock_item_id,branch_stock_id,clinic_id,requested_quantity,unit) values (1,null,1,public.clerk_clinic(),3,'PCS')")
const approve=n=>db.exec("update department_requests set status='approved',approved_at=now(),release_bundle_scans='{\"stockdic:"+a+":1:1\":"+n+"}' where id=1")
await assert.rejects(approve(2))
await assert.rejects(db.exec("insert into request_items(request_id,branch_stock_id,clinic_id,requested_quantity,unit) values (1,2,public.clerk_clinic(),1,'PCS')"))
await approve(3)
assert.equal((await one('select ending_quantity from stock_clinic_items')).ending_quantity,'17')
assert.equal(Number((await one('select requested_amount from request_items_analytics')).requested_amount),7.5)
await assert.rejects(db.exec("update department_requests set status='pending' where id=1"))
console.log('Branch policies, request validation, approval and analytics passed')
await db.exec("set role anon")
const balance=async()=>Number((await one("select ending_quantity from scanner_catalog where id=1")).ending_quantity)
await assert.rejects(db.exec("select * from department_requests"))
await assert.rejects(db.exec("update stock_clinic_items set ending_quantity=1"))
const scan="select create_scanned_request('"+a+"',1,'Test','REQ-123-ABCDEF0123456789ABCDEF01','{\"stockdic:"+a+":1:2\":2}')"
await assert.rejects(db.query(scan))
await assert.rejects(db.query('select * from scanner_catalog'))
await db.exec('set role authenticated')
await sign(b)
for(const table of ['departments','department_requests','request_items','request_items_analytics']){
  assert.equal((await db.query('select * from '+table)).rows.length,0)
}
assert.equal((await db.query("select * from scanner_catalog where id=1")).rows.length,0)
assert.equal((await one('select ending_quantity from scanner_catalog')).ending_quantity,'5')
await assert.rejects(db.query(scan))
await sign(a)
await db.query(scan)
await db.query(scan)
assert.equal(await balance(),13)
await db.exec('set role anon')
await db.exec("insert into storage.objects values ('clinic-dr','"+a+"/test.png')")
await db.exec(`insert into vaccine_dr_requests(clinic_id,dr_number,record_date,items,source,dr_path,acknowledged_at) values('${a}','DR1',current_date,'[{"vaccine":"Test","quantity":1}]','old_dr','${a}/test.png',null) returning id`)
assert.equal((await one("select dr_number from pending_dr_queue")).dr_number,'DR1')
await assert.rejects(db.exec("select items from vaccine_dr_requests"))
await db.exec("set role authenticated")
await sign(a)
await db.exec("update vaccine_dr_requests set acknowledged_at=now()")
assert.equal((await db.query('select * from pending_dr_queue')).rows.length,0)
await db.exec("insert into storage.objects values ('buffer-proof','"+a+"/test.png')")
await db.exec(`insert into inventory_buffer_requests(clinic_id,request_month,items) values('${a}','2026-12-01','[{"stock_id":1,"category":"Group","unit":"PCS","name":"Test","quantity":5}]')`)
await sign(b)
await assert.rejects(db.exec("select complete_inventory_buffer(1,'"+a+"/test.png')"))
await sign(a)
await db.exec("select complete_inventory_buffer(1,'"+a+"/test.png')")
assert.equal((await one('select ending_quantity from stock_clinic_items')).ending_quantity,'18')
await assert.rejects(db.exec("select complete_inventory_buffer(1,'"+a+"/test.png')"))
console.log('Scanner, repeat submission, receipt queue and monthly buffer tests passed')
const repair=fs.readFileSync('supabase/repair-clinic-registration.sql','utf8')
await db.exec("reset role; drop trigger create_stock_clinic on auth.users")
const recovered='11111111-1111-4111-8111-111111111111'
for(const [id,date] of [[a,'2025-01-01'],[recovered,'2025-02-01']]){
  await db.query('insert into auth.users(raw_app_meta_data,created_at) values ($1,$2)',[JSON.stringify({stock_clinic:id,new_clinic_name:'Recovered',new_clinic_color:'#abcd12'}),date])
}
await db.exec(repair)
await db.exec(repair)
assert.equal((await one("select id from stock_clinics where name='Recovered'")).id,recovered)
await db.exec("insert into auth.users(raw_app_meta_data) values ('{}')")
await db.query("update auth.users set raw_app_meta_data=$1 where raw_app_meta_data='{}'",[JSON.stringify({stock_clinic:'22222222-2222-4222-8222-222222222222',new_clinic_name:'Later',new_clinic_color:'#458124'})])
await db.exec("set role anon")
assert.equal((await db.query("select id from stock_clinics where name in ('Recovered','Later')")).rows.length,2)
console.log('Registration recovery and delayed metadata passed')
const signatures=fs.readFileSync('supabase/clinic-audit-signatures.sql','utf8')
await db.exec('reset role')
await db.exec(signatures)
await db.exec(signatures)
await db.exec('set role anon')
const listSignatures='select * from clinic_audit_signatures'
await assert.rejects(db.query(listSignatures))
await db.exec('set role authenticated')
await sign(a)
const saveSignature=id=>db.query("insert into clinic_audit_signatures values ($1,$2) on conflict(clinic_id) do update set png=excluded.png returning png",[id,'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB'])
await saveSignature(a)
await saveSignature(a)
await sign(b)
assert.equal((await db.query(listSignatures)).rows.length,0)
await assert.rejects(saveSignature(a))
await db.exec('delete from clinic_audit_signatures')
await sign(a)
assert.equal((await db.query(listSignatures)).rows.length,1)
await db.exec('delete from clinic_audit_signatures')
assert.equal((await db.query(listSignatures)).rows.length,0)
console.log('Clinic signature isolation passed')
await db.close()
})().catch(e=>{console.error(e.message,e.where,e.detail);process.exitCode=1})
