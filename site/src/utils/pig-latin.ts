// Pig Latin, for the transcript Easter egg (#99). No imports: the browser
// bundle and the tests (plain Node) both load this file.
//
//   A word that starts with a vowel gets "way":       "analytics" → "analyticsway"
//   Otherwise its first consonants move to the end,
//   with "ay":                                        "power" → "owerpay", "string" → "ingstray"
//   "qu" moves as one, and "y" after the first letter
//   counts as a vowel:                                "question" → "estionquay", "rhythm" → "ythmrhay"
//   A capital first letter stays first, all capitals
//   stay all capitals:                                "Tim" → "Imtay", "CEO" → "EOCAY"
// Apostrophes inside a word go along with it ("don't" → "on'tday"). Letters
// with accents are letters, and é, ø and the like are vowels ("Søren" →
// "Ørensay"). Anything that isn't a letter (numbers, punctuation, spaces) is
// left as it is.

const WORD = /\p{L}+(?:['’]\p{L}+)*/gu;
const isVowel = (c: string) => /[aeiouæøœ]/i.test(c.normalize("NFD")[0]);

export function pigLatinWord(word: string): string {
	const letters = word.replace(/['’]/g, "");
	let split = 0;
	if (!isVowel(word[0])) {
		while (split < word.length) {
			const c = word[split];
			if (c === "'" || c === "’") {
				split++;
				continue;
			}
			if (isVowel(c) && !(c.toLowerCase() === "u" && split > 0 && word[split - 1].toLowerCase() === "q")) break;
			if (c.toLowerCase() === "y" && split > 0) break;
			split++;
		}
	}
	// No vowel at all ("hmm", "TV"): just add "ay".
	const result = split === 0 ? `${word}way` : split >= word.length ? `${word}ay` : `${word.slice(split)}${word.slice(0, split)}ay`;
	if (letters.length > 1 && letters === letters.toUpperCase() && letters !== letters.toLowerCase()) return result.toUpperCase();
	if (word[0] === word[0].toUpperCase()) return result[0].toUpperCase() + result.slice(1).toLowerCase();
	return result;
}

/** Every word in a text in Pig Latin; everything else as it was. */
export const pigLatin = (text: string): string => text.normalize("NFC").replace(WORD, pigLatinWord);
