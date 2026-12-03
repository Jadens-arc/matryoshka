// SPDX-License-Identifier: GPL-3.0-only
// Plain text to Speak's phonemes (#1553, D-1512), in the editor only: the FM-1 stores and plays the phonemes. A word in
// EXCEPTIONS is taken as written there; any other goes through letter-to-sound rules after the Naval Research Laboratory
// set (Elovitz, Johnson, McHugh and Shore, "Automatic translation of English text to phonetics by means of
// letter-to-sound rules", NRL Report 7948, 1976; a US government work), then gets one stressed vowel by rule. Punctuation:
// , ; : a short pause, . ! ? a sentence end, | the next phrase. Digits are read one by one.
//
// A rule is `left[match]right=PHONEMES`: where `match` stands in the word and the letters around it fit `left` and
// `right`, it becomes PHONEMES and the scan goes on after it. The rules of a letter are tried in order, the first that
// fits wins. Context symbols: ' ' not a letter (the word's edge), '#' one or more vowels, ':' none or more consonants, '^'
// one consonant, '.' one voiced consonant, '+' a front vowel (E I Y), '%' a suffix (ER E ES ED ING ELY), '&' a sibilant
// (S C G Z X J CH SH), '@' a consonant after which U is UW (T S R D L Z N J TH CH SH).
import { K, PHONEMES } from './speak';

