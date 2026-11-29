import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/** QuestPulse must stay off-chain: the code paths that record votes may not import Solana/Anchor code. */
const FILES = ["shared/domain.ts", "shared/view.ts", "src/lib/data/adapters.ts", "src/lib/data/DataProvider.tsx", "src/components/bp/project/QuestPulse.tsx", "src/lib/questpulse.ts", "src/components/bp/charts.tsx", "src/pages/QuestPulse.tsx", "src/pages/ForecastDetail.tsx"];
const FORBIDDEN = [/@solana\//, /@coral-xyz\/anchor/, /lib\/solana/, /useOnchainTx/, /sendTransaction/];

describe("QuestPulse votes are off-chain", () => {
  for (const f of FILES) {
    it(`${f} does not import Solana or Anchor code`, () => {
      const imports = readFileSync(f, "utf8")
        .split("\n")
        .filter((l) => /^\s*import\b/.test(l) || /require\(/.test(l))
        .join("\n");
      // DataProvider legitimately reads the connected wallet's public key (identity only).
      const allowed = f.endsWith("DataProvider.tsx") ? imports.replace(/import \{ useWallet \} from "@solana\/wallet-adapter-react";/, "") : imports;
      for (const re of FORBIDDEN) expect(allowed).not.toMatch(re);
    });
  }
});
