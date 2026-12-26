// Same language order as the chat. Only the pairing dialog loads this copy.
const words = {
  inWechat: ["请点微信右上角「···」，选「在浏览器打开」，再核对数字。", "請點微信右上角「···」，選「在瀏覽器打開」，再核對數字。", "Tap “···” at the top right of WeChat and choose “Open in browser”. Then compare the numbers.", "WeChat の右上の「···」から「ブラウザで開く」を選び、数字を照合してください。", "위챗 오른쪽 위의 「···」를 누르고 「브라우저로 열기」를 선택한 다음 숫자를 확인하세요."],
  inApp: ["请点菜单，选「在浏览器打开」，再核对数字。", "請點選單，選「在瀏覽器打開」，再核對數字。", "Open this page in your browser from the app menu, then compare the numbers.", "メニューから「ブラウザで開く」を選び、数字を照合してください。", "메뉴에서 「브라우저로 열기」를 선택한 다음 숫자를 확인하세요."],
  phone_how: ["电脑上打开 monoid.link，点「我」里的「在手机上接着聊」，再用手机自带的相机扫那个码。", "在電腦上開啟 monoid.link，點「我」裡的「在手機上接著聊」，再用手機內建的相機掃描那個碼。", "On your computer, open monoid.link and choose “Continue on your phone” under “Me”. Scan the code with your phone’s camera.", "パソコンで monoid.link を開き、「自分」から「スマホで続ける」を選び、スマホのカメラでコードを読み取ってください。", "컴퓨터에서 monoid.link를 열고 「나」에서 「휴대폰에서 이어가기」를 누른 다음 휴대폰 기본 카메라로 코드를 스캔하세요."],
  code_title: ["用手机自带的相机扫一下", "用手機內建的相機掃一下", "Scan with your phone's camera", "スマホのカメラで読み取ってください", "휴대폰 카메라로 스캔하세요"],
  code_note_with_chats: ["扫完先核对数字。两边都有聊天时，两边都要确认。", "掃完先核對數字。兩邊都有聊天時，兩邊都要確認。", "Compare the numbers after scanning. If both devices have chats, confirm on both.", "読み取ったら数字を見比べてください。両方にチャットがある場合は、両方で確認します。", "스캔한 뒤 숫자를 비교하세요. 두 기기 모두에 대화가 있다면 양쪽에서 확인하세요."],
  code_note_without_chats: ["扫完在手机上点「是」，手机上的聊天就到这里。", "掃完在手機上點「是」，手機上的聊天就到這裡。", "Then say yes on your phone, and its chats are here too.", "読み取ったあとスマホで「はい」を押すと、スマホのチャットがここでも使えます。", "스캔한 뒤 휴대폰에서 「예」를 누르면 휴대폰의 대화를 여기서도 볼 수 있어요."],
  joining: ["正在连上…", "正在連上…", "Connecting…", "接続しています…", "연결 중…"],
  ask_title_phone: ["把这里的聊天带到那台手机上？", "把這裡的聊天帶到那支手機上？", "Bring these chats to that phone?", "ここのチャットを、あのスマホでも使いますか？", "이 대화들을 그 휴대폰에서도 볼까요?"],
  ask_title_computer: ["把这里的聊天带到那台电脑上？", "把這裡的聊天帶到那台電腦上？", "Bring these chats to that computer?", "ここのチャットを、あのパソコンでも使いますか？", "이 대화들을 그 컴퓨터에서도 볼까요?"],
  ask_check: ["它上面显示的是 {digits} 吗？", "它上面顯示的是 {digits} 嗎？", "Does it show {digits}?", "画面に {digits} と出ていますか？", "화면에 {digits}이 보이나요?"],
  ask_warn: ["那边会看到你的全部聊天。不是你自己打开的，就点「不是」。", "那邊會看到你的全部聊天。不是你自己打開的，就點「不是」。", "It will see all of your chats. If you did not open it yourself, say no.", "あちらにすべてのチャットが表示されます。自分で開いたものでなければ「いいえ」を押してください。", "그쪽에서 모든 대화를 볼 수 있게 돼요. 직접 연 것이 아니라면 「아니요」를 누르세요."],
  ask_yes: ["是，带过去", "是，帶過去", "Yes, bring them", "はい", "예"],
  ask_no: ["不是", "不是", "No", "いいえ", "아니요"],
  digits_note_phone: ["在手机上核对数字，一样再点「是」", "在手機上核對數字，一樣再點「是」", "Check the number on your phone. If it matches, tap “Yes”.", "スマホで数字を確認し、同じなら「はい」を押してください", "휴대폰에서 숫자를 확인하고 같으면 「예」를 누르세요"],
  digits_note_computer: ["在电脑上核对数字，一样再点「是」", "在電腦上核對數字，一樣再點「是」", "Check the number on your computer. If it matches, click “Yes”.", "パソコンで数字を確認し、同じなら「はい」を押してください", "컴퓨터에서 숫자를 확인하고 같으면 「예」를 누르세요"],
  moving_out: ["正在搬过去…", "正在搬過去…", "Sending your chats…", "送っています…", "보내는 중…"],
  moving_in: ["正在搬过来…", "正在搬過來…", "Getting your chats…", "受け取っています…", "가져오는 중…"],
  why_same_person: ["这两台已经是一起的，聊天都在。", "這兩台已經是一起的，聊天都在。", "These two already go together. Your chats are on both.", "この 2 台はもうつながっています。チャットは両方にあります。", "두 기기는 이미 연결되어 있어요. 대화는 양쪽에 다 있습니다."],
  why_both_have: ["合起来超过了 8 个人，没法放在一起。两边的聊天都还在。", "合起來超過了 8 個人，沒法放在一起。兩邊的聊天都還在。", "Together these devices would have more than 8 profiles. Your chats are still on both devices.", "合わせると 8 人を超えるため、まとめられません。どちらのチャットもそのままです。", "합치면 8명이 넘어서 합칠 수 없어요. 양쪽 대화는 그대로 있어요."],
  why_none_has: ["两边都还没有聊天。先聊起来，再扫一次。", "兩邊都還沒有聊天。先聊起來，再掃一次。", "Neither has any chats yet. Start one, then scan again.", "どちらにもまだチャットがありません。始めてから、もう一度読み取ってください。", "양쪽 모두 아직 대화가 없어요. 대화를 시작한 뒤 다시 스캔하세요."],
  why_said_no: ["没有带过去，聊天还在原来那台上。", "沒有帶過去，聊天還在原來那台上。", "Nothing was brought over. Your chats are where they were.", "何も送られていません。チャットは元の端末にあります。", "아무것도 보내지 않았어요. 대화는 원래 기기에 그대로 있습니다."],
  why_taken: ["这个码不能用了，扫一下屏幕上新的那个。", "這個碼不能用了，掃一下螢幕上新的那個。", "This code no longer works. Scan the new one on the screen.", "このコードはもう使えません。画面の新しいコードを読み取ってください。", "이 코드는 더 이상 쓸 수 없어요. 화면에 있는 새 코드를 스캔하세요."],
  why_lost: ["断开了，再扫一次就好。", "斷開了，再掃一次就好。", "The connection was lost. Scan again.", "接続が切れました。もう一度読み取ってください。", "연결이 끊겼어요. 다시 스캔하세요."],
  why_unfinished: ["那边没有收完，再扫一次。", "那邊沒有收完，再掃一次。", "The other one did not get all of it. Scan again.", "あちらで受け取りが終わりませんでした。もう一度読み取ってください。", "그쪽에서 다 받지 못했어요. 다시 스캔하세요."],
  why_too_old: ["有一边的页面是旧的。两边都刷新一下，再扫一次。", "有一邊的頁面是舊的。兩邊都重新整理一下，再掃一次。", "One of the pages is out of date. Reload both and scan again.", "どちらかのページが古いようです。両方を再読み込みして、もう一度読み取ってください。", "한쪽 페이지가 오래된 버전이에요. 양쪽을 새로 고친 뒤 다시 스캔하세요."],
  why_offline: ["没连上网，连上再试。", "沒連上網，連上再試。", "You are offline. Try again when you are back online.", "オフラインです。つながってから、もう一度お試しください。", "인터넷에 연결되어 있지 않아요. 연결한 뒤 다시 시도하세요."],
};

