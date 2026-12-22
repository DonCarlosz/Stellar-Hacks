// Minimal stellar.toml parser: reads [[CURRENCIES]] code/issuer pairs and
// ORG_NAME inside [DOCUMENTATION]. No TOML dependency.

function stripComment(line) {
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (c === "\\" && quote === '"') { i++; continue; }
      if (c === quote) quote = null;
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (c === "#") {
      return line.slice(0, i);
    }
  }
  return line;
}

function unquote(raw) {
  let v = raw.trim();
  if (v.length >= 6 && (v.startsWith('"""') || v.startsWith("'''"))) {
    v = v.slice(3, v.endsWith(v.slice(0, 3)) ? -3 : undefined);
    return v.trim();
  }
  if (v.length >= 2 && ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'")))) {
    v = v.slice(1, -1);
  }
  return v.trim();
}

/**
 * @param {string} text
 * @returns {{ currencies: {code: string, issuer: string}[], orgName: string | null, looksLikeToml: boolean }}
 */
export function parseStellarToml(text) {
  const src = String(text || "").replace(/^\uFEFF/, "");
  const currencies = [];
  let orgName = null;
  let section = "";
  let current = null;
  let sawTomlSyntax = false;
  let sawHtml = /^\s*<(!doctype|html|\?xml)/i.test(src);

  const flush = () => {
    if (current && current.code) {
      currencies.push({ code: current.code, issuer: current.issuer || "" });
    }
    current = null;
  };

  for (const rawLine of src.split(/\r?\n/)) {
    const line = stripComment(rawLine).trim();
    if (!line) continue;
    if (/^\[\[\s*[A-Za-z0-9_.-]+\s*\]\]$/.test(line)) {
      flush();
      section = line.replace(/[\[\]\s]/g, "").toUpperCase();
      sawTomlSyntax = true;
      if (section === "CURRENCIES") current = {};
      continue;
    }
    if (/^\[\s*[A-Za-z0-9_.-]+\s*\]$/.test(line)) {
      flush();
      section = line.replace(/[\[\]\s]/g, "").toUpperCase();
      sawTomlSyntax = true;
      continue;
    }
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    if (!/^[A-Za-z0-9_.-]+$/.test(key) && !/^"[^"]+"$/.test(key)) continue;
    sawTomlSyntax = true;
    const value = unquote(line.slice(eq + 1));
    const k = key.toUpperCase();
    if (section === "CURRENCIES" && current) {
      if (k === "CODE") current.code = value;
      else if (k === "ISSUER") current.issuer = value;
    } else if (section === "DOCUMENTATION" && k === "ORG_NAME" && orgName === null) {
      orgName = value || null;
    }
  }
  flush();

  return { currencies, orgName, looksLikeToml: sawTomlSyntax && !sawHtml };
}
