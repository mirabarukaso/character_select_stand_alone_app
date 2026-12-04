import { app, ipcMain, dialog } from 'electron';
import path from 'node:path';
import * as fs from 'node:fs';
import { getWildcardsList } from '../wildCards.js';

const CAT = '[TagAutoCompleteBackend]';
const appPath = app.isPackaged ? path.join(path.dirname(app.getPath('exe')), 'resources', 'app') : app.getAppPath();

function groupMarker(group) {
    const id = Number.isFinite(Number(group)) ? Number(group) : -1;
    return `<span class="tag-suggest-cat" data-group="${id}"></span>`;
}

function isCjkText(text) {
    const value = String(text || '');
    const cjk = value.match(/[\u3400-\u9fff\uf900-\ufaff]/g);
    if (!cjk) {
        return false;
    }
    const letters = value.replaceAll(/\s+/g, '');
    return cjk.join('').length >= Math.max(1, Math.ceil(letters.length * 0.35));
}

function aliasTextForDisplay(raw, showTranslation) {
    const parts = String(raw || '')
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean);
    const visible = showTranslation === false
        ? parts.filter((part) => !isCjkText(part))
        : parts;
    return visible.join(', ');
}

class PromptManager {
    prompts = [];
    promptByKey = new Map();
    /** Exact alias / translate-name → prompt info (first writer wins; heat-sorted load order). */
    aliasByKey = new Map();
    lastCustomPrompt = "";
    previousCustomPrompt = "";
    dataLoaded = false;
    useTranslate = false;

    static normalizeLookupKey(text) {
        return String(text || '').trim().toLowerCase();
    }

    static isDanbooruGroup(group) {
        const g = Number(group);
        return g === 0 || g === 1 || g === 3 || g === 4 || g === 5;
    }

    static isE621Group(group) {
        const g = Number(group);
        return g === 7 || g === 8 || g === 9 || g === 10 || g === 11 || g === 12 || g === 14 || g === 15;
    }

    static aliasKeyVariants(text) {
        const base = PromptManager.normalizeLookupKey(text);
        if (!base) {
            return [];
        }
        const underscored = base.replaceAll(' ', '_');
        const spaced = base.replaceAll('_', ' ');
        return [...new Set([base, underscored, spaced].filter(Boolean))];
    }

    /** flat_colors → also try flat_color (common Danbooru singular). */
    static singularKeyVariants(text) {
        const keys = PromptManager.aliasKeyVariants(text);
        const extra = [];
        for (const key of keys) {
            if (key.length > 3 && key.endsWith('s') && !key.endsWith('ss')) {
                extra.push(...PromptManager.aliasKeyVariants(key.slice(0, -1)));
            }
        }
        return [...new Set(extra)];
    }

    static preferPromptInfo(a, b) {
        if (!a) {
            return b;
        }
        if (!b) {
            return a;
        }
        const aDan = PromptManager.isDanbooruGroup(a.group);
        const bDan = PromptManager.isDanbooruGroup(b.group);
        if (aDan !== bDan) {
            return aDan ? a : b;
        }
        return (Number(a.heat) || 0) >= (Number(b.heat) || 0) ? a : b;
    }

    indexAliasKeys(info, aliasText) {
        for (const key of PromptManager.aliasKeyVariants(aliasText)) {
            // Do not shadow a real prompt key; promptByKey wins in lookupExact.
            if (this.promptByKey.has(key)) {
                continue;
            }
            const existing = this.aliasByKey.get(key);
            if (!existing) {
                this.aliasByKey.set(key, info);
                continue;
            }
            // Shared translate names (e.g. 平涂色块): prefer Danbooru over E621.
            this.aliasByKey.set(key, PromptManager.preferPromptInfo(existing, info));
        }
    }

    // eslint-disable-next-line sonarjs/cognitive-complexity
    rebuildPromptIndex() {
        this.promptByKey = new Map();
        this.aliasByKey = new Map();
        for (const info of this.prompts) {
            if (!info?.prompt) {
                continue;
            }
            for (const key of PromptManager.aliasKeyVariants(info.prompt)) {
                const existing = this.promptByKey.get(key);
                if (!existing) {
                    this.promptByKey.set(key, info);
                    continue;
                }
                this.promptByKey.set(key, PromptManager.preferPromptInfo(existing, info));
            }
        }
        for (const info of this.prompts) {
            if (!info?.aliases) {
                continue;
            }
            for (const part of String(info.aliases).split(',')) {
                const alias = part.trim();
                if (!alias) {
                    continue;
                }
                this.indexAliasKeys(info, alias);
            }
        }
    }

