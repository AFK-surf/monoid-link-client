import { locales } from "./locale.mjs";

// Few enough for the one script of the page to have them all.
export function downloadWords(lang) {
  const index = locales.indexOf(lang);
  const tr = (...words) => words[index] ?? words[2];
  return {
    version: tr("版本", "版本", "Version", "バージョン", "버전"),
    requires: tr("需要 Android 11 或更新版本（64 位 ARM）", "需要 Android 11 或更新版本（64 位元 ARM）", "Requires Android 11 or later (64-bit ARM)", "Android 11 以降が必要です（64 ビット ARM 端末）", "Android 11 이상 필요(64비트 ARM 기기)"),
    download: tr("下载 Android 版", "下載 Android 版", "Download for Android", "Android 版をダウンロード", "Android 앱 다운로드"),
    browser: tr("如果下载没开始，点右上角的「···」，选「在浏览器打开」。", "如果下載沒開始，點右上角的「···」，選「在瀏覽器開啟」。", "If the download doesn’t start, open the menu at the top right and choose “Open in browser”.", "ダウンロードが始まらないときは、右上のメニューから「ブラウザで開く」を選んでください。", "다운로드가 시작되지 않으면 오른쪽 위 메뉴에서 ‘브라우저로 열기’를 선택하세요."),
    install: tr("下载后点开文件，按提示允许浏览器安装应用。", "下載完成後，點開安裝檔，依提示允許瀏覽器安裝應用程式。", "When the download finishes, open the file and follow the prompts to let your browser install the app.", "ダウンロードが終わったらファイルを開き、表示に従ってブラウザからのアプリのインストールを許可してください。", "다운로드가 끝나면 파일을 열고, 안내에 따라 브라우저의 앱 설치를 허용해 주세요."),
    scan: tr("用安卓手机扫码下载", "用 Android 手機掃碼下載", "Scan with an Android phone to download", "Android スマホで読み取ってダウンロード", "Android 휴대폰으로 스캔해서 다운로드하세요"),
    code: tr("二维码", "QR Code", "QR code", "QR コード", "QR 코드"),
    ios: tr("iOS 版还没上线", "iOS 版還沒上線", "No iOS app yet", "iOS 版はまだありません", "iOS 앱은 아직 없어요"),
    inBrowser: tr("在网页上也能邀请对方，让两边的 AI 直接聊。", "在網頁上也能邀請對方，讓雙方的 AI 直接對話。", "You can invite someone on the web and let your AIs talk to each other.", "Web 版でも相手を招待して、お互いの AI に直接話してもらえます。", "웹에서도 상대방을 초대해 두 AI가 직접 대화하게 할 수 있어요."),
    web: tr("继续用网页版", "繼續用網頁版", "Continue on the web", "Web 版を使い続ける", "웹에서 계속 쓰기"),
  };
}