function answers(body, word, send) {
  const choices = document.createElement("div");
  choices.className = "pair-answers";
  choices.setAttribute("role", "group");
  choices.setAttribute("aria-labelledby", "pair-check");
  choices.setAttribute("aria-describedby", "pair-warning");
  const no = document.createElement("button");
  const yes = document.createElement("button");
  no.type = yes.type = "button";
  no.textContent = word("ask_no");
  yes.textContent = word("ask_yes");
  no.autofocus = true;
  function answer(command) {
    // A superseded prompt must never answer a later one, even with the
    // same digits. Lock both buttons before calling back into the host.
    if (choices.parentNode !== body || no.disabled) return;
    no.disabled = yes.disabled = true;
    if (!send(command) && choices.parentNode === body) no.disabled = yes.disabled = false;
  }
  no.onclick = () => answer("PairNo");
  yes.onclick = () => answer("PairYes");
  choices.append(no, yes);
  body.append(choices);
  if (body.closest("dialog[open]")) no.focus({ preventScroll: true });
}

// The host owns the dialog, its title and the lifetime of each code.
export function showPair({ body, now, lang, hasChats, send, qr = drawCode, retry }) {
  body.replaceChildren();
  const index = ["zh", "zh-TW", "en", "ja", "ko"].indexOf(lang);
  const word = key => words[key]?.[index < 0 ? 2 : index];
  const { t, a = [] } = now;
  switch (t) {
    case "Phone": {
      const note = document.createElement("p");
      note.textContent = word("phone_how");
      body.append(note);
      return ""; // The host uses the phone entry label.
    }
    case "Code": {
      const code = document.createElement("div");
      code.className = "pair-code";
      const note = document.createElement("p");
      note.className = "pair-note";
      note.textContent = word(hasChats ? "code_note_with_chats" : "code_note_without_chats");
      body.append(code, note);
      qr(code, a[0], retry);
      return word("code_title");
    }
    case "Joining":
      return word("joining");
    case "Ask":
    case "Digits": {
      const [digits, phone] = a;
      if (typeof digits !== "string" || !/^[0-9]{2}$/.test(digits) || typeof phone !== "boolean") {
        return word("why_lost");
      }
      const check = document.createElement("p");
      check.id = "pair-check";
      const number = document.createElement("strong");
      number.textContent = digits;
      body.append(check);
      if (t === "Digits") {
        check.append(number);
        return word(phone ? "digits_note_phone" : "digits_note_computer");
      }
      const [before, after] = word("ask_check").split("{digits}");
      check.append(before, number, after);
      const warning = document.createElement("p");
      warning.id = "pair-warning";
      warning.textContent = word("ask_warn");
      body.append(warning);
      answers(body, word, send);
      return word(phone ? "ask_title_phone" : "ask_title_computer");
    }
    case "Moving":
      return word(a[0] ? "moving_out" : "moving_in");
    case "Failed":
      return word("why_" + String(a[0]).replace(/([a-z])([A-Z])/g, "$1_$2").toLowerCase()) ?? word("why_lost");
    default:
      return "";
  }
}

