const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
let tabId = null;
let stopped = false;

// 1688 search expects GBK-encoded keywords; build the reverse table from the browser's own decoder.
function gbkEncode(value) {
  const decoder = new TextDecoder("gbk");
  const table = new Map();
  for (let hi = 0x81; hi <= 0xfe; hi++)
    for (let lo = 0x40; lo <= 0xfe; lo++) table.set(decoder.decode(new Uint8Array([hi, lo])), [hi, lo]);
  const hex = (b) => "%" + b.toString(16).toUpperCase().padStart(2, "0");
  return [...value].map((ch) => (ch.charCodeAt(0) < 128 ? encodeURIComponent(ch) : (table.get(ch) ?? []).map(hex).join(""))).join("");
}

const needsUser = () =>
  /\/blocked|login\.|_____tmd_____|validateCaptcha|\/checkpoint\//.test(location.href) ||
  // Amazon's "click to continue shopping" check keeps the product URL.
  (!document.querySelector("#productTitle") && /Click the button below to continue shopping/i.test(document.body?.innerText ?? "")) ||
  !!document.querySelector('form[action*="validateCaptcha"], #nocaptcha, #px-captcha') ||
  document.documentElement.innerHTML.slice(0, 3000).includes("x5secdata");

async function inject(options) {
  const [result] = await chrome.scripting.executeScript({ target: { tabId }, ...options });
  return result?.result;
}

async function waitLoaded() {
  for (let i = 0; i < 60; i++) {
    await sleep(500);
    if ((await chrome.tabs.get(tabId)).status === "complete") return;
  }
}

// Opens a page and runs one extractor. A login or captcha page is handed to the user, never bypassed.
async function visit(url, extractor, ready) {
  if (tabId === null) tabId = (await chrome.tabs.create({ active: false })).id;
  await chrome.tabs.update(tabId, { url });
  await sleep(500);
  await waitLoaded();
  let asked = false;
  const deadline = Date.now() + 5 * 60 * 1000;
  let value;
  let tries = 0;
  while (!stopped && Date.now() < deadline) {
    await sleep(1500);
    const blocked = await inject({ func: needsUser }).catch(() => true);
    if (!blocked && /Sorry! Something went wrong|503 - Service/.test((await chrome.tabs.get(tabId)).title)) {
      throw new Error("网站返回了错误页，请稍后重试");
    }
    if (blocked) {
      if (!asked) {
        asked = true;
        await chrome.tabs.update(tabId, { active: true });
        $("status").textContent = "请在刚弹出的标签页完成登录或人机验证，完成后会自动继续。";
      }
      continue;
    }
    if (asked) {
      // After logging in the site may land elsewhere; go back to the page we wanted.
      asked = false;
      await chrome.tabs.update(tabId, { url });
      await sleep(500);
      await waitLoaded();
      continue;
    }
    // Lazy-loaded cards and spec tables only render once scrolled into view.
    await inject({ func: () => window.scrollBy(0, window.innerHeight * 2) });
    await inject({ files: ["extractors.js"], world: "MAIN" });
    value = await inject({ func: (name) => window.__collector[name](), args: [extractor], world: "MAIN" });
    if (ready(value) || ++tries >= 6) return value;
  }
  if (stopped) throw new Error("已停止");
  throw new Error("等待登录或验证超时");
}

const platformOf = (url) => {
  const host = new URL(url).hostname;
  if (host === "www.amazon.com") return "amazon";
  if (host === "www.walmart.com") return "walmart";
  return null;
};
const LABEL = { amazon: "亚马逊", walmart: "沃尔玛", alibaba: "1688" };
const COLUMNS = ["platform", "image", "title", "price", "rating", "reviews", "weight", "dimensions", "note"];

function addRow(row) {
  results.push(row);
  const tr = document.createElement("tr");
  for (const key of COLUMNS) {
    const td = document.createElement("td");
    if (key === "image" && row.image) {
      td.append(Object.assign(document.createElement("img"), { src: row.image, alt: "" }));
    } else if (key === "title") {
      td.append(Object.assign(document.createElement("a"), { href: row.url, target: "_blank", textContent: row.title || row.url }));
    } else if (key !== "image") {
      td.textContent = row[key] || "—";
    }
    tr.append(td);
  }
  $("rows").append(tr);
  $("export").disabled = false;
  $("copy").disabled = false;
}

async function collect(platform, url, source) {
  $("status").textContent = `正在读取 ${LABEL[platform]}：${url}`;
  try {
    const data = await visit(url, `${platform}Product`, (d) => d?.title && d.price);
    if (!data?.title) throw new Error("页面没有显示商品信息，请点链接查看");
    const missing = [["价格", data.price], ["重量", data.weight], ["尺寸", data.dimensions]].filter(([, v]) => !v).map(([k]) => k);
    addRow({ platform: LABEL[platform], url, ...data, note: `${source}${missing.length ? `；页面未提供${missing.join("、")}` : ""}` });
  } catch (error) {
    addRow({ platform: LABEL[platform], url, note: `读取失败：${error.message}` });
  }
  await sleep(2000 + Math.random() * 2000);
}

