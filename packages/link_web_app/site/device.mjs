// What this device is called in its person's own list of devices. These are names of products, the same in every language.
const devices = [
  [/iPhone|iPod/, "iPhone"], [/iPad/, "iPad"], [/HarmonyOS|OpenHarmony/, "HarmonyOS"], [/Android/, "Android"],
  [/Windows/, "Windows"], [/Macintosh/, "Mac"], [/CrOS/, "ChromeOS"], [/Linux/, "Linux"],
];

// Every browser says it is Chrome or Safari too, and most add their own name: where that is none of these, none is given.
const browsers = [
  [/\bEdg(A|iOS)?\//, "Edge"], [/\bOPR\//, "Opera"], [/\bSamsungBrowser\//, "Samsung Internet"], [/\b(Firefox|FxiOS)\//, "Firefox"],
  [/\bCriOS\/|\bChrome\/[\d.]+ (Mobile )?Safari\/[\d.]+$/, "Chrome"], [/\bVersion\/[\d.]+ (Mobile\/\w+ )?Safari\/[\d.]+$/, "Safari"],
];

export function deviceName({ userAgent, maxTouchPoints }) {
  const named = all => all.find(([is]) => is.test(userAgent))?.[1];
  const device = named(devices);
  // An iPad says it is a Mac, and no Mac has a touch screen.
  return [device === "Mac" && maxTouchPoints > 1 ? "iPad" : device, named(browsers)].filter(Boolean).join(" · ");
}
