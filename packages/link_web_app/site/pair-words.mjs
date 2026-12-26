import { locales } from "./locale.mjs";

// Like the chat, each published module carries only its own language.
export function pairWords(lang) {
  if (typeof __LINK_LANG__ === "string") return __LINK_PAIR__;
  const index = locales.indexOf(lang);
  const tr = (...words) => words[index] ?? words[2];
  return {
    inWechat: tr("请点微信右上角「···」，选「在浏览器打开」，再核对数字。", "請點微信右上角「···」，選「在瀏覽器打開」，再核對數字。", "Tap “···” at the top right of WeChat and choose “Open in browser”. Then compare the numbers.", "WeChat の右上の「···」から「ブラウザで開く」を選び、数字を照合してください。", "위챗 오른쪽 위의 「···」를 누르고 「브라우저로 열기」를 선택한 다음 숫자를 확인하세요."),
    inApp: tr("请点菜单，选「在浏览器打开」，再核对数字。", "請點選單，選「在瀏覽器打開」，再核對數字。", "Open this page in your browser from the app menu, then compare the numbers.", "メニューから「ブラウザで開く」を選び、数字を照合してください。", "메뉴에서 「브라우저로 열기」를 선택한 다음 숫자를 확인하세요."),
    phone_how: tr("电脑上打开 monoid.link/pair，再用手机自带的相机扫那个码。", "在電腦上打開 monoid.link/pair，再用手機內建的相機掃那個碼。", "On your computer, open monoid.link/pair, then scan the code with your phone's camera.", "パソコンで monoid.link/pair を開き、表示されたコードをスマホのカメラで読み取ってください。", "컴퓨터에서 monoid.link/pair 를 열고, 화면에 나온 코드를 휴대폰 기본 카메라로 스캔하세요."),
    code_title: tr("用手机自带的相机扫一下", "用手機內建的相機掃一下", "Scan with your phone's camera", "スマホのカメラで読み取ってください", "휴대폰 카메라로 스캔하세요"),
    code_note: tr("扫完，两边会显示同一个数，都点「是」。", "掃完，兩邊會顯示同一個數，都點「是」。", "After scanning, both show the same number. Say yes on both.", "読み取ると両方に同じ数字が出ます。どちらでも「はい」を押してください。", "스캔하면 양쪽에 같은 숫자가 나와요. 둘 다 「예」를 누르세요."),
    joining: tr("正在连上…", "正在連上…", "Connecting…", "接続しています…", "연결 중…"),
    ask_title_phone: tr("那台手机上也是这个数吗？", "那支手機上也是這個數嗎？", "Does your phone show the same number?", "スマホにも同じ数字が出ていますか？", "휴대폰에도 같은 숫자가 보이나요?"),
    ask_title_computer: tr("那台电脑上也是这个数吗？", "那台電腦上也是這個數嗎？", "Does your computer show the same number?", "パソコンにも同じ数字が出ていますか？", "컴퓨터에도 같은 숫자가 보이나요?"),
    ask_warn: tr("两边都点「是」，聊天就合到一起。不是你自己打开的，就点「不是」。", "兩邊都點「是」，聊天就合到一起。不是你自己打開的，就點「不是」。", "Say yes on both, and your chats are on both. If you did not open this yourself, say no.", "両方で「はい」を押すと、どちらでも同じチャットが使えます。自分で開いたものでなければ「いいえ」を押してください。", "양쪽에서 「예」를 누르면 두 기기에서 같은 대화를 볼 수 있어요. 직접 연 것이 아니라면 「아니요」를 누르세요."),
    ask_yes: tr("是", "是", "Yes", "はい", "예"),
    ask_no: tr("不是", "不是", "No", "いいえ", "아니요"),
    digits_note_phone: tr("在那台手机上也点「是」。", "在那支手機上也點「是」。", "Now say yes on your phone too.", "スマホでも「はい」を押してください。", "휴대폰에서도 「예」를 누르세요."),
    digits_note_computer: tr("在那台电脑上也点「是」。", "在那台電腦上也點「是」。", "Now say yes on your computer too.", "パソコンでも「はい」を押してください。", "컴퓨터에서도 「예」를 누르세요."),
    moving_out: tr("正在带过去…", "正在帶過去…", "Sending your chats…", "送っています…", "보내는 중…"),
    moving_in: tr("正在带过来…", "正在帶過來…", "Getting your chats…", "受け取っています…", "가져오는 중…"),
    why_same_person: tr("这两台已经是一起的，聊天都在。", "這兩台已經是一起的，聊天都在。", "These two already go together. Your chats are on both.", "この 2 台はもうつながっています。チャットは両方にあります。", "두 기기는 이미 연결되어 있어요. 대화는 양쪽에 다 있습니다."),
    why_both_have: tr("合起来超过了 8 个人，没法放在一起。两边的聊天都还在。", "合起來超過了 8 個人，沒法放在一起。兩邊的聊天都還在。", "Together these devices would have more than 8 profiles. Your chats are still on both devices.", "合わせると 8 人を超えるため、まとめられません。どちらのチャットもそのままです。", "합치면 8명이 넘어서 합칠 수 없어요. 양쪽 대화는 그대로 있어요."),
    why_none_has: tr("两边都还没有聊天。先聊起来，再扫一次。", "兩邊都還沒有聊天。先聊起來，再掃一次。", "Neither has any chats yet. Start one, then scan again.", "どちらにもまだチャットがありません。始めてから、もう一度読み取ってください。", "양쪽 모두 아직 대화가 없어요. 대화를 시작한 뒤 다시 스캔하세요."),
    why_said_no: tr("没有合到一起，两边都没有动。", "沒有合到一起，兩邊都沒有動。", "Nothing was brought together. Both are as they were.", "まとめませんでした。どちらもそのままです。", "합치지 않았어요. 양쪽 다 그대로예요."),
    why_stuck: tr("几次都没接上。看看是不是还有别人在扫这个码，再试一次。", "幾次都沒接上。看看是不是還有別人在掃這個碼，再試一次。", "It did not work several times in a row. Make sure nobody else is scanning this code, then try again.", "何度か続けてつながりませんでした。ほかの人がこのコードを読み取っていないか確かめて、もう一度お試しください。", "여러 번 연결되지 않았어요. 다른 사람이 이 코드를 스캔하고 있지 않은지 확인하고 다시 시도하세요."),
    why_taken: tr("这个码不能用了，扫一下屏幕上新的那个。", "這個碼不能用了，掃一下螢幕上新的那個。", "This code no longer works. Scan the new one on the screen.", "このコードはもう使えません。画面の新しいコードを読み取ってください。", "이 코드는 더 이상 쓸 수 없어요. 화면에 있는 새 코드를 스캔하세요."),
    why_lost: tr("断开了，再扫一次就好。", "斷開了，再掃一次就好。", "The connection was lost. Scan again.", "接続が切れました。もう一度読み取ってください。", "연결이 끊겼어요. 다시 스캔하세요."),
    why_unfinished: tr("那边没有收完，再扫一次。", "那邊沒有收完，再掃一次。", "The other one did not get all of it. Scan again.", "あちらで受け取りが終わりませんでした。もう一度読み取ってください。", "그쪽에서 다 받지 못했어요. 다시 스캔하세요."),
    why_too_old: tr("有一边的页面是旧的。两边都刷新一下，再扫一次。", "有一邊的頁面是舊的。兩邊都重新整理一下，再掃一次。", "One of the pages is out of date. Reload both and scan again.", "どちらかのページが古いようです。両方を再読み込みして、もう一度読み取ってください。", "한쪽 페이지가 오래된 버전이에요. 양쪽을 새로 고친 뒤 다시 스캔하세요."),
    why_offline: tr("没连上网，连上再试。", "沒連上網，連上再試。", "You are offline. Try again when you are back online.", "オフラインです。つながってから、もう一度お試しください。", "인터넷에 연결되어 있지 않아요. 연결한 뒤 다시 시도하세요."),
  };
}
