// A small, dependency-free glob matcher (repo-relative POSIX paths). Supports `**` (any number of path segments), `*` and `?` (within one segment), `{a,b}` alternation and
// `[...]` classes. A pattern ending in `/` matches everything beneath that directory.

const cache = new Map();

function escape(ch) {
  return /[.+^$()|\\]/.test(ch) ? `\\${ch}` : ch;
}

/** Convert a glob to an anchored regular expression. */
export function globToRegExp(glob) {
  let g = glob.replace(/^\.\//, "");
  if (g.endsWith("/")) g += "**";
  let re = "";
  for (let i = 0; i < g.length; i++) {
    const ch = g[i];
    if (ch === "*") {
      if (g[i + 1] === "*") {
        const atStart = i === 0 || g[i - 1] === "/";
        const atEnd = i + 2 === g.length || g[i + 2] === "/";
        if (atStart && atEnd) {
          // `**/` matches zero or more whole segments; a trailing `**` matches the rest of the path.
          if (i + 2 === g.length) re += ".*";
          else {
            re += "(?:.*/)?";
            i += 1; // skip the slash after **
          }
          i += 1;
          continue;
        }
        re += "[^/]*";
        i += 1;
        continue;
      }
      re += "[^/]*";
    } else if (ch === "?") re += "[^/]";
    else if (ch === "{") {
      const end = g.indexOf("}", i);
      if (end === -1) re += "\\{";
      else {
        const alts = g.slice(i + 1, end).split(",");
        re += `(?:${alts.map((a) => globToRegExp(a).source.slice(1, -1)).join("|")})`;
        i = end;
      }
    } else if (ch === "[") {
      const end = g.indexOf("]", i);
      if (end === -1) re += "\\[";
      else {
        re += g.slice(i, end + 1).replace(/^\[!/, "[^");
        i = end;
      }
    } else re += escape(ch);
  }
  return new RegExp(`^${re}$`);
}

/** True when the repo-relative path matches the glob. */
export function matchGlob(glob, file) {
  let re = cache.get(glob);
  if (!re) {
    re = globToRegExp(glob);
    cache.set(glob, re);
  }
  return re.test(file.replace(/\\/g, "/").replace(/^\.\//, ""));
}

export function matchAny(globs, file) {
  return globs.some((g) => matchGlob(g, file));
}
