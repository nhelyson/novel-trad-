const fs = require('fs');
const path = require('path');
const JSZip = require('jszip');

/**
 * Service de correction sécurisée des fichiers EPUB (in-place avec backup .bak)
 * - Regex construite en UNE SEULE PASSE (aucune auto-corruption des entités HTML)
 * - Échappement XML strict (&, <, >) + préservation des balises inline
 * - Ciblage prioritaire par chapterHref ou chapterNum
 */
class EpubPatcher {
  static escapeRegExp(str) {
    return (str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  /**
   * Échappe uniquement les caractères spéciaux XML dans le texte de remplacement
   * pour ne jamais corrompre un fichier XHTML d'EPUB.
   */
  static escapeXmlText(str) {
    return String(str || '')
      .replace(/&(?!(?:amp|lt|gt|quot|apos|nbsp|#\d+|#x[0-9a-fA-F]+);)/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  /**
   * Convertit un token en motif regex tolérant en UNE SEULE PASSE caractère par caractère
   * (évite totalement le bug de remplacement en chaîne sur &eacute; / &agrave; / etc.)
   */
  static buildTokenPattern(rawToken) {
    const charMap = {
      e: '(?:[eéèêëEÉÈÊË]|&(?:eacute|egrave|ecirc|euml|Eacute|Egrave|Ecirc|Euml|#233|#232|#234|#235|#xe9|#xe8|#xea|#xeb);)',
      a: '(?:[aàâäAÀÂÄ]|&(?:agrave|acirc|auml|Agrave|Acirc|Auml|#224|#226|#228|#xe0|#xe2|#xe4);)',
      i: '(?:[iîïIÎÏ]|&(?:icirc|iuml|Icirc|Iuml|#238|#239|#xee|#xef);)',
      o: '(?:[oôöOÔÖ]|&(?:ocirc|ouml|Ocirc|Ouml|#244|#246|#xf4|#xf6);)',
      u: '(?:[uùûüUÙÛÜ]|&(?:ugrave|ucirc|uuml|Ugrave|Ucirc|Uuml|#249|#251|#252|#xf9|#xfb|#xfc);)',
      c: '(?:[cçCÇ]|&(?:ccedil|Ccedil|#231|#xe7);)',
      "'": "(?:['’‘`ʼ]|&(?:rsquo|lsquo|apos|#39|#x27|#8217|#8216);)",
      '"': '(?:["«»“”„]|&(?:laquo|raquo|quot|ldquo|rdquo|#34|#171|#187);)',
      '-': '(?:[-–—―]|&(?:ndash|mdash|#8211|#8212);)'
    };

    const foldChar = (ch) => {
      const lower = ch.toLowerCase();
      if ('eéèêë'.includes(lower)) return 'e';
      if ('aàâä'.includes(lower)) return 'a';
      if ('iîï'.includes(lower)) return 'i';
      if ('oôö'.includes(lower)) return 'o';
      if ('uùûü'.includes(lower)) return 'u';
      if ('cç'.includes(lower)) return 'c';
      if ("'’‘`ʼ".includes(ch)) return "'";
      if ('"«»“”„'.includes(ch)) return '"';
      if ('-–—―'.includes(ch)) return '-';
      return null;
    };

    let out = '';
    for (let idx = 0; idx < rawToken.length; idx++) {
      const ch = rawToken[idx];
      const next = rawToken[idx + 1] || '';

      // Ligatures œ/oe et æ/ae
      if (ch === 'œ' || ch === 'Œ') {
        out += '(?:œ|Œ|oe|OE|&oelig;|&OElig;|&#339;|&#338;)';
        continue;
      }
      if (ch === 'æ' || ch === 'Æ') {
        out += '(?:æ|Æ|ae|AE|&aelig;|&AElig;|&#230;|&#198;)';
        continue;
      }
      if ((ch === 'o' || ch === 'O') && (next === 'e' || next === 'E')) {
        out += '(?:œ|Œ|oe|OE|&oelig;|&OElig;|&#339;|&#338;)';
        idx++;
        continue;
      }
      if ((ch === 'a' || ch === 'A') && (next === 'e' || next === 'E')) {
        out += '(?:æ|Æ|ae|AE|&aelig;|&AElig;|&#230;|&#198;)';
        idx++;
        continue;
      }

      const key = foldChar(ch);
      if (key && charMap[key]) {
        out += charMap[key];
      } else {
        out += EpubPatcher.escapeRegExp(ch);
      }
    }
    return out;
  }

  /**
   * Construit un regex tolérant pour retrouver une phrase dans du code XHTML brut
   * (tolérant aux accents, entités HTML, ponctuations et balises inline internes)
   */
  static buildXhtmlSearchRegex(rawPhrase) {
    const clean = String(rawPhrase || '')
      .replace(/[\u200B\u200C\u200D\uFEFF\u00AD\u2060]/g, ' ')
      .replace(/[\u2018\u2019\u201B`ʼ]/g, "'")
      .replace(/[\u201C\u201D\u00AB\u00BB\u2039\u203A\u300C\u300D]/g, '"')
      .replace(/[\u2026]/g, '...')
      .replace(/[\u2013\u2014\u2015―–—]/g, '-')
      .replace(/[\u00A0\u202F\u2009\u2002\u2003\t\r\n]/g, ' ')
      .trim();

    const tokens = clean.split(/\s+/).filter((w) => w.length > 0);
    if (tokens.length === 0) return null;

    const tokenPatterns = tokens.map((token) => {
      let core = token;
      let leadingPunct = '';
      let trailingPunct = '';

      const leadMatch = core.match(/^[.,;!?:'"«»“”—–\-()[\]<>]+/);
      if (leadMatch) {
        leadingPunct = leadMatch[0];
        core = core.substring(leadingPunct.length);
      }
      const trailMatch = core.match(/[.,;!?:'"«»“”—–\-()[\]<>]+$/);
      if (trailMatch) {
        trailingPunct = trailMatch[0];
        core = core.substring(0, core.length - trailingPunct.length);
      }

      const leadPat = leadingPunct ? `(?:${EpubPatcher.buildTokenPattern(leadingPunct)})?` : '';
      const corePat = core ? EpubPatcher.buildTokenPattern(core) : '';
      const trailPat = trailingPunct ? `(?:${EpubPatcher.buildTokenPattern(trailingPunct)})?` : '';

      return `${leadPat}${corePat}${trailPat}`;
    }).filter((p) => p.length > 0);

    if (tokenPatterns.length === 0) return null;

    // Séparateur tolérant : espaces, entités d'espaces, ponctuations intermédiaires et balises inline (<em>, <i>, <span>...)
    const separator = '(?:\\s|</?(?:em|i|b|strong|span|u|sup|sub|small|a)\\b[^>]*>|&nbsp;|&#160;|&#8239;|&shy;|&#173;|[.,;!?:…«»“”—–\\-])+';
    return new RegExp(tokenPatterns.join(separator), 'gi');
  }

  /**
   * Préserve les balises inline non fermées/non ouvertes si le match chevauche une balise XHTML
   */
  static buildTagSafeReplacement(matchedString, safeReplacement) {
    const openTags = [];
    const closePrefix = [];
    const tagRe = /<(\/?)([a-zA-Z0-9]+)([^>]*)>/g;
    let m;
    while ((m = tagRe.exec(matchedString)) !== null) {
      const isClosing = m[1] === '/';
      const tagName = m[2].toLowerCase();
      const isSelfClosing = /\/\s*>$/.test(m[0]) || ['br', 'hr', 'img'].includes(tagName);
      if (isSelfClosing) continue;

      if (!isClosing) {
        openTags.push({ name: tagName, full: m[0] });
      } else {
        const lastIdx = openTags.map((t) => t.name).lastIndexOf(tagName);
        if (lastIdx !== -1) {
          openTags.splice(lastIdx, 1);
        } else {
          // Balise fermante orpheline dans le match -> la préserver au début
          closePrefix.push(m[0]);
        }
      }
    }

    const openSuffix = openTags.map((t) => t.full).join('');
    return `${closePrefix.join('')}${safeReplacement}${openSuffix}`;
  }

  /**
   * Applique une correction sur une chaîne HTML/XHTML (utilisable aussi pour Webnovels)
   */
  static patchHtmlString(content, originalText, correctedText) {
    if (!content || !originalText || !correctedText) {
      return { modified: false, content };
    }

    const cleanOrig = String(originalText).trim();
    const cleanSpaceOrig = cleanOrig.replace(/\s+/g, ' ');
    const safeNew = EpubPatcher.escapeXmlText(String(correctedText).trim());

    // Niveau 1 : Correspondance exacte directe (1ère occurrence)
    const idx1 = content.indexOf(cleanOrig);
    if (idx1 !== -1) {
      const updated = content.slice(0, idx1) + safeNew + content.slice(idx1 + cleanOrig.length);
      return { modified: true, content: updated, level: 1 };
    }

    // Niveau 2 : Espaces normalisés
    const idx2 = content.indexOf(cleanSpaceOrig);
    if (idx2 !== -1) {
      const updated = content.slice(0, idx2) + safeNew + content.slice(idx2 + cleanSpaceOrig.length);
      return { modified: true, content: updated, level: 2 };
    }

    // Niveau 3 : Regex XHTML tolérante en une passe + préservation des balises
    const xhtmlRegex = EpubPatcher.buildXhtmlSearchRegex(cleanOrig);
    if (xhtmlRegex) {
      xhtmlRegex.lastIndex = 0;
      const match = xhtmlRegex.exec(content);
      if (match) {
        const matchedString = match[0];
        const finalReplacement = EpubPatcher.buildTagSafeReplacement(matchedString, safeNew);
        const updated =
          content.slice(0, match.index) +
          finalReplacement +
          content.slice(match.index + matchedString.length);
        return { modified: true, content: updated, level: 3 };
      }
    }

    return { modified: false, content };
  }

  static hasBackup(fullPath) {
    if (!fullPath) return false;
    return fs.existsSync(fullPath + '.bak');
  }

  static async restoreBackup(fullPath) {
    if (!fullPath || !fs.existsSync(fullPath)) {
      throw new Error(`Fichier EPUB introuvable au chemin : ${fullPath}`);
    }

    const backupPath = fullPath + '.bak';
    if (!fs.existsSync(backupPath)) {
      throw new Error("Aucune sauvegarde originale (.bak) n'a été trouvée pour ce livre.");
    }

    fs.copyFileSync(backupPath, fullPath);
    console.log(`[EpubPatcher] ↺ Fichier original restauré avec succès : ${fullPath}`);

    return {
      success: true,
      message: "L'EPUB original a été restauré avec succès à partir de sa sauvegarde."
    };
  }

  /**
   * Corrige une phrase dans un fichier EPUB physique
   */
  static async patchFile(fullPath, originalText, correctedText, options = {}) {
    if (!fullPath || !fs.existsSync(fullPath)) {
      throw new Error(`Fichier EPUB introuvable au chemin : ${fullPath}`);
    }

    if (!originalText || !correctedText) {
      throw new Error("L'ancien texte et le nouveau texte sont requis.");
    }

    const cleanOrig = String(originalText).trim();
    console.log(`[EpubPatcher] Recherche de la phrase : "${cleanOrig.substring(0, 60)}"`);
    console.log(`[EpubPatcher] Remplacement par : "${String(correctedText).substring(0, 60)}"`);

    // 1. Sauvegarde automatique master backup (.bak) avant toute écriture
    const backupPath = fullPath + '.bak';
    if (!fs.existsSync(backupPath)) {
      try {
        fs.copyFileSync(fullPath, backupPath);
        console.log(`[EpubPatcher] 🛡️ Sauvegarde de sécurité créée : ${backupPath}`);
      } catch (err) {
        console.warn(`[EpubPatcher] Impossible de créer la sauvegarde :`, err.message);
      }
    }

    // 2. Ouvrir l'archive EPUB avec JSZip
    const fileBuffer = fs.readFileSync(fullPath);
    const zip = await JSZip.loadAsync(fileBuffer);

    // 3. Lister tous les fichiers de contenu HTML/XHTML
    const allFiles = Object.keys(zip.files);
    const contentFiles = allFiles.filter(
      (f) => !zip.files[f].dir && /\.(xhtml|html|htm)$/i.test(f)
    );

    if (contentFiles.length === 0) {
      throw new Error("Aucun fichier HTML/XHTML trouvé dans l'archive EPUB.");
    }

    // Prioriser le chapitre courant si chapterHref ou chapterNum est fourni
    if (options.chapterHref) {
      const href = String(options.chapterHref).replace(/^\/+/, '').split('#')[0];
      const idx = contentFiles.findIndex((f) => f.endsWith(href) || href.endsWith(f));
      if (idx !== -1) {
        const [priority] = contentFiles.splice(idx, 1);
        contentFiles.unshift(priority);
      }
    } else if (options.chapterNum) {
      const n = parseInt(options.chapterNum, 10);
      if (!Number.isNaN(n) && n > 0) {
        const padded = String(n).padStart(2, '0');
        const padded3 = String(n).padStart(3, '0');
        const idx = contentFiles.findIndex((f) => {
          const base = path.basename(f).toLowerCase();
          return (
            base.includes(`chapter${padded3}`) ||
            base.includes(`chapter${padded}`) ||
            base.includes(`chapitre${padded}`) ||
            base.includes(`ch${padded}`) ||
            new RegExp(`(?:chapter|chapitre|ch|part|section)[_-]?0*${n}\\b`, 'i').test(base)
          );
        });
        if (idx !== -1) {
          const [priority] = contentFiles.splice(idx, 1);
          contentFiles.unshift(priority);
        }
      }
    }

    let modifiedCount = 0;
    const modifiedFiles = [];

    for (const filename of contentFiles) {
      const fileEntry = zip.files[filename];
      if (fileEntry.dir) continue;

      const content = await fileEntry.async('text');
      const res = EpubPatcher.patchHtmlString(content, cleanOrig, correctedText);

      if (res.modified) {
        zip.file(filename, res.content);
        modifiedCount++;
        modifiedFiles.push({ file: filename, level: res.level });
        console.log(`[EpubPatcher] ✅ Modifié (niveau ${res.level}) dans : ${filename}`);
        break;
      }
    }

    if (modifiedCount === 0) {
      throw new Error("La phrase à corriger n'a pas été trouvée dans les chapitres de l'EPUB.");
    }

    // 4. Respect strict de la norme EPUB (mimetype non compressé)
    if (zip.file('mimetype')) {
      zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
    }

    // 5. Générer le nouveau buffer EPUB
    const newBuffer = await zip.generateAsync({
      type: 'nodebuffer',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 }
    });

    // 6. Écriture sécurisée sur le disque
    fs.writeFileSync(fullPath, newBuffer);
    console.log(`[EpubPatcher] 🚀 Fichier EPUB enregistré avec succès : ${fullPath}`);

    return {
      success: true,
      modifiedFiles,
      backupPath
    };
  }
}

module.exports = EpubPatcher;
