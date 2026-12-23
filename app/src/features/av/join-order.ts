// The order of the others in a call (spec 105). The media server stamps each session with when it joined, the same for every
// client, so sorting by it gives every viewer one order whatever order their own client learned of the people in. A rejoin is
// a new session with a later time, so it goes last. Someone announced without a time yet goes after those who have one.

interface Joined {
  identity: string;
  joinedAt?: Date | undefined;
}

export function joinOrder<T extends Joined>(participants: readonly T[]): T[] {
  return [...participants].sort((a, b) => {
    const ta = a.joinedAt?.getTime();
    const tb = b.joinedAt?.getTime();
    if (ta !== undefined && tb === undefined) return -1;
    if (ta === undefined && tb !== undefined) return 1;
    if (ta !== undefined && tb !== undefined && ta !== tb) return ta - tb;
    return a.identity < b.identity ? -1 : a.identity > b.identity ? 1 : 0;
  });
}