const RULES = `
 [A] =AX| [ARE] =AA R| [AR]O=AX R|[AR]#=EH R| ^[AS]#=EY S|[A]WA=AX|[AW]=AO| :[ANY]=EH N IY|[A]^+#=EY|#:[ALLY]=AX L IY| [AL]#=AX L|[AGAIN]=AX G EH N|#:[AG]E=IH JH|[A]^+:#=AE| :[A]^+ =EY|[A]^%=EY| [ARR]=AX R|[ARR]=AE R| :[AR] =AA R|[AR] =ER|[AR]=AA R|[AIR]=EH R|[AI]=EY|[AY]=EY|[AU]=AO|#:[AL] =AX L|#:[ALS] =AX L Z|[ALK]=AO K|[AL]^=AO L| :[ABLE]=EY B AX L|[ABLE]=AX B AX L|[ANG]+=EY N JH|[A]=AE
 [BE]^#=B IH|[BEING]=B IY IH NG| [BOTH] =B OW TH| [BUS]#=B IH Z|[BUIL]=B IH L|[B]=B
 [CH]^=K|^E[CH]=K|[CH]=CH| S[CI]#=S AY|[CI]A=SH|[CI]O=SH|[CI]EN=SH|[C]+=S|[CK]=K|[COM]%=K AH M|[C]=K
#:[DED] =D IH D|.E[D] =D|#^:E[D] =T| [DE]^#=D IH| [DO] =D UW| [DOES]=D AH Z| [DOING]=D UW IH NG| [DOW]=D AW|[DU]A=JH UW|[D]=D
#:[E] =| ^:[E] =| :[E] =IY|#[ED] =D|#:[E]D =|[EV]ER=EH V|[E]^%=IY|[ERI]#=IY R IY|[ERI]=EH R IH|#:[ER]#=ER|[ER]#=EH R|[ER]=ER| [EVEN]=IY V EH N|#:[E]W=|@[EW]=UW|[EW]=Y UW|[E]O=IY|#:&[ES] =IH Z|#:[E]S =|#:[ELY] =L IY|#:[EMENT]=M EH N T|[EFUL]=F UH L|[EE]=IY|[EARN]=ER N| [EAR]^=ER|[EAD]=EH D|#:[EA] =IY AX|[EA]SU=EH|[EA]=IY|[EIGH]=EY|[EI]=IY| [EYE]=AY|[EY]=IY|[EU]=Y UW|[E]=EH
[FUL]=F UH L|[F]=F
[GIV]=G IH V| [G]I^=G|[GE]T=G EH|SU[GGES]=G JH EH S|[GG]=G| B#[G]=G|[G]+=JH|[GREAT]=G R EY T|#[GH]=|[G]=G
 [HAV]=HH AE V| [HERE]=HH IY R| [HOUR]=AW ER|[HOW]=HH AW|[H]#=HH|[H]=
 [IN]=IH N| [I] =AY|[IN]D=AY N|[IER]=IY ER|#:R[IED] =IY D|[IED] =AY D|[IEN]=IY EH N|[IE]T=AY EH| :[I]%=AY|[I]%=IY|[IE]=IY|[I]^+:#=IH|[IR]#=AY R|[IZ]%=AY Z|[IS]%=AY Z|[I]D%=AY|+^[I]^+=IH|[I]T%=AY|#^:[I]^+=IH|[I]^+=AY|[IR]=ER|[IGH]=AY|[ILD]=AY L D|[IGN] =AY N|[IGN]^=AY N|[IGN]%=AY N|[IQUE]=IY K|[I]=IH
[J]=JH
 [K]N=|[K]=K
[LO]C#=L OW|L[L]=|#^:[L]%=AX L|[LEAD]=L IY D|[L]=L
[MOV]=M UW V|[M]=M
E[NG]+=N JH|[NG]R=NG G|[NG]#=NG G|[NGL]%=NG G AX L|[NG]=NG|[NK]=NG K| [NOW] =N AW|[N]=N
[OF] =AX V|[OROUGH]=ER OW|#:[OR] =ER|#:[ORS] =ER Z|[OR]=AO R| [ONE]=W AH N|[OW]=OW| [OVER]=OW V ER|[OV]=AH V|[O]^%=OW|[O]^EN=OW|[O]^I#=OW|[OL]D=OW L|[OUGHT]=AO T|[OUGH]=AH F| [OU]=AW|H[OU]S#=AW|[OUS]=AX S|[OUR]=AO R|[OULD]=UH D|^[OU]^L=AH|[OUP]=UW P|[OU]=AW|[OY]=OY|[OING]=OW IH NG|[OI]=OY|[OOR]=AO R|[OOK]=UH K|[OOD]=UH D|[OO]=UW|[O]E=OW|[O] =OW|[OA]=OW| [ONLY]=OW N L IY| [ONCE]=W AH N S|[ON'T]=OW N T|C[O]N=AA|[O]NG=AO| :^[O]N=AH|I[ON]=AX N|#:[ON] =AX N|#^[ON]=AX N|[O]ST =OW|[OF]^=AO F|[OTHER]=AH DH ER|[OSS] =AO S|#^:[OM]=AH M|[O]=AA
[PH]=F|[PEOP]=P IY P|[POW]=P AW|[PUT] =P UH T|[P]=P
[QUAR]=K W AO R|[QU]=K W|[Q]=K
 [RE]^#=R IY|[R]=R
[SH]=SH|#[SION]=ZH AX N|[SOME]=S AH M|#[SUR]#=ZH ER|[SUR]#=SH ER|#[SU]#=ZH UW|#[SSU]#=SH UW|#[SED] =Z D|#[S]#=Z|[SAID]=S EH D|^[SION]=SH AX N|[S]S=|.[S] =Z|#:.E[S] =Z|#^:##[S] =Z|#^:#[S] =S|U[S] =S| :#[S] =Z| [SCH]=S K|[S]C+=|#[SM]=Z M|#[SN]'=Z AX N|[S]=S
 [THE] =DH AX|[TO] =T UW|[THAT] =DH AE T| [THIS] =DH IH S| [THEY]=DH EY| [THERE]=DH EH R|[THER]=DH ER|[THEIR]=DH EH R| [THAN] =DH AE N| [THEM] =DH EH M|[THESE] =DH IY Z| [THEN]=DH EH N|[THROUGH]=TH R UW|[THOSE]=DH OW Z|[THOUGH] =DH OW| [THUS]=DH AH S|[TH]=TH|#:[TED] =T IH D|S[TI]#N=CH|[TI]O=SH|[TI]A=SH|[TIEN]=SH AX N|[TUR]#=CH ER|[TU]A=CH UW| [TWO]=T UW|[T]=T
 [UN]I=Y UW N| [UN]=AH N| [UPON]=AX P AO N|@[UR]#=UH R|[UR]#=Y UH R|[UR]=ER|[U]^ =AH|[U]^^=AH|[UY]=AY| G[U]#=|G[U]%=|G[U]#=W|#N[U]=Y UW|@[U]=UW|[U]=Y UW
[VIEW]=V Y UW|[V]=V
 [WERE]=W ER|[WA]S=W AA|[WA]T=W AA|[WHERE]=W EH R|[WHAT]=W AA T|[WHOL]=HH OW L|[WHO]=HH UW|[WH]=W|[WAR]=W AO R|[WOR]^=W ER|[WR]=R|[W]=W
[X]=K S
[YOUNG]=Y AH NG| [YOU]=Y UW| [YES]=Y EH S| [Y]=Y|#^:[Y] =IY|#^:[Y]I=IY| :[Y] =AY| :[Y]#=AY| :[Y]^+:#=IH| :[Y]^#=AY|[Y]=IH
[Z]=Z`;

