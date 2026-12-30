// Missions: what the person is asked to approve must be readable in the session's terminal. Claude Code cuts or replaces
// by a notice what it can't show, and "Yes" still acts (docs/spec/missions-launch-matrix.md, "A request the terminal
// can't show"). So the launcher gives the session a PreToolUse hook that lets through only what the terminal was seen to
// show in full, and refuses the rest before anyone is asked. The hook's whole code is the string below, an argument of
// Node on the command line: no file of its own, so nothing to change after the card, and it is in the plan, the card
// and the fingerprint.

/**
 * The hook, for `node -e`. It reads the call on stdin and refuses it (`deny`, with the reason; the text itself is never
 * repeated, only code points) unless all of this holds. The limits are under what Claude Code 2.1.357 was measured to
 * show (the matrix gives the measures; proved at the limits by conformance/adverse-shown-in-full.test.ts).
 * - Characters (`chars`), in every string of the input, keys included: no three combining marks in a row, but on a letter
 *   of a script that writes its own marks (`own`: Hindi, Hebrew, Arabic, Thai…); no control character but tab and line break
 *   (CRLF included), no format, invisible, private use or unassigned character, line separator, blank braille cell nor
 *   object replacement character. Joiners between two letters of a script that needs them (`join`: Persian…), what makes
 *   up an emoji (`emoji`) and no-break spaces are ordinary text.
 * - Size (`size`): 400 lines, 80,000 characters, 1,900 a line, 10,000 in all for the lines of more than 500 (Claude Code
 *   counts long lines apart). A tab or a joiner counts for ten.
 * - What asks in one block (a command, a search, an address, a subagent's description) takes no more rows than the window
 *   has left (`fit`): Claude Code gives the hook its COLUMNS and LINES; 120 x 30 without them; under 40 columns every request is refused. At
 *   most 10,000 characters for a command, 1,900 for its description, for the others and for a workflow's arguments, which
 *   are shown as one line of JSON. An emoji counts for two columns for each of its characters, a
 *   mark for one: Claude Code and terminals don't agree on them.
 * - The file a Write, an Edit or a NotebookEdit changes, or a workflow's script comes from (`read`): a regular file of at most 2 MB,
 *   UTF-8 or UTF-16 with its mark, in the worktree the session (or its subagent) works in or the session's plans folder,
 *   links resolved, its path of 150 columns at most (cut beyond 160). Its text is held to the same rules: all of it when replaced, the lines around an edit, the notebook's
 *   cell. The text to replace must be there once, exactly: Claude Code also accepts a near match, and says it doesn't show
 *   every place of a change made in several.
 * A subagent's instructions and a skill's arguments are never shown (the card says so): characters only.
 * It only reads. Anything unexpected refuses too: exit code 2 is Claude Code's "block". What it can't cover: a hook that
 * doesn't start or doesn't answer in time lets the request through to the person, as without it; a file changed between
 * its reading and Claude Code's.
 * Plain ASCII, no `$`, no double quote: nothing a settings file or a command line would read as its own.
 */
