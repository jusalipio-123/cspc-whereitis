// lib/reportQuality.js
// CSPC WhereITis — Lost & Found Management System
// -----------------------------------------------------------------------
// "Does this look like a real item report?" gate. Runs on the server when a
// report is created or edited (registered AND guest), BEFORE anything is
// saved, so junk like "kkkkkk" / "found what" never reaches the public
// lists or the match engine (lib/matching.js scores title and description
// words, so garbage in means noisy matches for genuine reports).
//
// Deterministic rules only, like the rest of the matcher: no AI, no network,
// every rejection has a plain-language reason the person can act on. It is
// deliberately lenient: it blocks obvious keyboard-mashing, repeats and
// "no actual item named" titles, not unusual brands or Filipino words. It
// will NOT catch every clever fake (e.g. a well-spelled but false report);
// staff moderation and claim verification still cover that.
// -----------------------------------------------------------------------

// Words that are valid English/Filipino but do not NAME an item.
const GENERIC = new Set([
  'found', 'lost', 'item', 'items', 'thing', 'things', 'something', 'stuff', 'what', 'who', 'which',
  'test', 'testing', 'tests', 'sample', 'example', 'hello', 'hey', 'hii', 'hmm', 'none', 'nothing',
  'whatever', 'random', 'misc', 'unknown', 'object', 'objects', 'report', 'reported', 'foundit',
  'lostit', 'help', 'please', 'pls', 'plss', 'anything', 'idk', 'basta', 'wala', 'ewan', 'ito', 'yan',
  'yun', 'bagay', 'gamit', 'nawala', 'nakita', 'nahanap', 'natagpuan', 'bla', 'blah', 'lorem', 'ipsum',
  'dolor', 'sit', 'amet', 'lol', 'haha', 'hahaha', 'okay', 'yes', 'nope', 'asdf', 'qwerty',
]);

// Light stop-word list (same spirit as lib/matching.js STOP_WORDS).
const STOP = new Set([
  'the', 'and', 'for', 'was', 'with', 'this', 'that', 'its', 'are', 'were', 'from', 'but', 'not', 'my',
  'our', 'you', 'your', 'his', 'her', 'their', 'will', 'would', 'can', 'could', 'has', 'have', 'had',
  'does', 'did', 'then', 'than', 'too', 'also', 'just', 'near', 'around', 'some', 'any', 'there', 'here',
  'ang', 'ng', 'sa', 'mga', 'na', 'ay', 'ko', 'mo', 'ni', 'si',
]);

// Common campus items (English / Filipino / Taglish). Singular forms; plurals
// are folded. Having ONE of these in the title is a strong "real item" signal.
const ITEM_WORDS = new Set((
  'umbrella payong wallet pitaka purse key keys susi keychain lanyard phone cellphone smartphone mobile iphone ' +
  'selpon android tablet ipad laptop macbook chromebook computer mouse keyboard monitor charger adapter cable ' +
  'cord powerbank earphone earbud airpod headphone headset speaker flashdrive usb thumbdrive harddrive disk ' +
  'camera lens calculator calcu watch relo orasan bracelet necklace ring earring glasses eyeglasses spectacles ' +
  'sunglasses salamin bag backpack handbag sling tote pouch case sleeve folder envelope notebook notepad book ' +
  'libro aklat module handout pen ballpen bolpen pencil marker highlighter eraser ruler scissors stapler tape ' +
  'compass protractor bottle tumbler flask aquaflask thermos lunchbox baunan tupperware container jug cup mug ' +
  'spoon fork utensil jacket hoodie sweater shirt tshirt polo blouse uniform pants jeans shorts skirt dress ' +
  'cap hat beanie scarf glove gloves belt tie socks shoe shoes sapatos sneaker sneakers slipper slippers ' +
  'tsinelas sandal sandals boots card id idcard identification license atm passport ticket receipt coin money ' +
  'cash purse comb brush mirror towel handkerchief tissue perfume lotion powder lipstick makeup mask facemask ' +
  'sanitizer alcohol medicine inhaler vitamins towel blanket pillow helmet raincoat poncho fan lamp flashlight ' +
  'battery batteries remote controller joystick gamepad console drone toy doll ball racket shuttlecock jersey ' +
  'guitar ukulele violin flute instrument toolbox screwdriver pliers hammer wrench apron labcoat gown lab ' +
  'goggles cane crutch wheelchair stroller rosary bible cross wristband pin badge medal trophy certificate ' +
  'diploma portfolio drawing tube planner organizer wire extension plug socket bike bicycle skateboard'
).split(/\s+/));

