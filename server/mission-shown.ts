// Missions: what the person is asked to approve must be readable in the session's terminal. Claude Code replaces a
// command it can't show in full by a notice, and "Yes" still runs it (docs/spec/missions-launch-matrix.md, "A request
// the terminal can't show"). So the launcher gives the session a PreToolUse hook that refuses such a request before
// anyone is asked. The hook's whole code is the string below, an argument of Node on the command line: no file of its
// own, so nothing to change after the card, and it is in the plan, the card and the fingerprint.

/**
 * The hook, for `node -e`. It reads the call on stdin, looks at every string of the tool's input (keys included) and
 * - refuses it (`deny`, with the reason; the text itself is never repeated, only code points) when one holds
 *   - three combining marks or more in a row. Two are ordinary (Vietnamese decomposed); a letter of a script that writes
 *     its own marks may carry three of that script's (`own`: Hindi, Hebrew, Arabic, Thai…);
 *   - a character the terminal doesn't show as itself: control characters (but tab and line break, CRLF included),
 *     format and other invisible characters, line separators, the blank braille cell. Not refused: a joiner between two
 *     letters of a script that needs it (`join`: Persian…), what makes up an emoji (`emoji`), no-break spaces;
 *   - a line longer than Claude Code shows: 4,096 UTF-16 units, a tab or a named character counted for ten. Not
 *     counted: a subagent's instructions and a skill's arguments, which the request never shows (the card says so);
 * - says nothing otherwise: the request goes on, and asks the person.
 * Anything unexpected refuses too: exit code 2 is Claude Code's "block". What it can't cover: a hook that doesn't start
 * or doesn't answer in time lets the request through to the person, as without it.
 * Plain ASCII, no `$`, no double quote: nothing a settings file or a command line would read as its own.
 */
export const CLAUDE_SHOWN_HOOK = String.raw`
process.on('uncaughtException',e=>{console.error('Hameau could not check this request: refused.');process.exit(2)});
const S='Arab Hebr Syrc Thaa Nkoo Deva Beng Guru Gujr Orya Taml Telu Knda Mlym Sinh Thai Laoo Tibt Mymr Khmr Mong'.split(' ');
const all=f=>new RegExp(S.map(f).join('|'),'gv');
const own=all(s=>'[\\p{L}&&\\p{scx='+s+'}][[\\p{M}&&\\p{scx='+s+'}]--[\\p{DI}\\u0300-\\u036f]]{1,3}(?!\\p{M})');
const join=all(s=>'(?<=[[\\p{L}\\p{M}]&&\\p{scx='+s+'}])[\\u200c\\u200d](?=[\\p{L}&&\\p{scx='+s+'}])');
const emoji=/\p{RGI_Emoji}|\p{ExtPict}[\ufe0e\ufe0f]?\p{EMod}?(?:\u200d\p{ExtPict}\ufe0f?\p{EMod}?)*/gv;
const bad=/\p{M}{3}|[[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{DI}\u2800]--[\t\n]]/v;
const long=s=>s.split('\n').some(l=>l.replace(/[\t\u200c\u200d\p{Cn}]/gu,'..........').length>4096);
const look=(v,unseen)=>{
  if(typeof v==='string'){
    const s=v.replace(/\r\n/g,'\n');
    const m=bad.exec(s.replace(emoji,'e').replace(join,'').replace(own,'x'));
    if(m)return 'it holds '+[...m[0]].map(c=>'U+'+c.codePointAt(0).toString(16).toUpperCase().padStart(4,'0')).join(' ')+'. Write it again without stacked combining marks, control or invisible characters.';
    return !unseen&&long(s)?'it has a line longer than 4096 characters. Cut it into shorter lines.':'';
  }
  if(v&&typeof v==='object')for(const [k,x] of Object.entries(v)){const r=look(k)||look(x,unseen);if(r)return r;}
  return '';
};
let t='';
process.stdin.setEncoding('utf8').on('data',d=>t+=d).on('end',()=>{
  const c=JSON.parse(t);
  if(!c.tool_input||typeof c.tool_input!=='object')throw 0;
  const hidden={Agent:'prompt',Task:'prompt',Skill:'args'}[c.tool_name];
  let r='';
  for(const [k,x] of Object.entries(c.tool_input))r=r||look(k)||look(x,k===hidden);
  if(r)process.stdout.write(JSON.stringify({hookSpecificOutput:{hookEventName:'PreToolUse',permissionDecision:'deny',permissionDecisionReason:'Refused by Hameau, the person was not asked: the terminal could not show this request faithfully, '+r}}));
});
`.trim();

/** Seconds given to the hook; past it, Claude Code goes on without its answer (the request then asks the person). */
export const CLAUDE_SHOWN_TIMEOUT = 60;
