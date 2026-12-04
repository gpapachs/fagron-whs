// Code 128 (1D) χωρίς βιβλιοθήκη: σύνολο B για κείμενο, με εναλλαγή σε σύνολο C για μεγάλες
// σειρές ψηφίων (π.χ. 3PL-000001 -> «3PL-» σε B, «000001» σε C — πιο κοντό, άρα φαρδύτερες μπάρες).
// Επιστρέφει τα πλάτη (σε modules) εναλλάξ μπάρα / κενό, ξεκινώντας από μπάρα, χωρίς τα περιθώρια.

const P =
  "212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112".split(
    " "
  );
export const CODE128_PATTERNS = P;

const START_B = 104;
const START_C = 105;
const CODE_B = 100; // από C σε B
const CODE_C = 99; // από B σε C
const STOP = 106;

/** Μόνο εκτυπώσιμοι ASCII χαρακτήρες (32–126) κωδικοποιούνται. */
export const code128Ok = (s: string) => s.length > 0 && /^[\x20-\x7E]+$/.test(s);

/** Οι τιμές (symbols) του barcode, με checksum και stop. */
export function code128Values(text: string): number[] {
  if (!code128Ok(text)) throw new Error(`Code 128: μη έγκυροι χαρακτήρες στο «${text}»`);
  const vals: number[] = [];
  let set: "B" | "C" | null = null;
  let i = 0;
  const digitsAt = (k: number) => {
    let n = 0;
    while (k + n < text.length && text[k + n] >= "0" && text[k + n] <= "9") n++;
    return n;
  };
  while (i < text.length) {
    const d = digitsAt(i);
    // σύνολο C όταν συμφέρει: ≥4 ψηφία στην αρχή/τέλος ή ≥6 στη μέση· ζυγός αριθμός ψηφίων
    const atStart = i === 0;
    const atEnd = i + d === text.length;
    const worth = (atStart && atEnd && d >= 2 && d % 2 === 0) || ((atStart || atEnd) && d >= 4) || d >= 6;
    if (set !== "C" && worth) {
      let n = d - (d % 2);
      // περιττός αριθμός ψηφίων στο τέλος: το πρώτο ψηφίο πάει σε B
      if (d % 2 === 1 && !atStart) {
        if (set === null) {
          vals.push(START_B);
          set = "B";
        }
        vals.push(text.charCodeAt(i) - 32);
        i++;
        n = d - 1;
      }
      vals.push(set === null ? START_C : CODE_C);
      set = "C";
      for (let k = 0; k < n; k += 2) vals.push(Number(text.slice(i + k, i + k + 2)));
      i += n;
      continue;
    }
    if (set !== "B") {
      vals.push(set === null ? START_B : CODE_B);
      set = "B";
    }
    vals.push(text.charCodeAt(i) - 32);
    i++;
  }
  let sum = vals[0];
  for (let k = 1; k < vals.length; k++) sum += vals[k] * k;
  vals.push(sum % 103, STOP);
  return vals;
}

/** Πλάτη modules: μπάρα, κενό, μπάρα, … (το stop τελειώνει με μπάρα). */
export function code128Modules(text: string): number[] {
  return code128Values(text).flatMap((v) => P[v].split("").map(Number));
}

/** Συνολικό πλάτος σε modules (χωρίς τα περιθώρια). */
export const modulesWidth = (m: number[]) => m.reduce((a, b) => a + b, 0);