    lookupExact(text) {
        const raw = String(text || '').trim();
        if (!raw || !this.dataLoaded) {
            return null;
        }
        if (raw.includes(',')) {
            return null;
        }
        const keys = PromptManager.aliasKeyVariants(raw);
        const singularKeys = PromptManager.singularKeyVariants(raw);

        /** @type {{ info: object, viaAlias: boolean }[]} */
        const candidates = [];
        const seen = new Set();
        const push = (info, viaAlias) => {
            if (!info || seen.has(info)) {
                return;
            }
            seen.add(info);
            candidates.push({ info, viaAlias: Boolean(viaAlias) });
        };

        for (const key of keys) {
            push(this.promptByKey.get(key), false);
        }
        // e.g. "flat colors" → flat_colors (E621 Meta) + flat_color (Danbooru General)
        for (const key of singularKeys) {
            push(this.promptByKey.get(key), false);
        }
        for (const key of keys) {
            push(this.aliasByKey.get(key), true);
        }
        for (const key of singularKeys) {
            push(this.aliasByKey.get(key), true);
        }

        if (candidates.length === 0) {
            return null;
        }

        candidates.sort((a, b) => {
            const aDan = PromptManager.isDanbooruGroup(a.info.group) ? 1 : 0;
            const bDan = PromptManager.isDanbooruGroup(b.info.group) ? 1 : 0;
            if (aDan !== bDan) {
                return bDan - aDan;
            }
            return (Number(b.info.heat) || 0) - (Number(a.info.heat) || 0);
        });

        const best = candidates[0];
        const info = best.info;
        const matchedViaAlias = best.viaAlias ? raw : null;
        const firstAlias = info.aliases
            ? String(info.aliases).split(',').map((part) => part.trim()).find(Boolean) || null
            : null;
        const alias = matchedViaAlias || firstAlias;
        return {
            prompt: info.prompt,
            alias,
            aliases: info.aliases || null,
            group: info.group,
            matchedAlias: Boolean(matchedViaAlias),
        };
    }

    async loadPrompts(promptFilePath, translateFilePath = null, useTranslate = false) {    
        try {
            const promptData = fs.readFileSync(promptFilePath, 'utf-8');
            this.parsePromptData(promptData);

            const wildcardsList = getWildcardsList();
            if (wildcardsList.length > 0) {
                console.log(CAT, `Found ${wildcardsList.length} wildcards files.`);
                for (const wildcard of wildcardsList) {
                    this.prompts.push({
                        prompt: `__${wildcard}__`,
                        group: 255, //wildcards
                        heat: 0,    
                        aliases: ""
                    });
                    console.log(CAT, `Added wildcard prompt: __${wildcard}__`);
                }
            }

            if (useTranslate && translateFilePath) {
                console.log(CAT, `Using translate file ${translateFilePath}`);
                const translateData = fs.readFileSync(translateFilePath, 'utf-8');
                this.parseTranslateData(translateData);
                this.useTranslate = true;
            } else {
                this.useTranslate = false;
            }

            this.sortPromptsByHeat();
            this.rebuildPromptIndex();
            this.dataLoaded = true;
            console.log(CAT, `Loaded ${this.prompts.length} prompts.`);
        } catch (error) {
            console.error(CAT, `Error loading prompts: ${error.message}`);
            this.dataLoaded = false;
        }
    }

    parsePromptData(promptData) {
        const lines = promptData.split('\n').filter(line => line.trim());
        for (const line of lines) {
            const promptInfo = this.parseLine(line);
            if (promptInfo) {
                this.prompts.push(promptInfo);
            }
        }
    }

    parseLine(line) {
        const parts = line.split(',', 4);
        if (parts.length < 2) return null;

        const prompt = parts[0].trim();
        const group = this.parseNumber(parts[1]);
        const heat = parts.length > 2 ? this.parseNumber(parts[2]) : 0;
        const aliases = parts.length > 3 ? parts[3].trim().replaceAll(/(^")|("$)/g, '') : "";

        return {
            prompt,
            group: heat === 0 ? 0 : group,
            heat: heat === 0 ? group : heat,
            aliases
        };
    }

    parseNumber(value) {
        const match = /^\d+$/.exec(value.trim());
        return match ? Number.parseInt(match[0]) : 0;
    }