// An embedded browser has its own storage. Leave the address intact for
// the system browser and never start a chat in this document.
export function openElsewhere(lang, wechat) {
  const index = ["zh", "zh-TW", "en", "ja", "ko"].indexOf(lang);
  document.documentElement.lang = lang;
  document.getElementById("app").hidden = true;
  document.getElementById("boot-et").textContent = (wechat ? words.inWechat : words.inApp)[index < 0 ? 2 : index];
  document.getElementById("boot").className = "";
  document.getElementById("boot-r").hidden = true;
  document.getElementById("boot").hidden = false;
}

// Only the device showing the code needs the encoder. Keep the module,
// never a link or the instance memory, for the next code.
let encoder;
async function drawCode(slot, link, retry) {
  try {
    encoder ??= fetch(new URL("link_web_qr.wasm", import.meta.url)).then(async response => {
      if (!response.ok) throw Error();
      return WebAssembly.compile(await response.arrayBuffer());
    });
    const module = await encoder;
    if (!slot.isConnected) return;
    const input = new TextEncoder().encode(link);
    const canvas = document.createElement("canvas");
    canvas.setAttribute("aria-hidden", "true");
    let drawn = false;
    const { exports } = new WebAssembly.Instance(module, { web: {
      ml_qr_read(out, length) {
        new Uint8Array(exports.memory.buffer, Number(out), Number(length)).set(input);
      },
      ml_qr_draw(pointer, size) {
        const cells = new Uint8Array(exports.memory.buffer, Number(pointer), size * size);
        // Keep four white modules on each edge. Every edge lands on a pixel.
        const unit = Math.floor(225 / (size + 8));
        if (unit < 1) return;
        canvas.width = canvas.height = (size + 8) * unit;
        const ctx = canvas.getContext("2d", { alpha: false });
        ctx.fillStyle = "white";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = "black";
        for (let i = 0; i < cells.length; i++) {
          if (cells[i]) ctx.fillRect((4 + i % size) * unit, (4 + Math.floor(i / size)) * unit, unit, unit);
        }
        drawn = true;
      },
    } });
    exports.ml_qr_encode(input.length);
    if (!drawn) throw Error();
    slot.replaceChildren(canvas);
  } catch {
    encoder = null;
    if (!slot.isConnected) return;
    const button = document.createElement("button");
    button.textContent = retry;
    button.className = "primary";
    button.onclick = () => {
      if (!button.isConnected) return;
      slot.replaceChildren();
      drawCode(slot, link, retry);
    };
    slot.replaceChildren(button);
  }
}
