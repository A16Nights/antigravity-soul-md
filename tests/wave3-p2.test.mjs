import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { writeMemoryBridgeState, readMemoryBridgeState } from "../lib/memory-bridge.mjs";

test("Wave3: memory-bridge writes and reads Soul<->Lanxi shared state atomically", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "soul-bridge-"));
  const bp = path.join(tmp, "azure-memory-bridge.json");
  try {
    writeMemoryBridgeState({ defaultCard: "冷静工程助手", memory: { inject: true, scope: "persona", disabledCards: [] }, workspaceCards: { "/repo/a": "__none__" } }, bp);
    const read = readMemoryBridgeState(bp);
    assert.equal(read.activeCard, "冷静工程助手");
    assert.equal(read.cardMemoryEnabled, true);
    assert.equal(read.workspaceOverrides["/repo/a"], "__none__");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