    parseTranslateData(translateData) {
        const translateLines = translateData.split('\n').filter(line => line.trim());
        const promptDict = Object.fromEntries(this.prompts.map(p => [p.prompt, p]));

        let index = 0;
        for (const line of translateLines) {
            index++;
            const parts = line.split(',', 3);
            if (parts.length < 3) {
                console.log(CAT, `Skipping invalid line ${index}: ${line}`);
                continue;
            }

            const prompt = parts[0].trim();
            const group = parts[1].trim().match(/^\d+$/) ? Number.parseInt(parts[1]) : 0;
            const newAliases = parts[2].trim();

            if (group === 1 || group === 8 || group === 9) {
                // Skip artist / contributor name translations
                continue;
            }

            if (prompt in promptDict) {
                const existing = promptDict[prompt];
                if (existing.aliases) {
                    const existingAliases = new Set(existing.aliases.split(','));
                    const newAliasesSet = new Set(newAliases.split(','));
                    existing.aliases = [...existingAliases, ...newAliasesSet].join(',');
                } else {
                    existing.aliases = newAliases;
                }
            } else {
                this.prompts.push({
                    prompt,
                    group,
                    heat: 1,  // translate alias
                    aliases: newAliases
                });
                promptDict[prompt] = this.prompts.at(-1);
            }
        }
    }

    sortPromptsByHeat() {
        this.prompts.sort((a, b) => b.heat - a.heat);
    }

    getSuggestions(text, limit = 50, group = null) {
        if (!text) return [];

        const parts = text.split(',');
        const lastWord = parts.at(-1).trim().toLowerCase();

        if (!lastWord) return [];

        const matches = {};
        for (const promptInfo of this.prompts) {
            // If group filter is specified, only include matching groups
            if (group !== null && Array.isArray(group) && !group.includes(promptInfo.group)) {
                continue;
            }

            const prompt = promptInfo.prompt.toLowerCase();
            const aliases = promptInfo.aliases ? promptInfo.aliases.toLowerCase().split(',') : [];

            const matchedAlias = this.matchPrompt(lastWord, prompt, aliases);
            
            if (this.shouldAddMatch(matchedAlias, lastWord, prompt)) {                
                this.addMatch(matches, promptInfo, matchedAlias, prompt);
            }

            if (Object.keys(matches).length >= limit) break;
        }

        return Object.values(matches).sort((a, b) => b.heat - a.heat);
    }

    matchPrompt(lastWord, prompt, aliases) {
        if (lastWord.includes('*')) {
            const promptMatch = this.handleWildcardMatching(lastWord, prompt);
            if (promptMatch) {
                // null means prompt matched
                return null;
            }
            // check aliases
            for (const alias of aliases) {
                if (this.handleWildcardMatching(lastWord, alias.trim())) {
                    return alias.trim();
                }
            }
            return null;
        } else {
            // *tag* exact match
            if(prompt.includes(lastWord)) {
                return null;
            }
            return aliases.find(alias => alias.trim().includes(lastWord)) || null;
        }
    }

    handleWildcardMatching(pattern, text) {
        if (!pattern || !text) return false;
        
        text = text.toLowerCase();
        pattern = pattern.toLowerCase();

        if (pattern.startsWith('*') && pattern.endsWith('*')) {
            const searchText = pattern.slice(1, -1);
            return text.includes(searchText);
        } else if (pattern.startsWith('*')) {
            const searchText = pattern.slice(1);
            return text.endsWith(searchText);
        } else if (pattern.endsWith('*')) {
            const searchText = pattern.slice(0, -1);
            return text.startsWith(searchText);
        }
        return false;
    }

    shouldAddMatch(matchedAlias, lastWord, prompt) {
        // if matched alias found
        if (matchedAlias !== null) {
            return true;
        }
        
        // if prompt matched with wildcard
        if (lastWord.includes('*') && this.handleWildcardMatching(lastWord, prompt)) {
            return true;
        }
        
        // if no wildcard, check startsWith
        if (!lastWord.includes('*') && prompt.toLowerCase().startsWith(lastWord.toLowerCase())) {
            return true;
        }
        
        return false;
    }

    addMatch(matches, promptInfo, matchedAlias, prompt) {
        if (!(prompt in matches) || promptInfo.heat > matches[prompt].heat) {
            const aliasDisplay = matchedAlias || (promptInfo.aliases ? promptInfo.aliases.split(',').map(a => a.trim()).join(', ') : '');
            matches[prompt] = {
                prompt: promptInfo.prompt,
                group: promptInfo.group,
                heat: promptInfo.heat,
                alias: aliasDisplay || null
            };
        }
    }

