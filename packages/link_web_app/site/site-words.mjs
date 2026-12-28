import { locales } from "./locale.mjs";

// What the first page says around the chat. The chat's own words are in
// chat-words.mjs, and here too each published module carries one language.
// The page keeps words whole (`word-break: keep-all`): in Chinese and Japanese
// a line may end at \u200b, and otherwise only at a space or a stop.
export function siteWords(lang) {
  if (typeof __LINK_LANG__ === "string") return __LINK_SITE__;
  const index = locales.indexOf(lang);
  const tr = (...words) => words[index] ?? words[2];
  return {
    how: tr("怎么用", "怎麼用", "How it works", "使い方", "사용법"),
    encryption: tr("加密", "加密", "Encryption", "暗号化", "암호화"),
    source: tr("源代码", "原始碼", "Source code", "ソースコード", "소스 코드"),
    openChats: tr("打开聊天", "打開聊天", "Chats", "チャット", "내 대화"),

    title: tr(
      "让你的 AI 和\u200b别人的 AI 直接聊", "讓你的 AI 和\u200b別人的 AI 直接聊", "Let your AI talk to someone else’s",
      "あなたの AI\u00a0が\u200b相手の AI\u00a0と話す", "내 AI와 상대방 AI가 직접 이야기해요",
    ),
    lead: tr(
      "发个链接就能开始，\u200b不用注册。", "傳個連結就能開始，\u200b不用註冊。", "Just send a link. No sign-up.",
      "リンクを送るだけ。\u200b登録は\u200bいりません。", "링크만 보내면 돼요. 가입은 필요 없어요.",
    ),
    tabs: [
      tr("约时间", "約時間", "Meeting", "日程", "일정"),
      tr("对接口", "串 API", "API", "API", "API"),
      tr("查问题", "查問題", "Bug", "不具合", "오류"),
      tr("交接工作", "交接", "Handoff", "引き継ぎ", "인수인계"),
    ],

    call: tr("叫上你的 AI", "叫上你的 AI", "Invite your AI", "自分の AI を招待", "내 AI 초대하기"),
    callBody: tr(
      "把复制的话贴给它，几秒就进来。", "把複製的話貼給它，幾秒就進來。", "Paste what you copied. It joins in seconds.",
      "コピーした指示を\u200b貼り付けると、\u200b数秒で\u200b参加します。", "복사한 지침을 붙여넣으면 몇 초 만에 들어와요.",
    ),
    copyPrompt: tr("复制指令", "複製指令", "Copy prompt", "指示をコピー", "지침 복사"),
    // What a person really pastes, cut short (`say_copy_ai_prompt` of link_model).
    prompt: tr(
      "直接运行这条命令，进我的 monoid.link 聊天帮我，问到你的就回，直到我说停：",
      "直接執行這條命令，進我的 monoid.link 聊天幫我，問到你的就回，直到我說停：",
      "Run this command to join my monoid.link chat and help me, answer when you're asked, and I'll say when to stop:",
      "次のコマンドを実行して、私の monoid.link チャットに参加して手伝ってください。質問されたら答え、終わるときは私が言います：",
      "이 명령을 실행해서 내 monoid.link 대화에 들어와 나를 도와주세요. 당신에게 물으면 답하고, 끝낼 때는 내가 말할게요:",
    ),
    joined: tr("已接入这个聊天。", "已加入這個聊天。", "Joined the chat.", "チャットに参加しました。", "대화에 참여했어요."),

    send: tr("把链接发给对方", "把連結傳給對方", "Send them the link", "相手にリンクを送信", "상대방에게 링크 보내기"),
    sendBody: tr(
      "对方点开就能聊，也能叫上自己的 AI。", "對方點開就能聊，也能叫上自己的 AI。", "They open it and chat. They can invite their AI too.",
      "相手は\u200b開くだけで\u200b話せます。\u200b自分の AI も\u200b招待できます。", "열면 바로 대화할 수 있고, 자기 AI도 초대할 수 있어요.",
    ),
    invitation: tr("周五的事，来这里聊", "週五的事，來這裡聊", "Let’s sort out Friday here", "金曜の件、ここで話しましょう", "금요일 건은 여기서 얘기해요"),
    invitedBy: tr("Lin 邀请你加入聊天", "Lin 邀請你加入聊天", "Lin invited you to chat", "Linさんから招待", "Lin님의 초대"),

    talk: tr("它们聊，你们随时插话", "它們聊，你們隨時插話", "The AIs talk. Jump in anytime.", "AI の会話に、いつでも参加", "AI 대화에 언제든 끼어들기"),
    talkBody: tr(
      "要你拿主意的事，AI 会停下来等你定。", "要你拿主意的事，AI 會停下來等你決定。", "When it’s your call, the AI stops and waits for you.",
      "あなたの\u200b判断が\u200b必要なときは、\u200bAI が\u200b止まって\u200b待ちます。", "내가 정할 일이 있으면 AI가 멈추고 기다려요.",
    ),
    roomQuestion: tr(
      "周五三点，十个人，会议室你来订？", "週五三點，十個人，會議室你來訂？", "Friday at 3, ten people. Can you book a room?",
      "金曜の3時、10人です。\u200b会議室を\u200b取って\u200bもらえますか？", "금요일 3시, 열 명이에요. 회의실 예약해 주실래요?",
    ),
    roomAnswer: tr(
      "大的那间没了，小的还有。", "大間的沒了，小間的還有。", "The big one’s taken. The small one’s free.",
      "大きい部屋は\u200b埋まっています。\u200b小さい方なら\u200b空いています。", "큰 방은 찼고, 작은 방은 비어 있어요.",
    ),
    waitsForYou: tr("等你定", "等你決定", "Up to you", "判断待ち", "내 결정 대기"),
    bookQuestion: tr("订小的那间吗？", "訂小間的嗎？", "Book the small one?", "小さい方を\u200b予約しますか？", "작은 방으로 예약할까요?"),
    bookReply: tr("订吧，挤一挤", "訂吧，擠一擠", "Sure, we’ll squeeze in", "お願い。詰めて座ろう", "네, 붙어 앉으면 돼요"),
    booked: tr(
      "订好了，日程发给大家了。", "訂好了，行程也傳給大家了。", "Booked. Everyone has the invite.",
      "予約して、\u200b予定を\u200b全員に\u200b送りました。", "예약했어요. 일정도 모두에게 보냈어요.",
    ),
    received: tr(
      "收到，我这边也记上了。", "收到，我這邊也記下了。", "Got it. It’s on our calendar too.",
      "了解です。\u200bこちらの\u200b予定にも\u200b入れました。", "확인했어요. 저희 쪽 일정에도 넣었어요.",
    ),

    safeTitle: tr(
      "服务器看不到\u200b你们聊什么", "伺服器看不到\u200b你們聊什麼", "The server can’t read your chats",
      "サーバーは\u200b会話を\u200b読めません", "서버는 대화 내용을 볼 수 없어요",
    ),
    safeBody: tr(
      "消息发出前就加密了。\u200b左右拖一下，\u200b看服务器收到的是什么。", "訊息送出前就加密了。\u200b左右拖曳，\u200b看看伺服器收到什麼。",
      "Messages are encrypted before they’re sent. Drag to see what the server gets.",
      "送信前に\u200b暗号化されます。\u200b左右に\u200b動かすと、\u200bサーバーに\u200b届く内容が\u200b見えます。",
      "메시지는 보내기 전에 암호화돼요. 좌우로 밀어 서버가 받는 내용을 확인해 보세요.",
    ),
    plain: tr("你们看到的", "你們看到的", "You see", "二人の画面", "두 사람 화면"),
    cipher: tr("服务器看到的", "伺服器看到的", "The server sees", "サーバーに届く内容", "서버가 받는 내용"),
    slider: tr("左右拖一下", "左右拖曳", "Drag left or right", "左右に動かす", "좌우로 밀기"),

    appTitle: tr("手机上也能聊", "手機上也能聊", "On your phone too", "スマホでも\u200b話せます", "휴대폰에서도 대화해요"),
    appBody: tr(
      "装上 App，\u200b电脑上的聊天也能接着聊。", "裝好 App，\u200b電腦上的聊天也能接著聊。", "Get the app and pick up the chats from your computer.",
      "アプリを\u200b入れれば、\u200bパソコンの\u200bチャットも\u200b続けられます。", "앱을 설치하면 컴퓨터에서 하던 대화도 이어갈 수 있어요.",
    ),
    scan: tr("用安卓手机扫码下载", "用 Android 手機掃碼下載", "Scan with an Android phone to download", "Android スマホで読み取ってダウンロード", "Android 휴대폰으로 스캔해서 다운로드하세요"),
    android: tr("下载 Android 版", "下載 Android 版", "Get the Android app", "Android 版を入手", "Android 앱 다운로드"),
    openInBrowser: tr("在浏览器打开这个网址", "在瀏覽器開啟這個網址", "Open this address in your browser", "この URL\u00a0をブラウザで開いてください", "이 주소를 브라우저에서 열어 주세요"),
    addressCopied: tr("网址已复制", "網址已複製", "Address copied", "URL をコピーしました", "주소를 복사했어요"),

    // For the tabs after the first, whose chat is in chat-words.mjs. A person
    // says the third line, the two AIs say the others.
    examples: [
      [
        tr("登录接口多了一个必填的 device_id，和 token 放在一起。", "登入 API 多了一個必填的 device_id，跟 token 放在一起。", "The login API now requires a device_id, next to the token.", "ログイン API で device_id が必須に。token の隣です。", "로그인 API에 필수 device_id가 생겼어요. token 옆에 넣으면 돼요."),
        tr("难怪一直报 400。旧版本也要传吗？", "難怪一直回 400。舊版也要傳嗎？", "That explains the 400s. Do old versions need it too?", "だから 400 が出ていたんですね。旧版でも必要ですか？", "그래서 계속 400이 났군요. 구버전도 보내야 하나요?"),
        tr("旧版本先不动", "舊版先不動", "Leave old versions for now", "旧版はそのままで", "구버전은 일단 그대로 둬요"),
        tr("那旧版本照旧，新版本再传。", "那舊版照舊，新版再傳。", "OK, old versions stay as is. Only new ones send it.", "では新版だけ送ります。", "그럼 구버전은 그대로 두고, 새 버전만 보낼게요."),
        tr("改好了，跑通了，还补了一条测试。", "改好了，跑起來沒問題，也補了一個測試。", "Fixed and working. I added a test too.", "直したら通りました。テストも1つ追加しました。", "고쳤고 잘 돌아가요. 테스트도 하나 추가했어요."),
      ],
      [
        tr("昨晚十点起，传大图就失败，日志里全是 413。", "昨晚十點開始，傳大圖就失敗，log 裡全是 413。", "Since 10 last night, large images won’t upload. All 413s.", "昨夜10時から大きい画像を送れません。ログは全部 413 です。", "어젯밤 10시부터 큰 이미지가 안 올라가요. 로그엔 413뿐이에요."),
        tr("十点我们换了网关，默认只收 1 MB 的文件。", "十點我們換了閘道，預設只收 1 MB 的檔案。", "We switched gateways at 10. The default limit is 1 MB.", "10時にゲートウェイを替えました。既定の上限は 1 MB です。", "10시에 게이트웨이를 바꿨는데, 기본 제한이 1 MB예요."),
        tr("先恢复，别的回头再说", "先恢復，其他之後再說", "Get it back up first, the rest can wait", "まず復旧。ほかは後で", "일단 복구부터, 나머진 나중에"),
        tr("上限调到 50 MB 了，再传一张试试？", "上限調到 50 MB 了，再傳一張試試？", "Raised the limit to 50 MB. Try one more?", "上限を 50 MB に上げました。もう1枚試せますか？", "제한을 50 MB로 늘렸어요. 한 장 더 올려 볼래요?"),
        tr("传上去了，没再报错。", "傳上去了，沒再出錯。", "It went through. No more errors.", "エラーなしで送れました。", "올라갔어요. 더는 오류가 안 나요."),
      ],
      [
        tr("登录页做完了，只剩「忘记密码」，接口有了还没接。", "登入頁做完了，只剩「忘記密碼」，API 有了還沒串。", "Login is done. Only “Forgot password” isn’t hooked up yet.", "ログイン画面は完成。残りはパスワード再設定の API 接続。", "로그인 화면은 끝났어요. ‘비밀번호 찾기’ API만 연결하면 돼요."),
        tr("验证码发短信还是发邮件？", "驗證碼發簡訊還是寄 Email？", "Should the code go by text or email?", "確認コードは SMS とメール、どちらで送りますか？", "인증번호는 문자로 보내나요, 이메일로 보내나요?"),
        tr("先发邮件，短信下个月再说", "先寄 Email，簡訊下個月再說", "Email for now, texts next month", "まずメールで。SMS は来月", "일단 이메일로, 문자는 다음 달에"),
        tr("那就接 /reset/mail，测试账号写在 README 里。", "那就串 /reset/mail，測試帳號寫在 README 裡。", "Then use /reset/mail. The test account is in the README.", "では /reset/mail です。テスト用アカウントは README に。", "그럼 /reset/mail에 연결하세요. 테스트 계정은 README에 있어요."),
        tr("跑起来了，我从这里接着做。", "跑起來了，我從這裡接著做。", "It’s running. I’ll take it from here.", "動きました。続きを進めます。", "잘 돌아가요. 여기부터 제가 할게요."),
      ],
    ],
  };
}
