import * as R from "resedit";
import fs from "node:fs";
import { parseEnv } from "node:util";
import { execFileSync } from "node:child_process";
import { build } from "esbuild";
import assert from "node:assert/strict";
const read = fs.readFileSync,
  write = fs.writeFileSync;
fs.mkdirSync("dist", { recursive: true });

const env = parseEnv(read("public.env", "utf8")),
  key = env.VITE_SUPABASE_PUBLISHABLE_KEY,
  url = env.VITE_SUPABASE_URL;
assert(key.startsWith("sb_publishable_") && /^https:\/\/[a-z0-9]+\.supabase\.co$/.test(url));
assert.equal(process.version, "v" + JSON.parse(read("package/package.json")).version);
const html = read("index.html", "utf8").replace(
  "LOGO_DATA",
  read("../../public/khata-logo.png").toString("base64"),
);
const out = await build({
  entryPoints: ["main.mjs"],
  platform: "node",
  bundle: true,
  target: "node24",
  format: "cjs",
  metafile: true,
  outfile: "dist/app.cjs",
  define: { PUBLIC_URL: JSON.stringify(url), PUBLIC_KEY: JSON.stringify(key) },
  plugins: [
    {
      name: "html",
      setup(b) {
        b.onLoad({ filter: /\.html$/ }, () => ({
          contents: html,
          loader: "text",
        }));
      },
    },
  ],
});
let licenses = "";
for (const dir of new Set(
  Object.keys(out.metafile.inputs)
    .map((p) => p.match(/^(?:.*\/)?node_modules\/(?:@[^/]+\/)?[^/]+/)?.[0])
    .filter(Boolean),
)) {
  const name = fs.readdirSync(dir).find((n) => /^license(\.\w+)?$/i.test(n));
  if (name) licenses += "\n" + dir + "\n" + read(dir + "/" + name, "utf8") + "\n";
  else if (dir.endsWith("/@nodable/entities"))
    licenses +=
      "\n@nodable/entities - Copyright Amit Gupta\n" +
      read("node_modules/fast-xml-parser/LICENSE", "utf8");
  else throw Error(dir);
}
assert(
  licenses.includes("fast-xml-parser") && licenses.includes("supabase-js"),
  "Dependency license collection failed",
);
write("dist/Third-party.txt", licenses);
write(
  "dist/sea.json",
  JSON.stringify({
    main: "dist/app.cjs",
    output: "dist/sea.blob",
    disableExperimentalSEAWarning: true,
    useSnapshot: false,
    useCodeCache: false,
  }),
);
execFileSync(process.execPath, ["--experimental-sea-config", "dist/sea.json"]);
const exe = R.NtExecutable.from(read("package/bin/node.exe"), {
  ignoreCert: true,
});
exe.newHeader.optionalHeader.subsystem = 2;
const res = R.NtExecutableResource.from(exe);
const icon = R.Data.IconFile.from(read("../../public/favicon.ico"));
R.Resource.IconGroupEntry.replaceIconsForResource(
  res.entries,
  1,
  1033,
  icon.icons.map((i) => i.data),
);
const v = R.Resource.VersionInfo.fromEntries(res.entries)[0];
v.setStringValues(
  { lang: 1033, codepage: 1200 },
  {
    CompanyName: "Digital Udhaar Khata",
    FileDescription: "Khata Connect",
    InternalName: "KhataConnect",
    OriginalFilename: "KhataConnect.exe",
    ProductName: "Khata Connect",
    ProductVersion: "1.2.0",
    FileVersion: "1.2.0",
    LegalCopyright: "Includes Node.js and third-party software. See notices.",
  },
);
v.outputToResourceEntries(res.entries);
const blob = read("dist/sea.blob");
res.entries.push({
  type: 10,
  id: "NODE_SEA_BLOB",
  lang: 0,
  codepage: 0,
  bin: blob.buffer.slice(blob.byteOffset, blob.byteOffset + blob.byteLength),
});
res.outputResource(exe);
const bytes = Buffer.from(exe.generate());
const fuse = "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2:";
const index = bytes.indexOf(fuse + "0");
assert(index > 0 && bytes.lastIndexOf(fuse + "0") === index);
bytes[index + fuse.length] = 49;
const check = R.NtExecutable.from(bytes);
assert.equal(check.newHeader.optionalHeader.subsystem, 2);
assert(
  Buffer.from(
    R.NtExecutableResource.from(check).entries.find(
      (i) => i.type === 10 && i.id === "NODE_SEA_BLOB",
    ).bin,
  ).equals(blob),
);
write("dist/KhataConnect.exe", bytes);
