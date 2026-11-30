// Redirects follow Vercel's own compilation (@vercel/routing-utils): the
// trailing slash is optional ONLY where the source says `{/}?`, and `:name`
// / `:name(regex)` / `:name*` captures are substituted into the destination.
// Matching leniently here (as toRegExp does) would make a slash-adding rule
// such as /blog/:slug -> /blog/:slug/ loop locally while working on Vercel.
export function redirectMatcher(source) {
  let re = '';
  const names = [];
  for (let i = 0; i < source.length;) {
    const rest = source.slice(i);
    let m;
    if (rest.startsWith('{/}?')) { re += '(?:/)?'; i += 4; continue; }
    if ((m = /^:(\w+)\(((?:[^()]|\([^()]*\))*)\)/.exec(rest))) { names.push(m[1]); re += `(?<${m[1]}>${m[2]})`; i += m[0].length; continue; }
    if ((m = /^:(\w+)\*/.exec(rest))) { names.push(m[1]); re += `(?<${m[1]}>.*)`; i += m[0].length; continue; }
    if ((m = /^:(\w+)/.exec(rest))) { names.push(m[1]); re += `(?<${m[1]}>[^/]+?)`; i += m[0].length; continue; }
    re += source[i].replace(/[.+^${}()|[\]\\?*]/g, '\\$&'); i += 1;
  }
  const regex = new RegExp(`^${re}$`);
  return (pathname, dest) => {
    const m = regex.exec(pathname);
    if (!m) return null;
    return names.reduce((d, n) => d.split(`:${n}*`).join(m.groups[n] ?? '').split(`:${n}`).join(m.groups[n] ?? ''), dest);
  };
}