// A title made only of colours ("Black") still does not name an item.
const COLORS = new Set((
  'black white red blue green yellow orange pink purple violet brown gray grey silver gold beige maroon ' +
  'navy teal itim puti pula asul berde dilaw kahel rosas lila kayumanggi abo'
).split(/\s+/));

function fold(word) {
  if (ITEM_WORDS.has(word)) return word;
  if (word.endsWith('ies') && ITEM_WORDS.has(word.slice(0, -3) + 'y')) return word.slice(0, -3) + 'y';
  if (word.endsWith('es') && ITEM_WORDS.has(word.slice(0, -2))) return word.slice(0, -2);
  if (word.endsWith('s') && ITEM_WORDS.has(word.slice(0, -1))) return word.slice(0, -1);
  return word;
}
function isItemWord(word) { return ITEM_WORDS.has(fold(word)); }

// Letters only (any language), lower-cased.
function words(text) {
  return String(text || '').toLowerCase().split(/[^\p{L}]+/u).filter(Boolean);
}

const KEY_ROWS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'];
const KEY_SEQS = [];
KEY_ROWS.forEach((row) => {
  const rev = row.split('').reverse().join('');
  for (const r of [row, rev]) for (let i = 0; i + 4 <= r.length; i++) KEY_SEQS.push(r.slice(i, i + 4));
});

// Consonant+consonant letter pairs that really occur inside English / Filipino /
// Taglish words (including compounds like "backpack", "handbag", "lunchbox").
// Keyboard mashing such as "hashkahj" is full of pairs that never occur
// ("hk", "hj", "sj"), which is how it is told apart from a real word.
const ALLOWED_CC = new Set((
  'bd bl br bs bt bw cl cq cr cs ct ch ck db dg dh dl dm dp dr ds dv dw fl fr fs ft gh gl gm gn gr gs gw ' +
  'hb hc hd ht kb kf kl kn kp kr ks kw lb lc ld lf lg lk lm lp ls lt lv mb mf mg mn mp ms nb nc nd nf ng ' +
  'nj nk np ns nt nv pl pr ps pt ph pw rb rc rd rf rg rh rk rl rm rn rp rs rt rv rw sb sc sf sh sk sl sm sn ' +
  'sp sq st sw tb tc th tl tr ts tw wh wl wn wr ws xc xp xs xt zl'
).split(/\s+/));
const ALLOWED_DOUBLE = new Set(['bb', 'cc', 'dd', 'ff', 'gg', 'll', 'mm', 'nn', 'pp', 'rr', 'ss', 'tt', 'zz']);

// unusualPairs: how many consonant pairs in the word never occur in real words.
function unusualPairs(w) {
  if (!/^[a-z]+$/.test(w)) return 0;           // only judge plain a-z words
  let bad = 0;
  for (let i = 0; i + 1 < w.length; i++) {
    const a = w[i], b = w[i + 1];
    if (/[aeiouy]/.test(a) || /[aeiouy]/.test(b)) continue;
    const pair = a + b;
    if (a === b ? !ALLOWED_DOUBLE.has(pair) : !ALLOWED_CC.has(pair)) bad++;
  }
  return bad;
}

