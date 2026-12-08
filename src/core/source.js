  const SOURCE_ROOT_SELECTORS = [
    "table.forumPostListTable tr.newsPost td[colspan] > .content",
    "table.forumPostListTable tr.staff > td.content-container > .content",
    "table.forumPostListTable tr:first-child td[colspan] > .content",
    "table.forumPostListTable tr:first-child td.content-container > .content",
    "table.forumPostListTable td[colspan] > .content",
    "table.forumPostListTable td.content-container > .content",
    ".forum-table-container .content",
    // pathofexile2.com/community/post/* (Vue app, post body rendered client-side)
    ".patch-notes > .patch-notes__content",
    ".post .user-content",
  ];

  const FORUM_ORIGINS = new Set([
    "https://www.pathofexile.com",
    "https://br.pathofexile.com",
    "https://ru.pathofexile.com",
    "https://th.pathofexile.com",
    "https://de.pathofexile.com",
    "https://fr.pathofexile.com",
    "https://es.pathofexile.com",
    "https://jp.pathofexile.com",
  ]);

  // "New/Reworked/Rebalanced Unique item: X." as pathofexile2.com writes it.
  const UNIQUE_ITEM_LEAD = /^["\u201c]?(?:New|Reworked|Rebalanced) Unique item:\s*(.+?)["\u201d]?$/i;

  const COMMUNITY_ORIGINS = new Set([
    "https://pathofexile2.com",
  ]);

  function isAllowedForumUrl(url) {
    try {
      const parsed = new URL(url);
      if (COMMUNITY_ORIGINS.has(parsed.origin)) return parsed.pathname.startsWith("/community/post/");
      return FORUM_ORIGINS.has(parsed.origin) && parsed.pathname.startsWith("/forum/");
    } catch (error) {
      return false;
    }
  }

  function findSourceRoot(doc) {
    for (const selector of SOURCE_ROOT_SELECTORS) {
      const node = Array.from(doc.querySelectorAll(selector)).find(isPatchPostBody);
      if (node) return node;
    }

    return null;
  }

  function isPatchPostBody(node) {
    const text = textOf(node);
    if (!text) return false;

    return Boolean(node.querySelector("h1,h2,h3,h4,h5,li"));
  }

  function collectTokens(root) {
    const tokens = [];
    const skipTags = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "IFRAME"]);
    walk(root);
    return compactTokens(tokens);

    function walk(node) {
      if (node.nodeType === Node.TEXT_NODE) {
        pushTextLines(node.textContent, "text", node.parentElement);
        return;
      }

      if (node.nodeType !== Node.ELEMENT_NODE || skipTags.has(node.tagName)) {
        return;
      }

      if (node.matches("ul,ol") && isTocList(node)) {
        pushTocToken(node);
        return;
      }

      if (node.matches("h1,h2,h3,h4,h5")) {
        pushToken("heading", textOf(node), node, Number(node.tagName.slice(1)));
        return;
      }

      if (node.matches("li")) {
        // pathofexile2.com nests each unique's changes under its name:
        // <li><p>Reworked Unique item: X.</p><ul><li>change</li>…</ul></li>
        // Emit the name as a heading and each change as its own line.
        const lead = uniqueItemLead(node);
        if (lead) {
          pushToken("strong", lead, node);
          const start = tokens.length;
          node.querySelectorAll(":scope > ul > li, :scope > ol > li").forEach(walk);
          // These lines belong to the unique even when they name another entity
          // ("The Pinnacle of Power skill now…" under Adonia's Ego).
          tokens.slice(start).forEach((token) => { token.nested = true; });
          return;
        }
        pushToken("li", textOf(node), node);
        return;
      }

      if (node.matches("strong,b") && !node.closest("li")) {
        pushToken("strong", textOf(node), node);
        return;
      }

      if (node.matches("img")) {
        const src = node.currentSrc || node.src;
        if (src) tokens.push({ type: "image", text: node.alt || "", image: src, links: [] });
        return;
      }

      Array.from(node.childNodes).forEach(walk);
    }

    function pushTocToken(node) {
      const entries = Array.from(node.querySelectorAll("a[href]"))
        .map((anchor) => ({ text: cleanText(anchor.textContent) }))
        .filter((entry) => entry.text);
      if (entries.length) tokens.push({ type: "toc", text: "", image: "", links: [], entries });
    }

    function pushToken(type, text, element, level) {
      const clean = cleanText(text);
      if (!clean || clean === "Return to top") return;
      tokens.push({
        type,
        text: clean,
        image: firstImage(element),
        links: linksOf(element),
        level: level || 0,
      });
    }

    function pushTextLines(text, type, parent) {
      if (parent && parent.closest("li,h1,h2,h3,h4,h5,script,style,noscript")) return;
      const href = safeLinkHref(parent?.closest?.("a[href]"));
      cleanText(text)
        .split("\n")
        .map(cleanText)
        .filter((line) => line && line !== "Return to top")
        .forEach((line) => tokens.push({
          type,
          text: line,
          image: "",
          links: href ? [{ text: line, href }] : [],
        }));
    }
  }

  function uniqueItemLead(li) {
    if (!li.querySelector(":scope > ul, :scope > ol")) return "";
    const lead = cleanText(Array.from(li.childNodes)
      .filter((child) => !(child.nodeType === Node.ELEMENT_NODE && child.matches("ul,ol")))
      .map((child) => child.textContent)
      .join(" "));
    return UNIQUE_ITEM_LEAD.test(lead) ? lead : "";
  }

  function isTocList(node) {
    const anchors = Array.from(node.querySelectorAll("a[href]"));
    if (!anchors.length) return false;
    if (!anchors.every((anchor) => (anchor.getAttribute("href") || "").includes("#"))) return false;

    const listText = cleanText(node.textContent).replace(/\s+/g, " ");
    const linkText = anchors.map((anchor) => cleanText(anchor.textContent)).filter(Boolean).join(" ").replace(/\s+/g, " ");
    return listText === linkText;
  }

  function linksOf(element) {
    if (!element?.querySelectorAll) return [];
    return Array.from(element.querySelectorAll("a[href]"))
      .map((anchor) => ({ text: cleanText(anchor.textContent), href: safeLinkHref(anchor) }))
      .filter((link) => link.text && link.href);
  }

  function safeLinkHref(anchor) {
    const href = anchor?.href || "";
    return /^https?:\/\//i.test(href) ? href : "";
  }

  function compactTokens(tokens) {
    const result = [];
    for (const token of tokens) {
      const last = result[result.length - 1];
      if (last && last.type === token.type && last.text === token.text && last.image === token.image) continue;
      if (last && last.type === "text" && token.type === "text") {
        last.text = joinTextTokens(last.text, token.text);
        last.links = (last.links || []).concat(token.links || []);
        continue;
      }
      result.push(token);
    }
    return result;
  }

  function joinTextTokens(left, right) {
    if (/^[.,;:!?]/.test(right)) return `${left}${right}`;
    return `${left} ${right}`;
  }

  function firstImage(element) {
    const image = element?.querySelector?.("img");
    return image?.currentSrc || image?.src || "";
  }
