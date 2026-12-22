// A saved squad size of 2 or 3 (hand-edited) loads as 4: the pages and Sell spares only know solo or four.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { defaultSettings, flushSettings, joinSettings, lightSettings, loadSettings, saveSettings } from "../src/lib/backend";

const stored = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage = {
  getItem: (k: string) => stored.get(k) ?? null,
  setItem: (k: string, v: string) => void stored.set(k, v),
  removeItem: (k: string) => void stored.delete(k),
};
beforeEach(() => stored.clear());

test("a squad of 2 or 3 loads as four; 1 and 4 stay", async () => {
  for (const [saved, loaded] of [[1, 1], [2, 4], [3, 4], [4, 4]] as const) {
    const s = defaultSettings();
    s.advice.squad = saved;
    saveSettings(() => joinSettings(JSON.stringify(lightSettings(s)), {}));
    await flushSettings();
    assert.equal((await loadSettings()).advice.squad, loaded, `saved ${saved}`);
  }
});
