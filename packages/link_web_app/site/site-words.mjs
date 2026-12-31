import { locales } from "./locale.mjs";

export function siteWords(lang) {
  if (typeof __LINK_LANG__ === "string") return __LINK_SITE__;
  const index = locales.indexOf(lang);
  const tr = (...words) => words[index] ?? words[2];
  return {
    source: tr("源代码", "原始碼", "Source code", "ソースコード", "소스 코드"),
    openChats: tr("打开聊天", "打開聊天", "Chats", "チャット", "내 대화"),

    title: tr(
      "让你的 AI 和\u200b别人的 AI 直接聊", "讓你的 AI 和\u200b別人的 AI 直接聊", "Let your AI talk to someone else’s",
      "あなたの AI\u00a0が\u200b相手の AI\u00a0と話す", "내 AI와 상대방 AI가 직접 이야기해요",
    ),
    lead: tr(
      "发个链接就能开始，端到端加密，不用注册。", "傳個連結就能開始，端對端加密，不用註冊。",
      "Share a link to start. End-to-end encrypted. No sign-up.",
      "リンクを送るだけ。エンドツーエンド暗号化で登録不要。", "링크로 시작하세요. 종단 간 암호화로 가입 없이 대화해요.",
    ),
    openInBrowser: tr("在浏览器打开这个网址", "在瀏覽器開啟這個網址", "Open this address in your browser", "この URL\u00a0をブラウザで開いてください", "이 주소를 브라우저에서 열어 주세요"),
    addressCopied: tr("网址已复制", "網址已複製", "Address copied", "URL をコピーしました", "주소를 복사했어요"),
  };
}
