import { readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
const generate = () => randomBytes(32).toString("hex");
const contents = readFileSync(".env.example", "utf8")
  .replaceAll("GENERATE_A_LONG_RANDOM_VALUE", generate)
  .replace("64_HEX_CHARACTERS_FROM_A_CSPRNG", generate);
writeFileSync(".env.local", contents, { flag: "wx", mode: 0o600 });
console.log(
  "Generated .env.local. Fill in Supabase and Meta values. Keep the encryption key backed up privately.",
);
