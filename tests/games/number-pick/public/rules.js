// Six piles of five numbers. Take the top of a pile. Same odd/even as last time: the points grow.
export const rules = {
  mustEnd: true,
  setup: (random) => ({ piles: Array.from({ length: 6 }, () => Array.from({ length: 5 }, () => 1 + Math.floor(random() * 9))), last: null, combo: 1, score: 0, left: 30 }),
  move(s, pile) {
    if (!Number.isInteger(pile) || !s.piles[pile]?.length) throw new Error('that pile is empty');
    const n = s.piles[pile].pop();
    s.combo = s.last !== null && s.last % 2 === n % 2 ? s.combo + 1 : 1;
    s.last = n; s.score += n * s.combo; s.left--;
  },
  score: (s) => s.score,
  over: (s) => s.left === 0,
};
