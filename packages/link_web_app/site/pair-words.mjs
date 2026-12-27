import { locales } from "./locale.mjs";

// Like the chat, each published module carries only its own language.
export function pairWords(lang) {
  if (typeof __LINK_LANG__ === "string") return __LINK_PAIR__;
  const index = locales.indexOf(lang);
  const tr = (...words) => words[index] ?? words[2];
  return {
    ring_wait: tr("去另一台设备上查看登录请求。", "到另一台裝置上查看登入要求。", "Check the sign-in request on your other device.", "もう一台の端末でログインのリクエストを確認してください。", "다른 기기에서 로그인 요청을 확인해 주세요."),
    ring_none: tr("还没连上其他设备。", "還沒連上其他裝置。", "No other device has connected yet.", "他の端末にはまだ接続していません。", "아직 다른 기기에 연결되지 않았어요."),
    ring_scan: tr("也可以用原来的手机扫码", "也可以用原來的手機掃碼", "Or scan with your old phone", "元のスマホでの読み取りもできます", "기존 휴대폰으로 스캔해도 돼요"),
    scan_phone: tr("用另一部手机的相机扫码", "用另一支手機的相機掃碼", "Scan with your other phone’s camera", "もう 1 台のスマホのカメラで読み取ってください", "다른 휴대폰의 카메라로 스캔하세요"),
    scan_computer: tr("用你的手机相机扫码", "用你的手機相機掃碼", "Scan with your phone’s camera", "スマホのカメラで読み取ってください", "휴대폰 카메라로 스캔하세요"),
    scan_note: tr("两边的六位数相同，就在两边都点「是」。", "兩邊的六位數相同，就在兩邊都點「是」。", "Check that the six digits match, then choose Yes on both devices.", "両方に同じ 6 桁の数字が出たら、両方で「はい」を押してください。", "양쪽에 표시된 여섯 자리가 같으면 두 기기에서 모두 ‘예’를 누르세요."),
    ring_skip: tr("不等了，直接用", "不等了，直接用", "Skip for now", "待たずに使う", "바로 쓰기"),
    ring_review: tr("查看登录请求", "查看登入要求", "Review sign-in", "ログインを確認", "로그인 요청 확인"),
    ring_phone: tr("另一部手机想登录你的账号。那边显示的也是这组数字吗？", "另一支手機想登入你的帳號。那邊顯示的也是這組數字嗎？", "Another phone wants to sign in to your account. Does it show these numbers?", "別のスマホからのログインです。そちらにも同じ数字が表示されていますか？", "다른 휴대폰에서 로그인하려고 해요. 그쪽에도 같은 숫자가 보이나요?"),
    ring_computer: tr("另一台电脑想登录你的账号。那边显示的也是这组数字吗？", "另一台電腦想登入你的帳號。那邊顯示的也是這組數字嗎？", "Another computer wants to sign in to your account. Does it show these numbers?", "別のパソコンからのログインです。そちらにも同じ数字が表示されていますか？", "다른 컴퓨터에서 로그인하려고 해요. 그쪽에도 같은 숫자가 보이나요?"),
    ring_warn: tr("两边都点「是」，聊天就会合到一起。", "兩邊都點「是」，聊天就會合在一起。", "Choosing Yes on both devices combines their chats.", "両方で「はい」を押すと、チャットが一緒になります。", "양쪽에서 ‘예’를 누르면 대화가 합쳐져요."),
    ring_no: tr("不是我", "不是我", "Not me", "私じゃない", "내가 아니에요"),
    ring_quiet: tr("今天别再问", "今天別再問", "Mute for a day", "1 日通知しない", "하루 동안 끄기"),
    Offline: tr("连上网再试。", "連上網再試。", "Connect to the internet and try again.", "ネットに接続してからお試しください。", "인터넷에 연결한 후 다시 시도해 주세요."),
    Later: tr("暂时无法登录，稍后再试。", "暫時無法登入，稍後再試。", "Can’t sign in right now. Try again later.", "今はログインできません。しばらくしてからお試しください。", "지금은 로그인할 수 없어요. 잠시 후 다시 시도해 주세요."),
    Again: tr("这次登录已失效，请重新登录。", "這次登入已失效，請重新登入。", "This sign-in expired. Sign in again.", "有効期限が切れました。もう一度ログインしてください。", "로그인 시간이 만료됐어요. 다시 로그인해 주세요."),
    Full: tr("这个账号已满。", "這個帳號已滿。", "This account is full.", "アカウントの上限に達しました。", "이 계정은 한도에 도달했어요."),
    inWechat: tr("请点微信右上角「···」，选「在浏览器打开」，再核对数字。", "請點微信右上角「···」，選「在瀏覽器打開」，再核對數字。", "Tap “···” at the top right of WeChat and choose “Open in browser”. Then compare the numbers.", "WeChat の右上の「···」から「ブラウザで開く」を選び、数字を照合してください。", "위챗 오른쪽 위의 「···」를 누르고 「브라우저로 열기」를 선택한 다음 숫자를 확인하세요."),
    inApp: tr("请点菜单，选「在浏览器打开」，再核对数字。", "請點選單，選「在瀏覽器打開」，再核對數字。", "Open this page in your browser from the app menu, then compare the numbers.", "メニューから「ブラウザで開く」を選び、数字を照合してください。", "메뉴에서 「브라우저로 열기」를 선택한 다음 숫자를 확인하세요."),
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