async function run() {
  const count = Math.min(20, Math.max(1, Number($("count").value) || 5));
  const links = $("links").value.split(/\s+/).filter(Boolean);
  const done = new Set();
  const key = (url) => url.match(/\/(?:dp|gp\/product)\/([A-Z0-9]{10})|\/ip\/(?:[^/?]+\/)?(\d+)/)?.slice(1).join("") || url;

  for (const link of links) {
    if (stopped) return;
    let platform = null;
    try { platform = platformOf(link); } catch {}
    if (!platform) { addRow({ platform: "—", url: "#", title: link, note: "只支持 www.amazon.com 和 www.walmart.com 链接" }); continue; }
    done.add(key(link));
    await collect(platform, link, "你提供的链接");
  }

  const searches = [
    ["amazon", `https://www.amazon.com/s?k=${encodeURIComponent($("nameEn").value.trim())}`],
    ["walmart", `https://www.walmart.com/search?q=${encodeURIComponent($("nameEn").value.trim())}`],
    ["alibaba", `https://s.1688.com/selloffer/offer_search.htm?keywords=${gbkEncode($("nameZh").value.trim())}`],
  ];
  for (const [platform, url] of searches) {
    if (stopped) return;
    $("status").textContent = `正在搜索 ${LABEL[platform]}`;
    try {
      const found = (await visit(url, `${platform}Search`, (list) => list?.length >= count)) ?? [];
      const fresh = found.filter((u) => !done.has(key(u))).slice(0, count);
      if (!fresh.length) addRow({ platform: LABEL[platform], url, title: "打开搜索页查看", note: "没有搜到结果" });
      for (const item of fresh) {
        if (stopped) return;
        done.add(key(item));
        await collect(platform, item, platform === "alibaba" ? "搜索结果，请核对是否同款" : "搜索结果");
      }
    } catch (error) {
      addRow({ platform: LABEL[platform], url, title: "打开搜索页查看", note: `搜索失败：${error.message}` });
    }
  }
}

$("form").addEventListener("submit", async (event) => {
  event.preventDefault();
  stopped = false;
  results.length = 0;
  $("rows").replaceChildren();
  $("start").disabled = true;
  $("export").disabled = true;
  $("copy").disabled = true;
  $("stop").disabled = false;
  try {
    await run();
    $("status").textContent = stopped ? "已停止。" : `完成，共 ${results.length} 条。`;
  } catch (error) {
    $("status").textContent = `出错：${error.message}`;
  } finally {
    if (tabId !== null) await chrome.tabs.remove(tabId).catch(() => {});
    tabId = null;
    $("start").disabled = false;
    $("stop").disabled = true;
  }
});

$("stop").addEventListener("click", () => { stopped = true; $("status").textContent = "正在停止…"; });

$("export").addEventListener("click", () => {
  const head = ["平台", "图片链接", "标题", "价格", "评分", "评论数", "重量", "尺寸", "状态", "商品链接"];
  // Page text is data: a leading =, +, - or @ must not become a spreadsheet formula.
  const cell = (v) => `"${String(v ?? "").replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"`;
  const lines = [head, ...results.map((r) => [...COLUMNS, "url"].map((k) => r[k]))].map((row) => row.map(cell).join(","));
  const blob = new Blob(["\ufeff" + lines.join("\r\n")], { type: "text/csv" });
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: `${$("nameZh").value.trim() || "采集结果"}.csv` });
  a.click();
  URL.revokeObjectURL(a.href);
});

// Plain text for the Dify workflow's "插件采集数据" input; rows that failed to load carry no data.
const FIELDS = [["title", "标题"], ["url", "链接"], ["price", "价格"], ["rating", "评分"], ["reviews", "评论数"], ["weight", "重量"], ["dimensions", "尺寸"], ["note", "备注"]];
const LIMIT = 30000; // the workflow input's maximum length

$("copy").addEventListener("click", async () => {
  const lines = results
    .filter((r) => r.price)
    .map((r) => `- [${r.platform}] ` + FIELDS.filter(([k]) => r[k]).map(([k, label]) => `${label}：${r[k]}`).join(" | "));
  let text = "";
  let kept = 0;
  for (const line of lines) {
    if (text.length + line.length + 1 > LIMIT) break;
    text += line + "\n";
    kept++;
  }
  if (!kept) return void ($("status").textContent = "没有可复制的数据。");
  try {
    await navigator.clipboard.writeText(text);
    $("status").textContent = `已复制 ${kept} 条，粘贴到工作流的“插件采集数据”。${kept < lines.length ? `超出长度上限，少了 ${lines.length - kept} 条。` : ""}`;
  } catch (error) {
    $("status").textContent = `复制失败：${error.message}`;
  }
});