    // eslint-disable-next-line sonarjs/cognitive-complexity
    updateSuggestions(text, showTranslation = true) {
        if (!this.dataLoaded) {
            console.log(CAT, `No data loaded. Returning empty dataset.`);
            return [];
        }

        const items = [];
        const currentParts = text ? text.replaceAll('\n', ',').split(',') : [];
        const previousParts = this.previousCustomPrompt ? this.previousCustomPrompt.split(',') : [];

        let modifiedIndex = -1;
        for (let i = 0; i < Math.min(currentParts.length, previousParts.length); i++) {
            if (currentParts[i].trim() !== previousParts[i].trim()) {
                modifiedIndex = i;
                break;
            }
        }

        if (modifiedIndex === -1 && currentParts.length > previousParts.length) {
            modifiedIndex = currentParts.length - 1;
        }

        let matches = [];
        if (modifiedIndex >= 0 && modifiedIndex < currentParts.length) {
            let targetWord = currentParts[modifiedIndex].trim();
            let artistOnly = false;
            
            // Special case: @ prefix handling
            // Search artist tags for Anima Model
            if (targetWord.startsWith('@')) {
                const atCount = (targetWord.match(/@/g) || []).length;
                if (atCount === 1) {
                    // Remove the single @ at the beginning and mark as artist-only search
                    targetWord = targetWord.substring(1) + '*'; // add wildcard to match any artist tag starting with the given text
                    artistOnly = true;
                }
                // if there are multiple @, treat it as normal search (e.g., for tags @_@ or @@@)
            }                    
            
            if (artistOnly) {
                matches = this.getSuggestions(targetWord, 50, [1, 8]);
                matches = matches.filter(match => Number.parseInt(match.group) === 1 || Number.parseInt(match.group) === 8);
            } else {
                matches = this.getSuggestions(targetWord);
            }
        }

        for (const match of matches) {
            let displayAlias = match.alias ? match.alias.split(',').map(a => a.trim()).join(', ') : '';      
            
            // If translation is enabled and an alias was matched, use translated aliases
            if (this.useTranslate && match.alias) {
                const promptInfo = this.prompts.find(p => p.prompt === match.prompt);
                if (promptInfo?.aliases) {
                    displayAlias = promptInfo.aliases.split(',').map(a => a.trim()).join(', ');
                }
            }

            const group = Number.parseInt(match.group);
            const groupName = groupMarker(group);

            let key = "";
            const aliasText = aliasTextForDisplay(displayAlias, showTranslation);
            if(group === 255) { //wildcards
                key = `<b>${match.prompt}</b> | ${groupName}`;
            } else {
                key = aliasText
                    ? `<b>${match.prompt}</b>: (${aliasText}) (${match.heat}) ${groupName}`
                    : `<b>${match.prompt}</b> (${match.heat}) ${groupName}`;
            }
            items.push([key]);
        }

        this.previousCustomPrompt = this.lastCustomPrompt;
        this.lastCustomPrompt = text;

        return items;
    }
}

const tagBackend = new PromptManager();
async function reloadData() {
    const tags = path.join(appPath, 'data', 'danbooru_e621_merged.csv');
    const translate = path.join(appPath, 'data', 'danbooru_e621_merged_zh_cn.csv');
    const isTranslateFile = fs.existsSync(translate);

    if (fs.existsSync(tags))
    {
        await tagBackend.loadPrompts(tags, isTranslateFile?translate:null, isTranslateFile);
    }

    return tagBackend.dataLoaded;
}

async function setupTagAutoCompleteBackend(){    
    if (await reloadData())
    {
        ipcMain.handle('tag-reload', async () => {
            return await tagReload();
        });

        ipcMain.handle('tag-get-suggestions', async (event, text, showTranslation = true) => {
            return tagGet(text, showTranslation);
        });

        ipcMain.handle('tag-lookup', async (event, text) => {
            return tagLookup(text);
        });

        return tagBackend.dataLoaded;
    }

    console.error(CAT, "Tag file not found: ", tags);
    dialog.showErrorBox(CAT, `Tag file not found: ${tags}`);
    return false;
}

async function tagReload(){
    tagBackend.prompts = [];
    tagBackend.lastCustomPrompt = "";
    tagBackend.previousCustomPrompt = "";
    await reloadData();
    return tagBackend.dataLoaded;
}

function tagGet(text, showTranslation = true) {
    return tagBackend.updateSuggestions(text, showTranslation !== false);
}

function tagLookup(text) {
    return tagBackend.lookupExact(text);
}

export {
    setupTagAutoCompleteBackend,
    tagReload,
    tagGet,
    tagLookup,
};

