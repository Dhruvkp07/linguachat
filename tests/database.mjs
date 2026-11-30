import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const db = new PGlite();
const schemaUrl = new URL("../linguachat/supabase/schema.sql", import.meta.url);
const schema = await readFile(schemaUrl, "utf8");
const original = process.env.LINGUACHAT_LEGACY_REF
  ? execFileSync("git", ["show", `${process.env.LINGUACHAT_LEGACY_REF}:linguachat/supabase/schema.sql`], { encoding: "utf8" })
  : null;

await db.exec(`
  create role anon;
  create role authenticated;
  create schema auth;
  create schema storage;
  create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
  $$;
  create function auth.jwt() returns jsonb language sql stable as $$
    select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb
  $$;
  create function auth.role() returns text language sql stable as $$
    select nullif(current_setting('request.jwt.claim.role', true), '')
  $$;
  create publication supabase_realtime;
  create table storage.buckets (
    id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]
  );
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
  alter table storage.objects enable row level security;
  create function storage.foldername(name text) returns text[] language sql as $$
    select (string_to_array(name, '/'))[1:cardinality(string_to_array(name, '/')) - 1]
  $$;
  grant usage on schema auth, storage to authenticated, anon;
  grant all on storage.objects to authenticated, anon;
  alter default privileges in schema public grant all on tables to authenticated, anon;
`);

const [alice, bob, outsider] = [
  "10000000-0000-4000-8000-000000000001",
  "10000000-0000-4000-8000-000000000002",
  "10000000-0000-4000-8000-000000000003",
];
const emails = new Map([[alice, "alice@example.test"], [bob, "bob@example.test"], [outsider, "eve@example.test"]]);
const asUser = async (id) => {
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claims', $2, false)",
    [id, JSON.stringify({ email: emails.get(id) })]);
  await db.exec("set role authenticated");
};
async function seedProfile(id, username) {
  await db.exec("reset role");
  await db.query("insert into auth.users values ($1)", [id]);
  await asUser(id);
  await db.query("insert into profiles (id,email,username) values ($1,$2,$3)", [id, emails.get(id), username]);
}

if (original) {
  // PGlite includes gen_random_uuid() in core. The original schema's optional
  // extension is supplied by hosted Supabase.
  await db.exec(original.replace("create extension if not exists pgcrypto;", ""));
  await db.exec("reset role");
  await db.query("insert into auth.users values ($1), ($2)", [alice, bob]);
  await db.query("insert into profiles (id,email,username) values ($1,$2,'alice_lee'), ($3,$4,'bobby')",
    [alice, emails.get(alice), bob, emails.get(bob)]);
  const { rows: [chat] } = await db.query("insert into conversations (created_by) values ($1) returning id", [alice]);
  await db.query("insert into conversation_members values ($1,$2), ($1,$3)", [chat.id, alice, bob]);
  await db.query("insert into messages (conversation_id,sender_id,original_text) values ($1,$2,'legacy chat')", [chat.id, alice]);
}
await db.exec(schema);
await db.exec(schema);

if (!original) {
  await seedProfile(alice, "alice_lee");
  await seedProfile(bob, "bobby");
}
await seedProfile(outsider, "eve");

await asUser(alice);
assert.equal((await db.query("select * from profiles")).rows.length, 1);
assert.equal((await db.query("select id from find_chat_profile('@ALICE_LEE')")).rows[0].id, alice);
assert.equal((await db.query("select id from find_chat_profile('bob@example.test')")).rows[0].id, bob);
assert.equal((await db.query("select id from find_chat_profile('@alice%')")).rows.length, 0);
await assert.rejects(db.query("update profiles set email='other@example.test' where id = $1", [alice]), /row-level security/);

const { rows: [{ id: chat }] } = await db.query("select start_direct_chat($1) as id", [bob]);
const { rows: [{ id: otherChat }] } = await db.query("select start_direct_chat($1) as id", [outsider]);
assert.equal((await db.query("select * from conversation_members where conversation_id = $1", [chat])).rows.length, 2);
assert.equal((await db.query("select * from list_direct_chats()")).rows.length, 2);
if (original) {
  assert.equal((await db.query("select * from list_direct_chats() where id=$1", [chat])).rows[0].last_message.original_text, "legacy chat");
}
const { rows: [message] } = await db.query(
  "insert into messages (conversation_id, sender_id, original_text) values ($1, $2, 'hello') returning *", [chat, alice],
);
assert.equal((await db.query("select * from list_direct_chats() where id=$1", [chat])).rows[0].last_message.id, message.id);
await db.query("select read_chat_messages($1, array[$2]::uuid[])", [chat, message.id]);
assert.equal((await db.query("select read_at from messages where id=$1", [message.id])).rows[0].read_at, null);

await asUser(outsider);
assert.equal((await db.query("select * from messages where conversation_id=$1", [chat])).rows.length, 0);
assert.equal((await db.query("select * from list_direct_chats() where id=$1", [chat])).rows.length, 0);
await db.query("select read_chat_messages($1, array[$2]::uuid[])", [chat, message.id]);

await asUser(bob);
assert.equal((await db.query("select start_direct_chat($1) as id", [alice])).rows[0].id, chat);
assert.equal((await db.query("select read_at from messages where id=$1", [message.id])).rows[0].read_at, null);
await db.query("select read_chat_messages($1, array[$2]::uuid[])", [chat, message.id]);
assert.ok((await db.query("select read_at from messages where id=$1", [message.id])).rows[0].read_at);
await assert.rejects(db.query("update messages set original_text='edited' where id=$1", [message.id]), /permission denied/);
assert.equal((await db.query("delete from messages where id=$1 returning id", [message.id])).rows.length, 0);

await asUser(alice);
await assert.rejects(db.query(
  "insert into messages (conversation_id,sender_id,reply_to_id) values ($1,$2,$3)", [otherChat, alice, message.id],
), /no longer available/);
const { rows: [reply] } = await db.query(
  "insert into messages (conversation_id,sender_id,reply_to_id) values ($1,$2,$3) returning *", [chat, alice, message.id],
);
await db.query("delete from messages where id=$1", [message.id]);
assert.equal((await db.query("select reply_to_id from messages where id=$1", [reply.id])).rows[0].reply_to_id, null);

await db.exec("reset role; set role anon");
await assert.rejects(db.query("select * from list_direct_chats()"), /permission denied/);
await db.close();
console.log(original ? "Legacy schema upgrade and database checks passed" : "Fresh database checks passed");
