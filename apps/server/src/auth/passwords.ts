import bcrypt from "bcryptjs";

/**
 * bcrypt is deliberately slow (cost 12 = 2^12 rounds, roughly 200 ms), so
 * guessing passwords from a stolen hash is expensive. Each hash includes a
 * random salt, so identical passwords produce different hashes.
 */
export async function hashPassword(password: string, cost: number): Promise<string> {
  return bcrypt.hash(password, cost);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

let dummy: string | null = null;
/**
 * A real hash to compare against when the email doesn't exist, so "no such
 * user" takes as long as "wrong password". Otherwise response time would
 * reveal which emails have accounts.
 */
export async function dummyHash(cost: number): Promise<string> {
  dummy ??= await bcrypt.hash("not-a-real-password", cost);
  return dummy;
}
