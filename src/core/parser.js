  const SECTION_ALIASES = {
    "Ascendancy Changes": "Hero Updates",
    "Skill Changes": "Ability Updates",
    "Support Changes": "Support Updates",
    "Unique Item Changes": "Unique Item Updates",
    "Item Changes": "Item Updates",
    "Monster Changes": "Monster Updates",
  };

  const ENTITY_SECTION_PATTERN = /Ascendancy|Skill|Support|Unique|Item|Monster|Passive|Vaal Gem/i;

  function parsePatch(tokens) {
    const titleToken = findTitleToken(tokens);
    const title = titleToken ? titleToken.text : documentPatchTitle();
    const version = title.match(/\b\d+\.\d+\.\d+[a-z]?\b/i)?.[0] || "Patch";
    const entityNames = entityNamesFor(title, version);
    const entityIcons = entityIconsFor(title, version);

    const patch = {
      title,
      version,
      eyebrow: "Gameplay Update",
      sections: [],
      toc: [],
    };

    let currentSection = null;
    let currentGroup = null;
    const introTokens = [];
    const introImages = [];

    for (let index = 0; index < tokens.length; index += 1) {
      const token = tokens[index];
      if (token.type === "toc") {
        if (!currentSection) patch.toc.push(...(token.entries || []));
        continue;
      }
      if (token === titleToken) continue;
      if (token.type === "image") {
        if (currentSection) currentSection.images.push(imageItem(token));
        else introImages.push(imageItem(token));
        continue;
      }
      if (token.text === title) continue;
      if (token.type === "heading" && tokens[index + 1]?.type === "toc") continue;

      // Some update sections repeat their own title as a visual separator.
      if (isPatchUpdateTitle(token.text) && currentSection && isPatchUpdateSection(currentSection.title)) {
        currentGroup = null;
        continue;
      }

      // Real headings and standalone bold labels are the two section styles
      if (isMainSection(token)) {
        currentSection = addSection(patch, token.text, token.image);
        currentGroup = null;
        continue;
      }

      if (token.type === "strong" && shouldStartSectionFromStrong(token, currentSection)) {
        currentSection = addSection(patch, token.text, token.image);
        currentGroup = null;
        continue;
      }

      // No-section hotfix posts are stored here, then split into changes + notes at the end.
      if (!currentSection) {
        if (token.type === "li" || token.type === "text") {
          introTokens.push(token);
        }
        continue;
      }

      if (token.type === "text" && isTrailingNote(tokens, index, currentSection)) {
        currentSection = addSection(patch, "Notes", "");
        currentGroup = findOrAddGroup(currentSection, "Patch Notes", token.image, token.text);
        currentGroup.items.push(changeItem(formatChange(token.text, ""), token));
        continue;
      }

      // "Updates to Patch Notes" has date groups and nested Old/New/Updated labels.
      if (isPatchUpdateSection(currentSection.title)) {
        if (isUpdateDateTitle(token.text)) {
          currentGroup = findOrAddGroup(currentSection, token.text, token.image);
          continue;
        }

        if (/^Spoiler$/i.test(token.text)) {
          continue;
        }

        if (isPatchUpdateLabel(token.text)) {
          currentGroup = currentGroup || findOrAddGroup(currentSection, "Patch Notes Update", token.image);
          currentGroup.blocks.push({ label: token.text, items: [] });
          continue;
        }

        if (token.type === "li" || token.type === "text") {
          currentGroup = currentGroup || findOrAddGroup(currentSection, "Patch Notes Update", token.image);
          addUpdateItem(currentGroup, changeItem(formatChange(token.text, ""), token));
          continue;
        }
      }

      if (token.type === "heading" || token.type === "strong") {
        const unique = token.type === "strong" ? token.text.match(UNIQUE_ITEM_LEAD)?.[1] : "";
        const uniqueTitle = unique ? validEntityTitle(unique) : "";
        currentGroup = addGroup(currentSection, uniqueTitle || token.text, token.image);
        if (uniqueTitle) {
          currentGroup.wikiTitle = uniqueTitle;
          currentGroup.iconKind = "item";
          currentGroup.entity = true;
        }
        continue;
      }

      // Normal patch lines become either one general group or entity-specific cards.
      if (token.type === "li" || token.type === "text") {
        if (token.nested && currentGroup?.entity) {
          currentGroup.items.push(changeItem(formatChange(token.text, currentGroup.title), token));
          continue;
        }

        const ascendancyClass = isAscendancySection(currentSection.title)
          ? validAscendancyClassTitle(token.text)
          : "";
        if (ascendancyClass) {
          currentGroup = findOrAddGroup(currentSection, ascendancyClass, token.image, token.text);
          currentGroup.iconKind = "ascendancy";
          currentGroup.wikiTitle = ascendancyClass;
          continue;
        }

        const annotated = findAnnotatedEntity(token.text);
        if (annotated) {
          currentGroup = findOrAddGroup(currentSection, annotated.localized, token.image, token.text);
          currentGroup.iconKind = knownEntityKind(annotated.title, entityNames);
          currentGroup.wikiTitle = annotated.title;
          currentGroup.entity = true;
          currentGroup.items.push(changeItem(formatChange(token.text, currentGroup.title), token));
          continue;
        }

        const named = findNamedEntity(token.text, entityNames);
        if (named) {
          currentGroup = findOrAddGroup(currentSection, named.localized, token.image, token.text);
          currentGroup.iconKind = named.kind;
          currentGroup.wikiTitle = named.title;
          currentGroup.entity = true;
          currentGroup.items.push(changeItem(formatChange(token.text, currentGroup.title), token));
          continue;
        }

        const entitySection = isEntitySection(currentSection.title);
        const entity = entitySection ? extractEntityTitle(token.text, currentSection.title) : "";
        const split = currentGroup?.iconKind === "ascendancy" && isAscendancySection(currentSection.title)
          ? false
          : shouldSplitEntry(currentSection.title, entity);
        const targetGroup = split
          ? findOrAddGroup(currentSection, entity || currentSection.title, token.image, token.text)
          : currentGroup || findOrAddGroup(currentSection, currentSection.title, token.image, token.text);

        targetGroup.items.push(changeItem(formatChange(token.text, targetGroup.title), token));
        if (entity && !targetGroup.wikiTitle) targetGroup.wikiTitle = entity;
      }
    }

    if (patch.sections.length && (introTokens.length || introImages.length)) {
      const section = addSection(patch, "Overview", "", "start");
      section.images = introImages;
      if (introTokens.length) {
        const group = addGroup(section, "Patch Notes", "");
        group.items.push(...introTokens.map((token) => changeItem(token.text, token)));
      }
    }

    if (!patch.sections.length && introTokens.length) {
      let noteStart = introTokens.length;
      while (noteStart > 0 && introTokens[noteStart - 1].type === "text") {
        noteStart -= 1;
      }

      const section = addSection(patch, "General Updates", "");
      const group = addGroup(section, "Patch Notes", "");
      group.items.push(...introTokens.slice(0, noteStart).map((token) => changeItem(token.text, token)));

      if (noteStart < introTokens.length) {
        const notes = addSection(patch, "Notes", "");
        const notesGroup = addGroup(notes, "Patch Notes", "");
        notesGroup.items.push(...introTokens.slice(noteStart).map((token) => changeItem(token.text, token)));
      }
    }

    patch.sections.forEach((section) => {
      section.groups = section.groups.filter(groupHasItems);
      section.groups.forEach((group) => {
        if (group.icon) return;
        const icon = entityIcons[String(group.wikiTitle || "").toLowerCase()];
        if (!icon) return;
        group.icon = icon;
        group.source = "PoEDB";
      });
    });
    patch.sections = patch.sections.filter((section) => section.groups.length > 0 || section.images.length > 0);
    return patch;
  }

  function imageItem(token) {
    return { src: token.image, alt: token.text || "" };
  }

  function addSection(patch, title, image, position) {
    const section = {
      title,
      displayTitle: SECTION_ALIASES[title] || title,
      groups: [],
      images: [],
    };
    if (position === "start") patch.sections.unshift(section);
    else patch.sections.push(section);
    return section;
  }

  function addGroup(section, title, image, hint) {
    const group = {
      title: cleanTitle(title),
      wikiTitle: cleanTitle(title),
      iconKind: classifyGroup(section.title, title, hint),
      icon: image || "",
      source: image ? "source" : "",
      blocks: [],
      items: [],
    };
    section.groups.push(group);
    return group;
  }

  function findOrAddGroup(section, title, image, hint) {
    const clean = cleanTitle(title);
    const existing = section.groups.find((group) => normalKey(group.title) === normalKey(clean));
    if (existing) {
      if (image && !existing.icon) {
        existing.icon = image;
        existing.source = "source";
      }
      if (hint) existing.iconKind = strongerIconKind(existing.iconKind, classifyGroup(section.title, title, hint));
      return existing;
    }
    return addGroup(section, clean, image, hint);
  }

  function isEntitySection(title) {
    return ENTITY_SECTION_PATTERN.test(title);
  }

  function isAscendancySection(title) {
    return /Ascendancy/i.test(title);
  }

  function isMainSection(token) {
    return token.type === "heading";
  }

  function findTitleToken(tokens) {
    const headings = tokens.filter((token) => token.type === "heading" && token.level);
    if (headings.length) {
      const topLevel = Math.min(...headings.map((token) => token.level));
      return headings.find((token) => token.level === topLevel);
    }
    return tokens.find((token) => /Content Update|Patch Notes/i.test(token.text)) || null;
  }

  function documentPatchTitle() {
    return cleanText(document.title.replace(/\s*-\s*[^-]*-\s*Path of Exile\s*$/i, ""));
  }

  function isPatchUpdateTitle(text) {
    return /^Updates to Patch Notes$/i.test(cleanText(text));
  }

  function isPatchUpdateSection(title) {
    return isPatchUpdateTitle(title);
  }

  function isUpdateDateTitle(text) {
    return /^Updates for (?:\d{1,2}\/\d{1,2}\/\d{2,4}|\d{4}-\d{2}-\d{2})$/i.test(cleanText(text));
  }

  function isPatchUpdateLabel(text) {
    return /^(?:(?:Updated|New|Removed) Patch Notes:|Old:|New:)$/i.test(cleanText(text));
  }

  function shouldStartSectionFromStrong(token, currentSection) {
    if (isPatchUpdateLabel(token.text) || isUpdateDateTitle(token.text)) return false;
    if (!currentSection) return true;
    if (isPatchUpdateSection(currentSection.title)) return false;
    if (isEntitySection(currentSection.title)) return false;
    return true;
  }

  function isTrailingNote(tokens, index, currentSection) {
    if (isPatchUpdateSection(currentSection.title)) return false;

    for (let i = index + 1; i < tokens.length; i += 1) {
      if (tokens[i].type !== "image") return false;
    }

    return true;
  }

  function changeItem(text, token) {
    return { text, links: token.links || [] };
  }

  function addUpdateItem(group, item) {
    const block = group.blocks[group.blocks.length - 1];
    if (block) {
      block.items.push(item);
      return;
    }
    group.items.push(item);
  }

  function groupHasItems(group) {
    return group.items.length > 0 || group.blocks.some((block) => block.items.length > 0);
  }

  function shouldSplitEntry(sectionTitle, entity) {
    return isEntitySection(sectionTitle) && Boolean(entity);
  }

  function extractEntityTitle(text, sectionTitle) {
    if (isAscendancySection(sectionTitle)) {
      const ascendancy = validAscendancyClassTitle(text);
      if (ascendancy) return ascendancy;
    }

    const patterns = [
      // "New/Reworked/Rebalanced Unique item: X.", also quoted inside a bug fix line:
      // Added missing "Reworked Unique item: Candlemaker."
      /^(?:Added missing\s+)?["“]?(?:New|Reworked|Rebalanced) Unique item:\s*(.+?)["”]?$/i,
      /^Added (?:the )?(?:new )?(.+?) (?:Skill|Support Gem|Support Gems|Strength Support Gems)\b/i,
      /^The (.+?) Unique\b/i,
      /^The (.+?) Skill Gem\b/i,
      /^The (.+? Support)\b/i,
      /^Totems using (.+?) no longer\b/i,
      /^([A-Z][A-Za-z' -]{2,45}),\s+(?:granted|triggered) by\b/i,
      /^(.+?):\s+/,
      /^([A-Z][A-Za-z' -]{2,45}) now\b/,
      /^([A-Z][A-Za-z' -]{2,45}) no longer\b/,
      /^([A-Z][A-Za-z' -]{2,45}) has\b/,
      /^([A-Z][A-Za-z' -]{2,45}) can\b/,
    ];

    for (const pattern of patterns) {
      const match = text.match(pattern);
      if (match) return validEntityTitle(match[1]);
    }

    if (/Skill Changes|Support Changes/.test(sectionTitle)) {
      const skill = text.match(/^([A-Z][A-Za-z' -]+?)(?:,| and | previously | now | no longer | can )/);
      if (skill) return validEntityTitle(skill[1]);
    }

    return "";
  }

  function validEntityTitle(value) {
    const title = cleanTitle(value);
    if (!title || title.length > 64) return "";
    if (title.split(/\s+/).length > 8) return "";
    if (/^(the wording|the following|there(?:\b| (?:are|is))|some\b|by |when |while |if |you\b|npcs?\b|a new|an? existing|existing|this|these|all|skills?)\b/i.test(title)) return "";
    // Sentence fragments end in a lowercase verb; names may not ("Hinekora's Will").
    if (/\b(?:is|can|will|that|found)$/.test(title)) return "";
    return title;
  }

  function formatChange(text, title) {
    let change = cleanText(text);
    if (title && change.toLowerCase().startsWith(title.toLowerCase() + ":")) {
      change = cleanText(change.slice(title.length + 1));
    }
    if (/^The /i.test(change) && title && change.toLowerCase().startsWith(("The " + title).toLowerCase())) {
      change = cleanText(change.slice(title.length + 4));
    }
    return sentenceCaseChange(stripLeadingEntityDescriptor(change));
  }

  function stripLeadingEntityDescriptor(change) {
    return cleanText(change.replace(/^(?:Skill Gem|Support Gem|Transfigured Gem|Gem)\s+(?=now\b|has\b|requires\b|no longer\b|can\b|deals\b|is\b)/i, ""));
  }

  function sentenceCaseChange(change) {
    return change.replace(/^([a-z])/, (letter) => letter.toUpperCase());
  }
