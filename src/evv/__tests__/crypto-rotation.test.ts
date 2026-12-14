/**
 * DATA_ENCRYPTION_KEY rotation (docs/hipaa-dr-runbook.md): values written under the old key still
 * open while DATA_ENCRYPTION_KEY_PREVIOUS is set, and `rekeyField` moves them to the new key.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { decryptField, encryptField, rekeyField } from "@/lib/crypto";

const OLD = "a".repeat(64), NEW = "b".repeat(64);

test("old ciphertext opens through the previous key and is re-encrypted under the new one", () => {
  const saved = { cur: process.env.DATA_ENCRYPTION_KEY, prev: process.env.DATA_ENCRYPTION_KEY_PREVIOUS };
  try {
    process.env.DATA_ENCRYPTION_KEY = OLD;
    delete process.env.DATA_ENCRYPTION_KEY_PREVIOUS;
    const old = encryptField("123-45-6789");
    assert.equal(rekeyField(old), null, "already current");

    process.env.DATA_ENCRYPTION_KEY = NEW;
    assert.throws(() => decryptField(old), "without the previous key the old value does not open");
    assert.throws(() => rekeyField(old));

    process.env.DATA_ENCRYPTION_KEY_PREVIOUS = OLD;
    assert.equal(decryptField(old), "123-45-6789");
    const moved = rekeyField(old)!;
    assert.ok(moved && moved !== old);
    assert.equal(rekeyField(moved), null);

    delete process.env.DATA_ENCRYPTION_KEY_PREVIOUS;
    assert.equal(decryptField(moved), "123-45-6789", "the re-encrypted value needs only the new key");
  } finally {
    process.env.DATA_ENCRYPTION_KEY = saved.cur;
    if (saved.prev === undefined) delete process.env.DATA_ENCRYPTION_KEY_PREVIOUS; else process.env.DATA_ENCRYPTION_KEY_PREVIOUS = saved.prev;
  }
});
