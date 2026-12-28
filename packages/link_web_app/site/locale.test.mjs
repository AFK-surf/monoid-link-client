import test from "node:test";
import assert from "node:assert/strict";
import { locales, pickShellLang } from "./locale.mjs";
import { shellWords } from "./shell-words.mjs";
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
      }
    }
  }
});