interface Rule { left: string; match: string; right: string; out: string[] }
/** the rules by the first letter of what they match */
const BY_LETTER = new Map<string, Rule[]>();
for (const line of RULES.split('\n')) for (const r of line.split('|')) {
  const m = /^(.*)\[(.+)\](.*)=(.*)$/.exec(r);
  if (!m) continue;
  const rule = { left: m[1], match: m[2], right: m[3], out: m[4].split(' ').filter(Boolean) };
  BY_LETTER.set(rule.match[0], [...(BY_LETTER.get(rule.match[0]) ?? []), rule]);
}

const isLetter = (c: string | undefined): boolean => !!c && c >= 'A' && c <= 'Z';
const isVowel = (c: string | undefined): boolean => !!c && 'AEIOUY'.includes(c);
const isCons = (c: string | undefined): boolean => isLetter(c) && !isVowel(c);
const SUFFIXES = ['ING', 'ELY', 'ER', 'ES', 'ED', 'E'];

/** does `p` (read from its end) fit the text leftward from t[i]? */
function fitsLeft(p: string, pi: number, t: string, i: number): boolean {
  if (pi < 0) return true;
  const c = p[pi], on = (ok: boolean, n = 1): boolean => ok && fitsLeft(p, pi - 1, t, i - n);
  switch (c) {
    case ' ': return on(!isLetter(t[i]));
    case '#': for (let j = i; isVowel(t[j]); j--) if (fitsLeft(p, pi - 1, t, j - 1)) return true; return false;
    case ':': for (let j = i; ; j--) { if (fitsLeft(p, pi - 1, t, j)) return true; if (!isCons(t[j])) return false; }
    case '^': return on(isCons(t[i]));
    case '.': return on(!!t[i] && 'BDVGJLMNRWZ'.includes(t[i]));
    case '+': return on(!!t[i] && 'EIY'.includes(t[i]));
    case '&': return on(!!t[i] && 'SCGZXJ'.includes(t[i])) || on(t[i] === 'H' && !!t[i - 1] && 'CS'.includes(t[i - 1]), 2);
    case '@': return on(!!t[i] && 'TSRDLZNJ'.includes(t[i])) || on(t[i] === 'H' && !!t[i - 1] && 'TCS'.includes(t[i - 1]), 2);
    default: return on(t[i] === c);
  }
}
/** does `p` (from pi on) fit the text rightward from t[i]? */
function fitsRight(p: string, pi: number, t: string, i: number): boolean {
  if (pi >= p.length) return true;
  const c = p[pi], on = (ok: boolean, n = 1): boolean => ok && fitsRight(p, pi + 1, t, i + n);
  switch (c) {
    case ' ': return on(!isLetter(t[i]));
    case '#': for (let j = i; isVowel(t[j]); j++) if (fitsRight(p, pi + 1, t, j + 1)) return true; return false;
    case ':': for (let j = i; ; j++) { if (fitsRight(p, pi + 1, t, j)) return true; if (!isCons(t[j])) return false; }
    case '^': return on(isCons(t[i]));
    case '.': return on(!!t[i] && 'BDVGJLMNRWZ'.includes(t[i]));
    case '+': return on(!!t[i] && 'EIY'.includes(t[i]));
    case '%': return SUFFIXES.some((s) => t.startsWith(s, i) && fitsRight(p, pi + 1, t, i + s.length));
    default: return on(t[i] === c);
  }
}

/** a word (capitals, apostrophes) by the rules: its phoneme names, AX for the neutral vowel; a consonant written twice
 *  (happy, little) is said once */
function byRules(word: string): string[] {
  const t = ` ${word} `, out: string[] = [];
  for (let i = 1; i < t.length - 1;) {
    const rule = (BY_LETTER.get(t[i]) ?? []).find((r) => t.startsWith(r.match, i) && fitsLeft(r.left, r.left.length - 1, t, i - 1) && fitsRight(r.right, 0, t, i + r.match.length));
    if (!rule) { i++; continue; }   // (an apostrophe or a letter no rule has)
    for (const n of rule.out) if (n !== out[out.length - 1] || isVowelName(n)) out.push(n);
    i += rule.match.length;
  }
  return out;
}

