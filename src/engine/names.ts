/*
 * Telling build-generated names from names a person chose. This is a guess
 * based on shape: it looks for a digit followed later by a letter ("x7Yz9"),
 * which is common in hashes and rare in words.
 */
const HASH = /^(?=.*\d.*[A-Za-z])[A-Za-z0-9]{5,12}$/;

export interface HashedName {
  prefix: string;
  hash: string;
}

/** Splits "Button_root__x7Yz9" or "css-1k2j3h" into prefix and hash. */
export function splitHashedClass(name: string): HashedName | null {
  const cut = Math.max(name.lastIndexOf('_'), name.lastIndexOf('-')) + 1;
  const prefix = name.slice(0, cut);
  const last = name.slice(cut);
  if (HASH.test(last)) return { prefix, hash: last };
  if (/^(sc|css|jsx|emotion|svelte)-$/.test(prefix) && last.length >= 5) return { prefix, hash: last };
  return null;
}

/** Ids such as ":r3:", "ember412", "field-90817" or "input-x7Yz9". */
export function isGeneratedId(id: string): boolean {
  if (/^:.+:$/.test(id) || /\d{3,}/.test(id) || /^(ember|mui-|radix-|react-|headlessui-)/.test(id) && /\d/.test(id)) return true;
  const last = id.split(/[-_:]/).pop() ?? '';
  return HASH.test(last);
}
