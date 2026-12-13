  // RePoE publishes PoE2 game data and art on GitHub Pages with CORS open to every origin
  // and no bot challenge, unlike the wikis. Look icons up there first and leave the wiki
  // for what RePoE does not know.
  const REPOE_BASE = "https://repoe-fork.github.io/poe2/";
  const REPOE_FILES = ["uniques.min.json", "skill_gems.min.json", "base_items.min.json"];
  // Runes, idols and soul cores. Other base types are left out so generic titles
  // ("Spear", "Charms") do not pick up an arbitrary base item icon.
  const REPOE_BASE_ITEM_CLASSES = new Set(["SoulCore"]);
  const REPOE_GEM_KINDS = new Set(["skill", "support"]);
  const REPOE_ITEM_KINDS = new Set(["item"]);

  let repoeIndexRequest = null;

  async function queryRepoeIcons(jobs, store) {
    const found = new Map();
    const eligibleJobs = jobs.filter((job) => REPOE_GEM_KINDS.has(job.kind) || REPOE_ITEM_KINDS.has(job.kind));
    if (!eligibleJobs.length) return found;

    let index;
    try {
      index = await loadRepoeIndex(store);
    } catch (error) {
      console.warn("[PoE2Dire] RePoE icon index failed:", error);
      return found;
    }

    for (const job of eligibleJobs) {
      const bucket = REPOE_GEM_KINDS.has(job.kind) ? index.gems : index.items;
      const candidates = REPOE_GEM_KINDS.has(job.kind)
        ? [repoeNameKey(job.title)]
        : repoeLookupKeys(job.title);
      const key = candidates.find((candidate) => bucket.has(candidate));
      if (key) found.set(job.key, { url: repoeArtUrl(bucket.get(key)), source: "repoe" });
    }
    return found;
  }

  function loadRepoeIndex(store) {
    if (!repoeIndexRequest) {
      repoeIndexRequest = readOrBuildRepoeIndex(store).catch((error) => {
        repoeIndexRequest = null;
        throw error;
      });
    }
    return repoeIndexRequest;
  }

  async function readOrBuildRepoeIndex(store) {
    const cacheKey = repoeIndexCacheKey();
    const cached = await readCachedRepoeIndex(store, cacheKey);
    if (cached) return cached;

    const index = await buildRepoeIndex();
    await writeCachedRepoeIndex(store, cacheKey, index);
    return index;
  }

  async function readCachedRepoeIndex(store, cacheKey) {
    if (!store?.get) return null;
    try {
      const entry = await store.get(cacheKey);
      if (!entry?.gems || !entry?.items) return null;
      return {
        gems: new Map(Object.entries(entry.gems)),
        items: new Map(Object.entries(entry.items)),
      };
    } catch (error) {
      return null;
    }
  }

  async function writeCachedRepoeIndex(store, cacheKey, index) {
    if (!store?.set) return;
    try {
      await store.set(cacheKey, {
        gems: Object.fromEntries(index.gems),
        items: Object.fromEntries(index.items),
        cachedAt: Date.now(),
        expiresAt: Date.now() + CONFIG.cache.missTtlMs,
      });
    } catch (error) {}
  }

  function repoeIndexCacheKey() {
    return `${CONFIG.cache.namespace}:repoe-index:v1`;
  }

  async function buildRepoeIndex() {
    const [uniques, gems, baseItems] = await Promise.all(REPOE_FILES.map(fetchRepoeJson));
    const gemIndex = new Map();
    const itemIndex = new Map();

    Object.values(gems || {}).forEach((gem) => {
      addRepoeEntry(gemIndex, gem?.base_item?.display_name, gem?.icon_dds_file);
    });
    Object.values(uniques || {}).forEach((unique) => {
      addRepoeEntry(itemIndex, unique?.name, unique?.visual_identity?.dds_file);
    });
    Object.values(baseItems || {}).forEach((item) => {
      if (!REPOE_BASE_ITEM_CLASSES.has(item?.item_class) || item.release_state === "unreleased") return;
      addRepoeEntry(itemIndex, item.name, item.visual_identity?.dds_file);
    });

    return { gems: gemIndex, items: itemIndex };
  }

  function addRepoeEntry(index, name, art) {
    const key = repoeNameKey(name);
    if (key && art && !index.has(key)) index.set(key, art);
  }

  async function fetchRepoeJson(file) {
    const response = await fetchJsonResponse(`${REPOE_BASE}${file}`);
    if (!response.ok || !response.json) {
      throw new Error(`${file} -> HTTP ${response.status || 0}`);
    }
    return response.json;
  }

  function repoeNameKey(name) {
    return String(name || "")
      .toLowerCase()
      .replace(/[‘’]/g, "'")
      .replace(/\s+support$/, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  // The notes name socketables loosely: "Body Runes", "The Rune of Acrobatics",
  // "The Legacy of Bristleboar Rune", "The Thrud's Might rune".
  function repoeLookupKeys(title) {
    const base = repoeNameKey(title);
    const keys = [];
    [base, base.replace(/^the /, "")].forEach((name) => {
      keys.push(name);
      if (/ runes$/.test(name)) keys.push(name.replace(/ runes$/, " rune"));
      if (/ runes?$/.test(name)) keys.push(name.replace(/ runes?$/, ""));
    });
    return Array.from(new Set(keys));
  }

  function repoeArtUrl(art) {
    return REPOE_BASE + art.replace(/\.dds$/i, ".webp");
  }