// isGibberish: true for a single word that no real item/brand/Filipino word
// would look like. Short words (1-2 letters) are never judged here.
function isGibberish(w) {
  const len = w.length;
  if (len < 3) return false;
  if (isItemWord(w)) return false;                              // a known item is never gibberish
  if (new Set(w).size === 1) return true;                       // "kkkkkk", "aaa"
  if (/(.)\1{3,}/u.test(w)) return true;                        // "hellooooo"
  if (len >= 4 && !/[aeiouy]/u.test(w)) return true;            // "bcdfg", "hjkl"
  if (/[^aeiouy]{6,}/u.test(w)) return true;                    // 6 consonants in a row
  if (KEY_SEQS.some((s) => w.includes(s))) return true;         // "asdf", "qwer", "fdsa"
  if (/(.{2,3})\1{2,}/u.test(w)) return true;                   // "jdjdjd", "abcabcabc"
  if (len >= 6 && /^(.{1,3})\1{2,}$/u.test(w)) return true;     // "hahaha", "kakaka"
  if (len >= 6 && new Set(w).size <= 2) return true;            // "ababab"
  if (len >= 6) {
    const vowels = (w.match(/[aeiouy]/gu) || []).length;
    if (vowels / len > 0.85) return true;                       // "aeiouaeiou"
  }
  if (len >= 4) {
    // Letter pairs that never occur in real words: "hashkahj", "jaskdjas", "asjdhk".
    const bad = unusualPairs(w);
    if (bad >= 2) return true;
    if (bad >= 1 && len >= 6) {
      const vowels = (w.match(/[aeiouy]/gu) || []).length;
      if (vowels / len < 0.3) return true;                      // "hashkas"
    }
  }
  return false;
}

const TITLE_EXAMPLES = 'for example "Black umbrella", "Samsung phone" or "Blue Hydro Flask bottle"';

// checkTitle: { ok, error }
function checkTitle(title) {
  const tokens = words(title);
  const meaningful = tokens.filter((t) => t.length >= 3 && !GENERIC.has(t) && !STOP.has(t));

  if (!meaningful.length || meaningful.every((t) => COLORS.has(t))) {
    return { ok: false, error: 'Please name the item itself, ' + TITLE_EXAMPLES + '.' };
  }
  // One recognised item word is enough: unknown extras are probably a brand or model.
  if (tokens.some(isItemWord)) return { ok: true, error: null };

  if (!meaningful.some((t) => !isGibberish(t))) {
    return { ok: false, error: 'That title does not look like a real item name. Please use words that describe the item, ' + TITLE_EXAMPLES + '.' };
  }
  return { ok: true, error: null };
}

// checkDescription: { ok, error }
function checkDescription(description) {
  const tokens = words(description);

  if (tokens.length < 4) {
    return { ok: false, error: 'Please describe the item in a few words (at least 4): colour, brand, size, marks or contents.' };
  }
  // Real sentences use many different letters; mashing a few keys does not.
  const letters = tokens.join('');
  if (letters.length >= 25 && new Set(letters).size <= 7) {
    return { ok: false, error: 'This description looks like random characters. Please describe the item in normal words (colour, brand, marks).' };
  }
  const real = tokens.filter((t) => t.length >= 3);
  const gibberish = real.filter(isGibberish);
  if (real.length < 3 || gibberish.length / real.length > 0.4) {
    return { ok: false, error: 'This description looks like random characters. Please describe the item in normal words (colour, brand, marks).' };
  }
  if (tokens.length >= 6 && new Set(tokens).size / tokens.length < 0.5) {
    return { ok: false, error: 'This description repeats the same words. Please add real details about the item.' };
  }
  const distinct = new Set(tokens.filter((t) => t.length >= 3 && !GENERIC.has(t) && !STOP.has(t)));
  if (distinct.size < 2) {
    return { ok: false, error: 'Please add details such as colour, brand, size or marks so the owner can recognise it.' };
  }
  return { ok: true, error: null };
}

module.exports = { checkTitle, checkDescription, isGibberish, isItemWord, words };
