// Isolated test process only. Mock Windows protection and all external HTTP.
import cp from "node:child_process";
import fs from "node:fs";
import { join } from "node:path";
import { syncBuiltinESMExports } from "node:module";
const dir = process.env.LOCALAPPDATA;
cp.spawnSync = (_cmd, _args, { input }) => ({ status: 0, stdout: input });
syncBuiltinESMExports();
const user = {
  id: "12345678-4321-4321-8321-123456789012",
  email: "client@example.org",
};
const member = {
  business_id: user.id,
  member_role: "owner",
  businesses: { name: "Gupta Stores" },
};
globalThis.fetch = async (req, opts = {}) => {
  const u = new URL(req.url || req),
    path = u.pathname,
    method = opts.method || req.method || "GET";
  if (u.hostname === "127.0.0.1") {
    if (!opts.body.includes("<TALLYREQUEST>Export</TALLYREQUEST>"))
      fs.writeFileSync(join(dir, "unexpected-post"), "Tally import");
    const id = fs.readFileSync(join(dir, "ready"), "utf8");
    const body = opts.body.includes("KhataCompanies")
      ? '<COMPANY NAME="Gupta Retail"><GUID>' +
        id +
        "</GUID><BOOKSFROM>20250401</BOOKSFROM></COMPANY>"
      : opts.body.includes("KhataDebtors")
        ? fs.existsSync(join(dir, "empty-debtors"))
          ? ""
          : '<LEDGER NAME="Sample Customer"><GUID>TEST01</GUID><CLOSINGBALANCE TYPE="Amount">-1250.50</CLOSINGBALANCE></LEDGER>'
        : fs.existsSync(join(dir, "vouchers.xml"))
          ? fs
              .readFileSync(join(dir, "vouchers.xml"), "utf8")
              .replace(
                "<!--details-->",
                opts.body.includes("AllLedgerEntries")
                  ? ""
                  : fs.existsSync(join(dir, "details.xml"))
                    ? fs.readFileSync(join(dir, "details.xml"), "utf8")
                    : "",
              )
          : "";
    return new Response(
      "<ENVELOPE><HEADER><STATUS>1</STATUS></HEADER><BODY><DATA><COLLECTION>" +
        body +
        "</COLLECTION></DATA></BODY></ENVELOPE>",
    );
  }
  if (path.endsWith("/token"))
    return Response.json({
      user,
      access_token: "mock-token",
      refresh_token: "mock-refresh",
      expires_in: 3600,
      token_type: "bearer",
    });
  if (path.endsWith("/user")) return Response.json(user);
  if (path.endsWith("/business_members"))
    return Response.json(u.searchParams.get("select") === "member_role" ? member : [member]);
  if (path.endsWith("/rpc/import_tally_customers")) {
    const body = JSON.parse(opts.body);
    if (!body.p_preview) fs.writeFileSync(join(dir, "imported"), "1");
    return Response.json([
      { guid: "TEST01", action: "Create", id: body.p_preview ? null : user.id },
    ]);
  }
  if (path.endsWith("/rpc/record_payment") || path.endsWith("/rpc/create_bill_entry"))
    fs.writeFileSync(join(dir, "unexpected-post"), "Bill posting");
  if (path.endsWith("/khata_tally_journal")) {
    const key = "snapshot:customer-dues:v1";
    const file = join(dir, "snapshot.json");
    const current = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null;
    const eq = (field, value) => u.searchParams.get(field) === "eq." + value;
    if (method === "GET" && eq("doc_key", key)) return Response.json(current);
    if (method === "POST" || method === "PATCH") {
      const row = JSON.parse(opts.body);
      const update = method === "PATCH";
      if (
        update
          ? !current ||
            !["business_id", "doc_key", "signature", "updated_at"].every((k) => eq(k, current[k]))
          : current || row.doc_key !== key || row.business_id !== user.id
      )
        return Response.json({ message: "unexpected journal write" }, { status: 409 });
      fs.writeFileSync(file, JSON.stringify({ ...current, ...row }));
      fs.writeFileSync(join(dir, "dues.json"), row.detail);
      fs.writeFileSync(join(dir, "written"), "1");
      return Response.json({ doc_key: key });
    }
  }
  if (method !== "GET") fs.writeFileSync(join(dir, "written"), "1");
  if (path.endsWith("/khata_tally_status"))
    return Response.json(
      method === "GET" ? [{ company: "Gupta Retail" }] : { business_id: user.id },
    );
  return Response.json([]);
};