/** words whose rules or stress go wrong often enough to list, as the CMU Pronouncing Dictionary writes them */
const EXCEPTIONS: Record<string, string> = {
  hello: 'HH AH0 L OW1', matryoshka: 'M AE1 T R IY0 OW1 SH K AH0', speak: 'S P IY1 K', speech: 'S P IY1 CH',
  synth: 'S IH1 N TH', synthesizer: 'S IH1 N TH AH0 S AY2 Z ER0', music: 'M Y UW1 Z IH0 K', computer: 'K AH0 M P Y UW1 T ER0',
  says: 'S EH1 Z', been: 'B IH1 N', there: 'DH EH1 R', where: 'W EH1 R', who: 'HH UW1', what: 'W AH1 T', two: 'T UW1',
  four: 'F AO1 R', eight: 'EY1 T', nine: 'N AY1 N', zero: 'Z IH1 R OW0', robot: 'R OW1 B AA0 T', voice: 'V OY1 S',
  people: 'P IY1 P AH0 L', water: 'W AO1 T ER0', give: 'G IH1 V', live: 'L IH1 V', love: 'L AH1 V', come: 'K AH1 M',
  some: 'S AH1 M', done: 'D AH1 N', gone: 'G AO1 N', have: 'HH AE1 V', move: 'M UW1 V', friend: 'F R EH1 N D',
  goodbye: 'G UH0 D B AY1', okay: 'OW2 K EY1', yes: 'Y EH1 S', no: 'N OW1', please: 'P L IY1 Z', thanks: 'TH AE1 NG K S',
  brown: 'B R AW1 N', town: 'T AW1 N', crown: 'K R AW1 N', clown: 'K L AW1 N', cow: 'K AW1', alive: 'AH0 L AY1 V',
};
/** words said without stress in a sentence */
const UNSTRESSED: Record<string, true> = Object.fromEntries(['a', 'an', 'the', 'of', 'to', 'and', 'or', 'but', 'in', 'on', 'at', 'for',
  'with', 'from', 'by', 'as', 'is', 'are', 'was', 'were', 'be', 'it', 'its', 'his', 'her', 'him', 'them', 'their', 'our', 'your', 'my',
  'me', 'we', 'he', 'she', 'they', 'that', 'than', 'can', 'could', 'would', 'should', 'will', 'shall', 'has', 'had', 'do', 'does', 'am',
  'us', 'if', 'so'].map((w) => [w, true]));
const DIGITS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];

const KIND = new Map(PHONEMES.map((p) => [p.name, p.kind]));
const isVowelName = (n: string): boolean => n === 'AX' || KIND.get(n) === K.vowel || KIND.get(n) === K.diphthong;

/** the vowel (its index among the word's vowels) that takes the stress: the first, but the second after an unstressed
 *  prefix, the one before -tion / -sion / -ic, the second last before -ity / -ical */
function stressAt(word: string, vowels: number): number {
  const w = word.toLowerCase();
  if (vowels < 2) return 0;
  if (/(tion|sion|cian|tial|cial)s?$/.test(w) || /ics?$/.test(w)) return vowels - 2;
  if (/(ity|ical|ically)$/.test(w)) return Math.max(0, vowels - 3);
  if (/^(be|de|re|pre|a)[bcdfghjklmnpqrstvwxz][aeiouy]/.test(w) && !/^(a[bcdfghjklmnpqrstvwxz]{2})/.test(w)) return 1;
  return 0;
}

/** one word as Speak's text form (vowels with their stress digits) */
function wordPhonemes(word: string): string {
  const w = word.toLowerCase();
  if (EXCEPTIONS[w]) return UNSTRESSED[w] ? EXCEPTIONS[w].replace(/[12]/g, '0') : EXCEPTIONS[w];
  const names = byRules(word.toUpperCase());
  const vowels = names.filter(isVowelName).length;
  const s = UNSTRESSED[w] ? -1 : stressAt(w, vowels);
  let k = 0;
  return names.map((n) => {
    if (!isVowelName(n)) return n;
    const stressed = k++ === s && n !== 'AX';
    return `${n === 'AX' ? 'AH' : n}${stressed ? 1 : 0}`;
  }).join(' ');
}

/** plain text as Speak's text form: words, pauses (`,`), sentence ends (`.`) and phrase breaks (`|`) */
export function textToPhonemes(text: string): string {
  const out: string[] = [];
  for (const tok of text.replace(/[’‘]/g, "'").match(/[A-Za-z']+|\d|[,;:.!?|]/g) ?? []) {
    if (/^[,;:]$/.test(tok)) out.push(',');
    else if (/^[.!?]$/.test(tok)) out.push('.');
    else if (tok === '|') out.push('|');
    else {
      const p = wordPhonemes(/^\d$/.test(tok) ? DIGITS[+tok] : tok);
      if (p) out.push(`{${p}}`);
    }
  }
  return out.join(' ');
}
