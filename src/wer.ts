export type DiffOp = "equal" | "sub" | "del" | "ins";

export interface DiffItem {
  op: DiffOp;
  ref?: string;
  hyp?: string;
}

export interface WerResult {
  wer: number;
  substitutions: number;
  deletions: number;
  insertions: number;
  refWords: number;
  hypWords: number;
  diff: DiffItem[];
}

export function normalizeWords(text: string): string[] {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s']/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
}

export function scoreTranscript(reference: string, hypothesis: string): WerResult {
  const ref = normalizeWords(reference);
  const hyp = normalizeWords(hypothesis);
  const rows = ref.length + 1;
  const cols = hyp.length + 1;
  const dp: number[][] = Array.from({ length: rows }, () => Array(cols).fill(0));
  for (let i = 0; i < rows; i++) dp[i][0] = i;
  for (let j = 0; j < cols; j++) dp[0][j] = j;
  for (let i = 1; i < rows; i++) {
    for (let j = 1; j < cols; j++) {
      const cost = ref[i - 1] === hyp[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }

  const diff: DiffItem[] = [];
  let i = ref.length;
  let j = hyp.length;
  let substitutions = 0;
  let deletions = 0;
  let insertions = 0;
  while (i > 0 || j > 0) {
    const same = i > 0 && j > 0 && ref[i - 1] === hyp[j - 1];
    if (same && dp[i][j] === dp[i - 1][j - 1]) {
      diff.push({ op: "equal", ref: ref[i - 1], hyp: hyp[j - 1] });
      i--;
      j--;
    } else if (i > 0 && dp[i][j] === dp[i - 1][j] + 1) {
      diff.push({ op: "del", ref: ref[i - 1] });
      deletions++;
      i--;
    } else if (j > 0 && dp[i][j] === dp[i][j - 1] + 1) {
      diff.push({ op: "ins", hyp: hyp[j - 1] });
      insertions++;
      j--;
    } else if (i > 0 && j > 0 && dp[i][j] === dp[i - 1][j - 1] + 1) {
      diff.push({ op: "sub", ref: ref[i - 1], hyp: hyp[j - 1] });
      substitutions++;
      i--;
      j--;
    } else {
      break;
    }
  }
  diff.reverse();
  const errors = substitutions + deletions + insertions;
  return {
    wer: ref.length ? errors / ref.length : hyp.length ? 1 : 0,
    substitutions,
    deletions,
    insertions,
    refWords: ref.length,
    hypWords: hyp.length,
    diff,
  };
}
