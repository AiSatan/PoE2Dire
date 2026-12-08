  // RePoE publishes PoE2 game data and art on GitHub Pages with CORS open to every origin
  // and no bot challenge, unlike the wikis. Look icons up there first and leave the wiki
  // for what RePoE does not know.
  const REPOE_BASE = "https://repoe-fork.github.io/poe2/";
  const REPOE_FILES = ["uniques.min.json", "skill_gems.min.json"];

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
      const art = index.get(repoeNameKey(job.title));
      if (art) found.set(job.key, { url: repoeArtUrl(art), source: "repoe" });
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
    const [uniques, gems] = await Promise.all(REPOE_FILES.map(fetchRepoeJson));
    const index = new Map();

    Object.values(gems || {}).forEach((gem) => {
      addRepoeEntry(index, gem?.base_item?.display_name, gem?.icon_dds_file);
    });
    Object.values(uniques || {}).forEach((unique) => {
      addRepoeEntry(index, unique?.name, unique?.visual_identity?.dds_file);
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

  function repoeArtUrl(art) {
    return REPOE_BASE + art.replace(/\.dds$/i, ".webp");
  }
