/** Scores the catalog and prints progress. Used by score.ts and, after loading the catalog, by seed.ts. */
import { scoreObjects } from '../app/services/scoring.service';

export const runScoring = async () => {
  let logged = 0;
  const { modelVersion, releaseId, scored, cleared } = await scoreObjects((done, total) => {
    if (done - logged >= 5_000 || done === total) {
      console.log(`  ${done.toLocaleString()} / ${total.toLocaleString()}`);
      logged = done;
    }
  });
  console.log(
    `Scored ${scored.toLocaleString()} objects with model ${modelVersion} (release ${releaseId})` +
      (cleared ? `; cleared ${cleared.toLocaleString()} that can't be scored any more` : '')
  );
};
