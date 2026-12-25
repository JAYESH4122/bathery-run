/**
 * Invented shop names. Nothing here comes from the map data: every shop in the
 * game is fictional. Each sign pairs a made-up name with a trade, in Malayalam
 * and English, the way small-town Kerala signboards do.
 */
export const SIGN_COLS = 4;
export const SIGN_ROWS = 16;
export const SIGN_COUNT = SIGN_COLS * SIGN_ROWS;
/** The last cell of the atlas is the bus shelter board. */
export const STOP_SIGN = SIGN_COUNT - 1;

const NAMES: [string, string][] = [
  ['Ponnu', 'പൊന്നു'], ['Neelima', 'നീലിമ'], ['Kunjappan', 'കുഞ്ഞപ്പൻ'], ['Ammini', 'അമ്മിണി'], ['Thamara', 'താമര'],
  ['Mayilpeeli', 'മയിൽപീലി'], ['Kavitha', 'കവിത'], ['Anaswara', 'അനശ്വര'], ['Souparnika', 'സൗപർണിക'], ['Chembakam', 'ചെമ്പകം'],
  ['Mazhavil', 'മഴവിൽ'], ['Pournami', 'പൗർണമി'], ['Thenmala', 'തേൻമല'], ['Kurinji', 'കുറിഞ്ഞി'], ['Nila', 'നിള'],
  ['Vaishakham', 'വൈശാഖം'], ['Kingini', 'കിങ്ങിണി'], ['Malar', 'മലർ'], ['Puzhayoram', 'പുഴയോരം'], ['Harisree', 'ഹരിശ്രീ'],
  ['Appus', 'അപ്പൂസ്'], ['Mubarak', 'മുബാറക്'], ['Kunnumpuram', 'കുന്നുംപുറം'], ['Thankam', 'തങ്കം'],
];
const TRADES: [string, string][] = [
  ['Stores', 'സ്റ്റോഴ്സ്'], ['Bakery', 'ബേക്കറി'], ['Textiles', 'ടെക്സ്റ്റൈൽസ്'], ['Hardware', 'ഹാർഡ്‌വെയർ'], ['Medicals', 'മെഡിക്കൽസ്'],
  ['Tea Stall', 'ചായക്കട'], ['Hotel', 'ഹോട്ടൽ'], ['Mobiles', 'മൊബൈൽസ്'], ['Tailoring', 'ടെയ്‌ലറിംഗ്'], ['Fancy', 'ഫാൻസി'],
  ['Vegetables', 'പച്ചക്കറി'], ['Spices', 'സ്പൈസസ്'], ['Cool Bar', 'കൂൾ ബാർ'], ['Footwear', 'ഫുട്‌വെയർ'], ['Electricals', 'ഇലക്ട്രിക്കൽസ്'],
  ['Studio', 'സ്റ്റുഡിയോ'], ['Jewellery', 'ജ്വല്ലറി'], ['Auto Spares', 'ഓട്ടോ സ്പെയേഴ്സ്'], ['Furniture', 'ഫർണിച്ചർ'], ['Stationery', 'സ്റ്റേഷനറി'],
];

export interface SignText { en: string; ml: string; style: number }

/** The fixed list of signs in the atlas, in cell order. */
export function signList(): SignText[] {
  const out: SignText[] = [];
  const used = new Set<number>();
  let s = 12345;
  const next = () => (s = (Math.imul(s, 1103515245) + 12345) >>> 0) / 4294967296;
  while (out.length < SIGN_COUNT - 1) {
    const n = Math.floor(next() * NAMES.length), t = Math.floor(next() * TRADES.length);
    if (used.has(n * 100 + t)) continue;
    used.add(n * 100 + t);
    out.push({ en: `${NAMES[n][0]} ${TRADES[t][0]}`.toUpperCase(), ml: `${NAMES[n][1]} ${TRADES[t][1]}`, style: Math.floor(next() * 8) });
  }
  out.push({ en: 'BUS STOP', ml: 'ബസ് സ്റ്റോപ്പ്', style: 8 });
  return out;
}
