import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const db = new PGlite();
const one = async (sql) => Object.values((await db.query(sql)).rows[0])[0];
try {
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
create schema auth; create table auth.users(id uuid primary key);
insert into auth.users values('00000000-0000-4000-8000-000000000001');
create function auth.uid() returns uuid language sql as $$select current_setting('app.uid')::uuid$$;
grant usage on schema auth to authenticated;set app.uid='00000000-0000-4000-8000-000000000001';`);
  for (const name of [
    "01-empty-project",
    "02-whatsapp-only-if-missing",
    "03-server-settings",
    "04-tally-sync",
    "05-customer-ledgers",
    "06-delete-customer",
    "00-check-existing",
  ])
    await db.exec(readFileSync("setup/" + name + ".sql", "utf8"));
  await db.exec("set role authenticated");
  const b = await one("select create_business('Shop')");
  await db.exec(
    `insert into customers(business_id,name,mobile,opening_balance) values('${b}','Test','9876543210',10)`,
  );
  await db.exec(`insert into khata_tally_status(business_id,company,state) values('${b}','Test','online');
 insert into khata_tally_journal(business_id,doc_key,signature,state) values('${b}','out:1','abc','sending');
 update khata_tally_journal set state='done' where business_id='${b}'`);
  assert.equal(await one("select state from khata_tally_journal"), "done");
  await assert.rejects(
    one(
      `insert into khata_tally_journal(business_id,doc_key,signature,state) values('${b}','out:1','abc','sending') returning doc_key`,
    ),
    /duplicate/,
  );
  await assert.rejects(
    db.exec("update khata_tally_status set company='Other'"),
    /permission denied/,
  );
  const c = await one("select customer_id from customer_balances");
  assert.equal(
    await one("update customers set notes='Edited' where name='Test' returning notes"),
    "Edited",
  );
  const remove = (id, name, phone = "") =>
    one(`select khata_delete_customer('${b}','${id}','${name}','${phone}')`);
  assert.equal(await remove(c, "Test", "9876543210"), "opening_balance");
  const empty = await one(
    `insert into customers(business_id,name,mobile) values('${b}','Duplicate','') returning id`,
  );
  assert.equal(await remove(empty, "Outdated"), "changed");
  await db.exec("set app.uid='00000000-0000-4000-8000-000000000002'");
  assert.equal(await remove(empty, "Duplicate"), "forbidden");
  await db.exec("set app.uid='00000000-0000-4000-8000-000000000001'");
  assert.equal(await remove(empty, "Duplicate"), "deleted");
  assert.equal(await remove(empty, "Duplicate"), "missing");
  const importRow = (guid, name, mobile, preview = false) =>
    `select import_tally_customers('${b}','Test','[{"name":"${name}","guid":"${guid}","mobile":"${mobile}","address":"Delhi","days":15}]',${preview})`;
  assert.equal((await one(importRow("L1", "Trader", "", true)))[0].action, "create");
  assert.equal(+(await one("select count(*) from customers")), 1);
  const row = (await one(importRow("L1", "Trader", "")))[0];
  assert.equal(row.action, "create");
  assert.equal((await one(importRow("L1", "Trader", "9123456789")))[0].id, row.id);
  assert.equal(await remove(row.id, "Trader", "9123456789"), "tally");
  assert.equal((await one(importRow("L2", "Test", "9876543210")))[0].id, c);
  assert.match((await one(importRow("L3", "Test", "9876543210")))[0].error, /linked/);
  assert.match((await one(importRow("L1", "Renamed", "")))[0].error, /renamed/);
  assert.match((await one(importRow("L4", "Unrelated", "9123456789")))[0].error, /another/);
  assert.equal(+(await one("select count(*) from customers")), 2);
  assert.equal(await one("select mobile from customers where name='Trader'"), "9123456789");
  assert.equal(+(await one("select opening_balance from customers where name='Trader'")), 0);
  // Latest customer balances share the existing shop-scoped journal, separate from vouchers.
  const dueDoc = (amount) =>
    JSON.stringify({
      business: b,
      company: "Test",
      asOf: "2026-12-28",
      checkedAt: "2026-12-28T15:00:00Z",
      entries: [[row.id, amount]],
      unlinked: 0,
    });
  await db.query(
    "insert into khata_tally_journal(business_id,doc_key,signature,state,detail,updated_at) values($1,'snapshot:customer-dues:v1','tally-ledger-closing-inr-v1','done',$2,now())",
    [b, dueDoc(100000)],
  );
  for (const amount of [75000, 75000, 0]) {
    const out = await db.query(
      "update khata_tally_journal set detail=$1,state='done',updated_at=now() where business_id=$2 and doc_key='snapshot:customer-dues:v1' and signature='tally-ledger-closing-inr-v1' returning detail",
      [dueDoc(amount), b],
    );
    assert.equal(JSON.parse(out.rows[0].detail).entries[0][1], amount);
    assert.equal(
      +(await one(
        "select count(*) from khata_tally_journal where doc_key='snapshot:customer-dues:v1'",
      )),
      1,
    );
    assert.equal(+(await one("select balance_due from customer_balances where name='Trader'")), 0);
  }
  const attempt = `insert into whatsapp_messages(business_id,customer_id,kind,dedupe_key,recipient,message_preview) values('${b}','${row.id}','due_today','test-opt','919123456789','demo')`;
  await db.exec("reset role;" + attempt + ";set role authenticated");
  assert.equal(+(await one("select count(*) from whatsapp_messages")), 0);
  await db.exec(
    `select confirm_tally_contact('${b}','${row.id}','9123456789',true); reset role; ${attempt};set role authenticated`,
  );
  assert.equal(+(await one("select count(*) from whatsapp_messages")), 1);
  assert.equal((await one(importRow("L1", "Trader", "9876543211")))[0].id, row.id);
  assert.equal(
    await one("select approved_number from khata_tally_customers where guid='L1'"),
    null,
  );
  assert.equal(
    await one("select status from whatsapp_messages where dedupe_key='test-opt'"),
    "cancelled",
  );
  assert.equal(await one("select mobile from customers where name='Trader'"), "9876543211");
  await db.exec(
    `select confirm_tally_contact('${b}','${row.id}','9123456789',false); reset role;delete from whatsapp_messages where dedupe_key='test-opt';set role authenticated`,
  );
  const day = "(now() at time zone 'Asia/Kolkata')::date";
  const bill = (num, offset) =>
    `select create_bill_entry('${b}','${c}','${num}',${day}-2,'Test',100,25,'cash',${day}+${offset},'','${num}')`;
  const id = await one(bill("A", 0));
  assert.equal(await one(bill("A", 0)), id);
  await one(bill("B", 1));
  await one(bill("C", -1));
  assert.equal(+(await one("select total_pending from business_dashboard_summary")), 235);
  await db.exec(
    `reset role;insert into whatsapp_settings(business_id,connection_state,reminders_enabled,template_status) values('${b}','connected',true,'APPROVED'); set role service_role`,
  );
  assert.equal(await one("select queue_due_whatsapp_reminders()"), 3);
  assert.equal(await one("select queue_due_whatsapp_reminders()"), 0);
  await db.exec("reset role; set role authenticated");
  const pay = (amt, key) =>
    `select record_payment('${b}','${c}',null,${amt},'upi',now(),'','${key}')`;
  await assert.rejects(one(pay(236, "too-much")), /exceeds/);
  await one(pay(100, "partial"));
  await one(pay(100, "partial"));
  assert.equal(+(await one("select total_pending from business_dashboard_summary")), 135);
  await db.exec("reset role; set role service_role");
  const claimed = (await db.query("select * from claim_whatsapp_messages()")).rows;
  assert.deepEqual(claimed.map((r) => +r.amount_due).sort(), [50, 75]);
  assert.equal(
    await one("select count(*)::int from whatsapp_messages where status='cancelled'"),
    1,
  );
  await db.exec(`update whatsapp_messages set provider_message_id='test' where id='${claimed[0].id}';
select apply_whatsapp_status('test','read',now());select apply_whatsapp_status('test','sent',now());`);
  assert.equal(
    await one("select status from whatsapp_messages where provider_message_id='test'"),
    "read",
  );
  await db.exec("reset role; set role authenticated");
  await one(pay(135, "final"));
  const protectedId = await one(
    `insert into customers(business_id,name,mobile) values('${b}','History','') returning id`,
  );
  await db.exec(`reset role;
    insert into whatsapp_messages(business_id,customer_id,kind,dedupe_key,recipient,message_preview) values('${b}','${protectedId}','manual','historical','919123456789','old');
    set role authenticated`);
  assert.equal(await remove(protectedId, "History"), "reminders");
  await db.exec(`reset role;
    insert into bills(business_id,customer_id,bill_number,bill_date,due_date,description,total_amount,request_key) values('${b}','${protectedId}','Z99',current_date,current_date,'demo',1,'historybill');
    insert into payments(business_id,customer_id,amount,payment_method,paid_at,request_key) values('${b}','${protectedId}',1,'cash',now(),'historypay');
    set role authenticated`);
  assert.equal(await remove(protectedId, "History"), "ledger");
  assert.equal(await one(`select count(*)::int from customers where id='${protectedId}'`), 1);
  assert.equal(+(await one("select total_pending from business_dashboard_summary")), 0);
  await db.exec("reset role");
  const archiveSql = readFileSync("setup/07-customer-archive.sql", "utf8");
  await db.exec(archiveSql);
  await db.exec(archiveSql);
  await db.exec("set role authenticated");
  assert.equal(
    await one(
      "select to_regprocedure('public.khata_delete_customer(uuid,uuid,text,text)') is null",
    ),
    true,
  );
  const archive = (value) => one(`select khata_set_customer_archived('${b}','${c}',${value})`);
  const archived = () => one("select count(*)::int from khata_customer_archives");
  const history = () =>
    one(`select json_build_array(
     (select count(*) from bills),(select count(*) from payments),(select count(*) from whatsapp_messages),
     (select count(*) from khata_tally_customers),(select row_to_json(d) from business_dashboard_summary d))`);
  const before = await history();
  assert.equal(await archive(true), "archived");
  assert.equal(await archive(true), "archived");
  assert.equal(await archived(), 1);
  assert.deepEqual(await history(), before);
  await db.exec("set app.uid='00000000-0000-4000-8000-000000000002'");
  assert.equal(await archived(), 0);
  assert.equal(await archive(false), "forbidden");
  await db.exec("set app.uid='00000000-0000-4000-8000-000000000001'");
  assert.equal(await archive(false), "active");
  assert.equal(await archived(), 0);
  assert.deepEqual(await history(), before);
  await archive(true);
  await one(bill("AFTER-ARCHIVE", 0));
  assert.equal(await archived(), 0);
  assert.equal(await archive(true), "unsettled");
  await assert.rejects(db.exec("delete from khata_customer_archives"), /permission denied/);
  console.log(
    "Passed archive, restore, report preservation, new bill reactivation and archive isolation.",
  );
  await db.exec("set app.uid='00000000-0000-4000-8000-000000000002'");
  assert.equal(+(await one("select count(*) from bill_balances")), 0);
  assert.equal(+(await one("select count(*) from khata_tally_journal")), 0);
  assert.equal(+(await one("select count(*) from khata_tally_status")), 0);
  await assert.rejects(one(importRow("L9", "Foreign", "")), /admin required/);
  assert.equal(+(await one("select count(*) from khata_tally_customers")), 0);
  await assert.rejects(one(bill("foreign", 0)), /denied/);
  console.log(
    "Passed ledger, allocations, overpayment rollback, deduplication, cancellation, callbacks and shop isolation.",
  );
} catch (e) {
  console.error(e.message, e.where, e.position);
  process.exitCode = 1;
} finally {
  await db.close();
}
