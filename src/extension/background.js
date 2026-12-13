(() => {
  "use strict";

  const api = typeof browser !== "undefined" ? browser : chrome;

  api.action.onClicked.addListener(async (tab) => {
    if (!tab?.id) return;

    // Firefox treats MV3 host_permissions as optional and grants none at install, so the
    // content script never loads. Ask on click: permissions.request must be invoked before
    // any await to keep the user gesture, and resolves at once when already granted.
    const perms = await requestHostPermissions();
    if (!perms.granted) return;

    try {
      await api.tabs.sendMessage(tab.id, { type: "poe2dire:toggle" });
    } catch (error) {
      // No content script in this tab: either not a patch notes site, SPA navigation from
      // pathofexile2.com/, or permission was just granted. Re-read the tab so url is fresh,
      // and reload supported pages so the static content script loads.
      const currentTab = await api.tabs.get(tab.id).catch(() => tab);
      if (isSupportedPageUrl(currentTab?.url)) api.tabs.reload(tab.id);
    }
  });

  async function requestHostPermissions() {
    const origins = api.runtime.getManifest().host_permissions || [];
    if (!api.permissions?.request || !origins.length) return { granted: true, justGranted: false };

    let request;
    try {
      request = api.permissions.request({ origins });
    } catch (error) {
      return { granted: false, justGranted: false };
    }

    const [had, ok] = await Promise.all([
      api.permissions.contains({ origins }).catch(() => false),
      Promise.resolve(request).catch(() => false),
    ]);
    return { granted: Boolean(ok), justGranted: Boolean(ok && !had) };
  }

  function isSupportedPageUrl(url) {
    try {
      const parsed = new URL(url || "");
      if (parsed.origin === "https://pathofexile2.com") return parsed.pathname.startsWith("/community/post/");
      return /^https:\/\/(www|br|ru|th|de|fr|es|jp)\.pathofexile\.com$/.test(parsed.origin) &&
        parsed.pathname.startsWith("/forum/");
    } catch (error) {
      return false;
    }
  }

  api.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type === "poe2dire:fetch-json") {
      fetchJson(message.url)
        .then((result) => sendResponse(result))
        .catch((error) => {
          sendResponse({
            proxied: true,
            ok: false,
            status: 0,
            statusText: "Network Error",
            error: error.message,
          });
        });
      return true;
    }

    if (message?.type === "poe2dire:fetch-image") {
      fetchImage(message.url)
        .then((result) => sendResponse(result))
        .catch((error) => {
          sendResponse({
            proxied: true,
            ok: false,
            status: 0,
            statusText: "Network Error",
            error: error.message,
          });
        });
      return true;
    }

    return false;
  });

  async function fetchJson(url) {
    const isWiki = isAllowedWikiApiUrl(url);
    const isRepoe = !isWiki && isAllowedRepoeJsonUrl(url);
    if (!isWiki && !isRepoe) {
      return {
        proxied: true,
        ok: false,
        status: 400,
        statusText: "Blocked URL",
        error: "Only PoE wiki API and RePoE JSON requests are allowed.",
      };
    }

    const response = isWiki
      ? await fetch(url, {
        credentials: "include",
        headers: { "Api-User-Agent": "PoE2Dire (https://github.com/aisatan/PoE2Dire)" },
      })
      : await fetch(url);
    const contentType = response.headers.get("Content-Type") || "";
    const cfMitigated = response.headers.get("cf-mitigated") || "";
    const retryAfter = response.headers.get("Retry-After") || "";
    const isJson = contentType.toLowerCase().includes("json");

    if (!response.ok || !isJson) {
      return {
        proxied: true,
        ok: false,
        status: response.ok ? 415 : response.status,
        statusText: response.ok ? "Unsupported Media Type" : response.statusText,
        retryAfter,
        cfMitigated,
        contentType,
        json: null,
      };
    }

    return {
      proxied: true,
      ok: true,
      status: response.status,
      statusText: response.statusText,
      retryAfter,
      cfMitigated,
      contentType,
      json: await response.json(),
    };
  }

  async function fetchImage(url) {
    if (!isAllowedWikiImageUrl(url)) {
      return {
        proxied: true,
        ok: false,
        status: 400,
        statusText: "Blocked URL",
        error: "Only PoE wiki image requests are allowed.",
      };
    }

    const response = await fetch(url, { credentials: "include" });
    const contentType = response.headers.get("Content-Type") || "";
    const cfMitigated = response.headers.get("cf-mitigated") || "";
    const retryAfter = response.headers.get("Retry-After") || "";

    if (!response.ok) {
      return {
        proxied: true,
        ok: false,
        status: response.status,
        statusText: response.statusText,
        retryAfter,
        cfMitigated,
        contentType,
      };
    }

    if (!contentType.toLowerCase().startsWith("image/")) {
      return {
        proxied: true,
        ok: false,
        status: 415,
        statusText: "Unsupported Media Type",
        retryAfter,
        cfMitigated,
        contentType,
      };
    }

    const bytes = new Uint8Array(await response.arrayBuffer());
    return {
      proxied: true,
      ok: true,
      status: response.status,
      statusText: response.statusText,
      retryAfter,
      cfMitigated,
      contentType,
      dataUrl: `data:${contentType};base64,${base64Encode(bytes)}`,
    };
  }

  function isAllowedWikiApiUrl(url) {
    try {
      const parsed = new URL(url);
      return (
        parsed.pathname === "/api.php" &&
        (parsed.origin === "https://www.poewiki.net" || parsed.origin === "https://www.poe2wiki.net")
      );
    } catch (error) {
      return false;
    }
  }

  function isAllowedRepoeJsonUrl(url) {
    try {
      const parsed = new URL(url);
      return (
        parsed.origin === "https://repoe-fork.github.io" &&
        /^\/poe2\/(?:uniques|skill_gems|base_items)\.min\.json$/.test(parsed.pathname)
      );
    } catch (error) {
      return false;
    }
  }

  function isAllowedWikiImageUrl(url) {
    try {
      const parsed = new URL(url);
      return (
        parsed.pathname.startsWith("/images/") &&
        (parsed.origin === "https://www.poewiki.net" || parsed.origin === "https://www.poe2wiki.net")
      );
    } catch (error) {
      return false;
    }
  }

  function base64Encode(bytes) {
    let binary = "";
    for (let index = 0; index < bytes.length; index += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
    }
    return btoa(binary);
  }
})();
