  // RePoE publishes PoE2 game data and art on GitHub Pages with CORS open to every origin
  // and no bot challenge, unlike the wikis. Look icons up there first and leave the wiki
  // for what RePoE does not know.
  const REPOE_BASE = "https://repoe-fork.github.io/poe2/";
  const REPOE_FILES = ["uniques.min.json", "skill_gems.min.json", "base_items.min.json"];
  // Runes, idols and soul cores. Other base types are left out so generic titles
  // ("Spear", "Charms") do not pick up an arbitrary base item icon.
  const REPOE_BASE_ITEM_CLASSES = new Set(["SoulCore"]);

  let repoeIndexRequest = null;

  async function queryRepoeIcons(jobs) {
    const found = new Map();
    if (!jobs.length) return found;

    let index;
    try {
      index = await loadRepoeIndex();
    } catch (error) {
      console.warn("[PoE2Dire] RePoE icon index failed:", error);
      return found;
    }

    for (const job of jobs) {
      const key = repoeLookupKeys(job.title).find((candidate) => index.has(candidate));
      if (key) found.set(job.key, { url: repoeArtUrl(index.get(key)), source: "repoe" });
    }
    return found;
  }

  function loadRepoeIndex() {
    if (!repoeIndexRequest) {
      repoeIndexRequest = buildRepoeIndex().catch((error) => {
        repoeIndexRequest = null;
        throw error;
      });
    }
    return repoeIndexRequest;
  }

  async function buildRepoeIndex() {
    const [uniques, gems, baseItems] = await Promise.all(REPOE_FILES.map(fetchRepoeJson));
    const index = new Map();

    Object.values(gems || {}).forEach((gem) => {
      addRepoeEntry(index, gem?.base_item?.display_name, gem?.icon_dds_file);
    });
    Object.values(uniques || {}).forEach((unique) => {
      addRepoeEntry(index, unique?.name, unique?.visual_identity?.dds_file);
    });
    Object.values(baseItems || {}).forEach((item) => {
      if (!REPOE_BASE_ITEM_CLASSES.has(item?.item_class) || item.release_state === "unreleased") return;
      addRepoeEntry(index, item.name, item.visual_identity?.dds_file);
    });

    return index;
  }

  function addRepoeEntry(index, name, art) {
    const key = repoeNameKey(name);
    if (key && art && !index.has(key)) index.set(key, art);
  }

  async function fetchRepoeJson(file) {
    const response = await fetch(`${REPOE_BASE}${file}`);
    if (!response.ok) throw new Error(`${file} -> HTTP ${response.status}`);
    return response.json();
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
