import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

function encryptionKey(): Buffer {
  const value = process.env["WHATSAPP_TOKEN_ENCRYPTION_KEY"];
  if (!value || !/^[0-9a-fA-F]{64}$/.test(value)) {
    throw new Error(
      "WHATSAPP_TOKEN_ENCRYPTION_KEY must be a 32-byte key encoded as 64 hex characters.",
    );
  }
  return Buffer.from(value, "hex");
}

export function encryptWhatsappToken(token: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return {
    encrypted_access_token: ciphertext.toString("base64"),
    token_iv: iv.toString("base64"),
    token_auth_tag: cipher.getAuthTag().toString("base64"),
  };
}

export function decryptWhatsappToken(input: {
  encrypted_access_token: string;
  token_iv: string;
  token_auth_tag: string;
}): string {
  const decipher = createDecipheriv(
    "aes-256-gcm",
    encryptionKey(),
    Buffer.from(input.token_iv, "base64"),
  );
  decipher.setAuthTag(Buffer.from(input.token_auth_tag, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(input.encrypted_access_token, "base64")),
    decipher.final(),
  ]).toString("utf8");
}
