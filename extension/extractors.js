// Injected into the shop page (MAIN world), so page globals such as __INIT_DATA are readable.
window.__collector = (() => {
  const clean = (s) => String(s ?? "").replace(/[\u200e\u200f]/g, "").replace(/\s+/g, " ").trim();
  const text = (sel) => clean(document.querySelector(sel)?.textContent);
  const unique = (list) => [...new Set(list.filter(Boolean))];

  function amazonSearch() {
    const cards = [...document.querySelectorAll('[data-component-type="s-search-result"][data-asin]')];
    const organic = cards.filter((c) => c.dataset.asin && !c.querySelector(".puis-sponsored-label-text, .s-sponsored-label-text"));
    return unique(organic.map((c) => `https://www.amazon.com/dp/${c.dataset.asin}`));
  }

  function amazonProduct() {
    const specs = {};
    document.querySelectorAll("#productDetails_feature_div tr, #prodDetails tr, #productOverview_feature_div tr, #technicalSpecifications_feature_div tr").forEach((tr) => {
      const [k, v] = [tr.querySelector("th, td:first-child"), tr.querySelector("td:last-child")];
      if (k && v && k !== v) specs[clean(k.textContent)] = clean(v.textContent);
    });
    document.querySelectorAll("#detailBullets_feature_div li").forEach((li) => {
      const [k, ...v] = clean(li.textContent).split(":");
      if (v.length) specs[clean(k)] = clean(v.join(":"));
    });
    const find = (re) => Object.entries(specs).find(([k]) => re.test(k))?.[1] ?? "";
    let dimensions = find(/(product|item|package) dimensions/i) || find(/dimensions/i);
    let weight = find(/item weight/i) || find(/package weight|^weight$/i);
    // Amazon often writes "7 x 5 x 2 inches; 8 Ounces".
    const [size, tail] = dimensions.split(";").map(clean);
    if (tail) { dimensions = size; weight ||= tail; }
    return {
      title: text("#productTitle"),
      price: text("#corePrice_feature_div .a-offscreen, #corePriceDisplay_desktop_feature_div .a-offscreen, #apex_desktop .a-price .a-offscreen")
        || text("#corePriceDisplay_desktop_feature_div .priceToPay, #apex_desktop .priceToPay"),
      rating: clean(document.querySelector("#acrPopover")?.title).split(" ")[0],
      reviews: text("#acrCustomerReviewText").replace(/[^\d.,KkMm]/g, ""),
      weight,
      dimensions,
      image: document.querySelector("#landingImage")?.src ?? "",
    };
  }

  function walmartSearch() {
    const links = [...document.querySelectorAll('a[href*="/ip/"]')];
    const ids = unique(links.filter((a) => !/sp\/track|adsRedirect/.test(a.href)).map((a) => new URL(a.href).pathname.match(/\/(\d+)$/)?.[1]));
    return ids.map((id) => `https://www.walmart.com/ip/${id}`);
  }

  function walmartProduct() {
    let data = {};
    try { data = JSON.parse(document.querySelector("#__NEXT_DATA__").textContent).props.pageProps.initialData.data ?? {}; } catch {}
    const p = data.product ?? {};
    const specs = data.idml?.specifications ?? [];
    const find = (re) => clean(specs.find((s) => re.test(s.name))?.value);
    return {
      title: clean(p.name) || text("h1"),
      price: p.priceInfo?.currentPrice?.priceString || text('[itemprop="price"]'),
      rating: String(p.averageRating ?? ""),
      reviews: String(p.numberOfReviews ?? ""),
      weight: find(/weight/i),
      // Some Walmart sellers fill in 1 x 1 x 1 as a placeholder.
      dimensions: find(/dimensions/i).replace(/^1(\.0)?( in)? x 1(\.0)?( in)? x 1(\.0)?( in)?$/i, ""),
      image: p.imageInfo?.thumbnailUrl ?? "",
    };
  }

  // A protocol-relative or relative address would break once shown on the extension's own page.
  const absolute = (src) => (src ? new URL(src, location.href).href : "");

  function alibabaSearch() {
    const ids = [];
    document.querySelectorAll("a[href], [data-offer-id], [data-offerid]").forEach((el) => {
      const hit = (el.getAttribute("href") ?? "").match(/offer\/(\d{9,})\.html|[?&]offerId=(\d{9,})/i);
      ids.push(hit?.[1] ?? hit?.[2] ?? el.dataset.offerId ?? el.dataset.offerid);
    });
    return unique(ids).map((id) => `https://detail.1688.com/offer/${id}.html`);
  }

  // 1688 moves its data around between page versions, so walk whatever JSON the page holds by key name.
  function alibabaProduct() {
    const found = { props: [], tiers: [], skuWeights: [], packs: [], title: "", price: "", unitWeight: 0, image: "" };
    const seen = new Set();
    const walk = (node, depth) => {
      if (!node || typeof node !== "object" || depth > 14 || seen.has(node) || node instanceof Node || node === window) return;
      seen.add(node);
      for (const [key, value] of Object.entries(node)) {
        if ((key === "offerTitle" || key === "subject") && typeof value === "string") found.title ||= value;
        if (key === "price" && node.offerTitle && value) found.price ||= String(value);
        if (key === "defaultOfferImg" && typeof value === "string") found.image ||= value;
        if (key === "unitWeight" && Number(value) > 0) found.unitWeight ||= Number(value);
        if (key === "skuWeight" && value && typeof value === "object") found.skuWeights.push(...Object.values(value).map(Number).filter((n) => n > 0));
        if ((key === "skuRangePrices" || key === "currentPrices" || key === "offerPriceRanges") && Array.isArray(value)) found.tiers.push(...value);
        if ((key === "propsList" || key === "featureAttributes") && Array.isArray(value) && !found.props.length) found.props = value;
        if (key === "pieceWeightScaleInfo" && Array.isArray(value) && !found.packs.length) found.packs = value;
        walk(value, depth + 1);
      }
    };
    walk(window.__INIT_DATA, 0);
    walk(window.context, 0);
    walk(window.__GLOBAL_DATA, 0);

    // Fallback: the rendered packing table (长(cm) 宽(cm) 高(cm) ... 重量(g)).
    if (!found.packs.length) {
      for (const table of document.querySelectorAll("table")) {
        const rows = [...table.querySelectorAll("tr")].map((tr) => [...tr.children].map((c) => clean(c.textContent)));
        const head = rows.find((r) => r.some((c) => c.startsWith("长")) && r.some((c) => c.startsWith("宽")));
        if (!head) continue;
        const col = (prefix) => head.findIndex((c) => c.startsWith(prefix));
        found.packs = rows.slice(rows.indexOf(head) + 1).map((r) => ({
          length: r[col("长")], width: r[col("宽")], height: r[col("高")], weight: r[col("重")],
        }));
        break;
      }
    }

    const range = (nums, unit) => {
      if (!nums.length) return "";
      const [min, max] = [Math.min(...nums), Math.max(...nums)];
      return `${min === max ? min : `${min}-${max}`} ${unit}`;
    };
    const prop = (re) => clean(found.props.filter((p) => re.test(p.name)).map((p) => p.value ?? (p.values ?? []).join("/"))[0]);
    const sizes = unique(found.packs.filter((p) => Number(p.length) > 0).map((p) => `${p.length}×${p.width}×${p.height} cm`));
    const packWeights = found.packs.map((p) => Number(p.weight)).filter((n) => n > 0);
    // Group by minimum quantity: variants with different prices share the same beginAmount.
    const byAmount = new Map();
    for (const t of found.tiers) {
      const [amount, price] = [Number(t.beginAmount ?? 1), Number(t.price)];
      if (price > 0) byAmount.set(amount, [...(byAmount.get(amount) ?? []), price]);
    }
    const tiers = [...byAmount].sort(([a], [b]) => a - b).map(([amount, prices]) => {
      const [min, max] = [Math.min(...prices), Math.max(...prices)];
      return `¥${min === max ? min : `${min}-${max}`}（${amount}件起）`;
    });
    const weight = range(packWeights, "g") || range(found.skuWeights, "kg") || (found.unitWeight ? `${found.unitWeight} kg` : "") || prop(/重量|毛重|净重/);
    return {
      title: clean(found.title) || text("h1") || clean(document.title),
      price: tiers.join(" / ") || (found.price ? `¥${found.price}` : ""),
      weight,
      dimensions: sizes.slice(0, 4).join("；") || prop(/尺寸|规格|长宽高/),
      image: absolute(found.image
        || document.querySelector('meta[property="og:image"]')?.content
        || document.querySelector('img[src*="alicdn.com/img/ibank"]')?.getAttribute("src")),
    };
  }

  return { amazonSearch, amazonProduct, walmartSearch, walmartProduct, alibabaSearch, alibabaProduct };
})();
