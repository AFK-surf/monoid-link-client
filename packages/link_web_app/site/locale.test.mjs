import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { locales, pickShellLang } from "./locale.mjs";
import { shellWords } from "./shell-words.mjs";
import { siteWords } from "./site-words.mjs";
import { chatWords } from "./chat-words.mjs";
import { pairWords } from "./pair-words.mjs";
import { downloadWords } from "./download-words.mjs";

test("the first supported browser language names one of the packaged modules", () => {
  for (const [languages, lang] of [
    [["zh-Hant-HK", "en"], "zh-TW"], [["zh-HK"], "zh-TW"], [["zh-MO"], "zh-TW"],
    [["zh-TW"], "zh-TW"], [["zh-Hans"], "zh"], [["zh-CN"], "zh"], [["en-GB"], "en"],
    [["de", "ja-JP", "ko"], "ja"], [["ko-KR"], "ko"], [["de"], "en"],
  ]) {
    assert.equal(pickShellLang({ languages }), lang);
    assert.ok(locales.includes(lang));
  }
  assert.equal(pickShellLang({ language: "ja" }), "ja");
});

test("each language has a complete set of page and message labels", () => {
  function startup(lang) {
    const { clipboard, ...labels } = shellWords[lang];
    return labels;
  }
  for (const labels of [chatWords, lang => chatWords(lang, true), pairWords, downloadWords, startup, lang => shellWords[lang].clipboard]) {
    const keys = Object.keys(labels("en")).sort();
    for (const lang of locales) {
      const row = labels(lang);
      assert.deepEqual(Object.keys(row).sort(), keys);
      for (const [name, value] of Object.entries(row)) {
        assert.ok(typeof value === "string" && value.trim(), lang + " " + name);
        assert.doesNotMatch(value, /Claude Code/, lang + " " + name);
      }
    }
  }
});

test("all four examples and the site around the chat are in each language", () => {
  for (const lang of locales) {
    const row = siteWords(lang);
    assert.deepEqual(Object.keys(row).sort(), Object.keys(siteWords("en")).sort());
    assert.equal(row.tabs.length, 4);
    assert.equal(row.examples.length, 3);
    for (const example of row.examples) assert.equal(example.length, 5);
    for (const text of Object.values(row).flat(2)) assert.ok(typeof text === "string" && text.trim(), lang);
  }
});

test("the site shows the sentence people really paste, up to the command", async () => {
  const words = await readFile(new URL("../../link_model/src/words.pion", import.meta.url), "utf8");
  const spoken = words.split("pub fn say_copy_ai_prompt(")[1].split("\n}")[0];
  const pasted = [...spoken.matchAll(/^ *"([^`"]+?) ?`/gm)].map(found => found[1].replace(" (it finishes in seconds)", ""));
  assert.deepEqual(locales.map(lang => siteWords(lang).prompt), pasted);
});