export const CLAUDE_SHOWN_HOOK = String.raw`
const stop=()=>{console.error('Hameau could not check this request: refused.');process.exit(2)};
process.on('uncaughtException',stop);
setTimeout(stop,30000).unref();
const fs=require('fs/promises'),P=require('path'),E=process.env;
const no=r=>{throw {no:r}};
const S='Arab Hebr Syrc Thaa Nkoo Deva Beng Guru Gujr Orya Taml Telu Knda Mlym Sinh Thai Laoo Tibt Mymr Khmr Mong'.split(' ');
const all=f=>new RegExp(S.map(f).join('|'),'gv');
const own=all(s=>'[\\p{L}&&\\p{scx='+s+'}][[\\p{M}&&\\p{scx='+s+'}]--[\\p{DI}\\u0300-\\u036f]]{1,3}(?!\\p{M})');
const join=all(s=>'(?<=[[\\p{L}\\p{M}]&&\\p{scx='+s+'}])[\\u200c\\u200d](?=[\\p{L}&&\\p{scx='+s+'}])');
const emoji=/\p{RGI_Emoji}|\p{ExtPict}\ufe0f?\p{EMod}?(?:\u200d\p{ExtPict}\ufe0f?\p{EMod}?)*/gv;
const bad=/\p{M}{3}|[[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}\p{DI}\u2800\ufffc]--[\t\n]]/v;
const lf=s=>s.replace(/\r\n/g,'\n');
const chars=(s,w)=>{
  if(s.length>200000)no(w+' is longer than 200000 characters.');
  const m=bad.exec(lf(s).replace(emoji,'e').replace(join,'').replace(own,'x'));
  if(m)no(w+' holds '+[...m[0]].map(c=>'U+'+c.codePointAt(0).toString(16).toUpperCase().padStart(4,'0')).join(' ')+'. Write it without stacked combining marks, control, invisible or private use characters; if they are in the file already, leave that part to the person.');
};
const wide=s=>s.replace(/[\t\u200c\u200d]/g,'..........');
const size=(s,w,max=80000)=>{
  const l=wide(lf(s)).replace(/\n(?![^])/,'').split('\n'),n=l.map(x=>x.length),sum=a=>a.reduce((x,y)=>x+y,0);
  if(l.length>400)no(w+' has '+l.length+' lines, 400 at most. Work in several smaller parts.');
  if(Math.max(...n)>1900)no(w+' has a line longer than 1900 characters. Cut it into shorter lines, or leave it to the person.');
  if(sum(n)>max||sum(n.filter(x=>x>500))>10000)no(w+' is too long. Work in several smaller parts.');
};
const text=(s,w)=>{size(s,w);chars(s,w)};
const W=+E.COLUMNS||120,H=+E.LINES||30;
const col=s=>{let n=0;for(const u of s)n+=u<'\u1100'||u>'\u1dff'&&u<'\u2300'||u>'\u24ff'&&u<'\u2600'?1:2;return n};
const flat=s=>wide(lf(s).replace(emoji,x=>'\u4e00'.repeat([...x.replace(/[\ufe0f\u200d]/g,'')].length)));
const rows=(s,w)=>{
  let n=0;
  for(const l of flat(s).split('\n')){
    let c=0;n++;
    for(const x of l.split(/(?<= )/)){
      const k=col(x);
      if(c&&c+k>w){n++;c=0}
      c+=k;while(c>w){n++;c-=w}
    }
  }
  return n;
};
const fit=(a,room,w,max)=>{
  size(a.join('\n'),'it',max);
  const n=a.reduce((x,s)=>x+rows(s,W-w),0);
  if(n>room)no('it takes '+n+' rows and a window of '+W+' x '+H+' has room for '+Math.max(room,0)+'. Make it shorter or split it (a long script: write it to a file, then run it), or ask the person to enlarge the window.');
};
const gone=e=>{if(e.code!=='ENOENT')throw e;return null};
const real=async p=>{
  const f=await fs.realpath(p).catch(gone);
  if(f)return f;
  if(await fs.lstat(p).catch(gone))throw 0;
  return P.join(await real(P.dirname(p)),P.basename(p));
};
const top=async d=>{for(let x=d;;x=P.dirname(x)){if(await fs.stat(P.join(x,'.git')).catch(gone))return x;if(x===P.dirname(x))return d}};
const read=async(p,c)=>{
  if(process.platform==='win32'?!/^[a-z]:[\\/]/i.test(p)||p.includes(':',2):!P.isAbsolute(p))no('its path is not a plain path on a drive.');
  const f=await real(p);
  for(const [d,x] of [[c.cwd,p],[await real(c.cwd),f]]){
    const y=P.relative(d,x);
    if(col(flat(/^\.\.[\\/]/.test(y)?x:y))>150)no('its path is longer than 150 characters. Use a shorter one, or leave it to the person.');
  }
  let mine=false;
  for(const d of [await top(c.cwd),E.CLAUDE_PROJECT_DIR,P.join(E.CLAUDE_CONFIG_DIR||P.join(require('os').homedir(),'.claude'),'plans')])if(d){
    const x=P.relative(await real(d),f);
    mine||=x&&x!=='..'&&!/^\.\.[\\/]/.test(x)&&!P.isAbsolute(x);
  }
  if(!mine)no('the file is outside the folder this session works in, or a link leads out of it. Work on files of that folder.');
  const st=await fs.stat(f).catch(gone);
  if(!st)return null;
  if(!st.isFile()||st.size>2000000)no('the file is not a regular file of 2 MB at most. Leave it to the person.');
  const b=await fs.readFile(f);
  try{return new TextDecoder(b[0]===255&&b[1]===254?'utf-16le':'utf-8',{fatal:true}).decode(b)}catch{no('the file is not UTF-8 text. Leave it to the person.')}
};
const edit=(o,i)=>{
  o=lf(o);const a=lf(i.old_string),b=lf(i.new_string),at=o.indexOf(a);
  if(at<0)no('old_string is not in the file exactly as written. Read the file again and copy it.');
  if(o.indexOf(a,at+1)>=0)no('old_string is in several places of the file. Make one edit for each place, with more of the lines around it, without replace_all.');
  const k=s=>s.split('\n').length-1,n=k(o.slice(0,at)),near=(s,t)=>s.split('\n').slice(Math.max(0,n-5),n+k(t)+6).join('\n');
  text(near(o,a),'the part of the file it changes');
  text(near(o.slice(0,at)+b+o.slice(at+a.length),b),'the part of the file it changes, once changed,');
};
const cell=(o,i)=>{
  let l;try{l=JSON.parse(o).cells}catch{}
  if(!Array.isArray(l))no('the notebook can not be read.');
  if(i.edit_mode==='insert')return;
  const x=l.find(y=>y.id&&y.id===i.cell_id)||l.find((y,j)=>'cell-'+j===i.cell_id);
  if(!x)no('the notebook has no such cell.');
  text([].concat(x.source).join(''),'the cell it changes');
};
const values=v=>typeof v==='string'?[v]:v&&typeof v==='object'?Object.values(v).flatMap(values):[];
const keys=v=>v&&typeof v==='object'?Object.entries(v).flatMap(([k,x])=>[k,...keys(x)]):[];
const check=async c=>{
  const i=c.tool_input,t=c.tool_name;
  if(!i||typeof i!=='object')throw 0;
  if(W<40)no('the window is less than 40 columns wide. Ask the person to enlarge it.');
  for(const s of [...keys(i),...values(i)])chars(s,'it');
  const old=async(p,f)=>{const o=await read(p,c);if(o!==null)f(o);return o};
  const whole=o=>text(o,'the file it replaces');
  if(t==='Write'){text(i.content,'it');await old(i.file_path,whole)}
  else if(t==='Edit'){
    text(i.new_string,'it');
    if(await old(i.file_path,o=>i.old_string?edit(o,i):whole(o))===null&&i.old_string)no('there is no such file.');
  }else if(t==='NotebookEdit'){
    text(i.new_source||'','it');
    if(await old(i.notebook_path,o=>cell(o,i))===null)no('there is no such notebook.');
  }else if(t==='Workflow'){
    if(i.name)no('a workflow given by its name does not show its script. Give the script.');
    if(i.script&&i.scriptPath)no('it gives a script and the path of another. Give one of them.');
    if(i.args){const a=JSON.stringify(i.args);size(a,'its args',1900);text(typeof i.args==='string'?i.args:a,'its args')}
    if(i.scriptPath&&await old(P.resolve(c.cwd,i.scriptPath),o=>text(o,'its script'))===null)no('there is no such script.');
    text(i.script||'','it');
  }else if(['Bash','PowerShell','Monitor'].includes(t)){size(i.description||'','its description',1900);fit(values(i),H-15,8,10000)}
  else fit([values({...i,[{Agent:'prompt',Task:'prompt',Skill:'args'}[t]]:0}).join(' ')],H-20,14,1900);
};
let t='';
process.stdin.setEncoding('utf8').on('data',d=>t+=d).on('end',()=>new Promise(r=>r(check(JSON.parse(t)))).catch(e=>{
  if(!e||!e.no)return stop();
  process.stdout.write(JSON.stringify({hookSpecificOutput:{hookEventName:'PreToolUse',permissionDecision:'deny',permissionDecisionReason:'Refused by Hameau, the person was not asked: the terminal could not show this request faithfully, '+e.no}}));
}));
`.trim();

/** Seconds given to the hook; past it, Claude Code goes on without its answer (the request then asks the person). */
export const CLAUDE_SHOWN_TIMEOUT = 60;
