/**
 * Every term the app explains, in one place. Tooltips across the pages and the Glossary page both read from here, so a
 * definition can't say one thing on hover and another in the glossary. Terms show in the order written here.
 */
export type TermGroup = 'Orbits' | 'The catalog' | 'The model' | 'Scores';

export interface Term {
  term: string;
  group: TermGroup;
  definition: string;
}

export const TERM_GROUPS: TermGroup[] = ['Orbits', 'The catalog', 'The model', 'Scores'];

export const TERMS = {
  // ---- Orbits ----
  perigee: {
    term: 'Perigee',
    group: 'Orbits',
    definition: "The orbit's lowest point, in km above Earth's surface.",
  },
  apogee: {
    term: 'Apogee',
    group: 'Orbits',
    definition: "The orbit's highest point, in km above Earth's surface. Equal to perigee for a circular orbit.",
  },
  inclination: {
    term: 'Inclination',
    group: 'Orbits',
    definition: 'The tilt of the orbit against the equator, in degrees. 0° circles the equator; around 98° is sun-synchronous.',
  },
  period: {
    term: 'Period',
    group: 'Orbits',
    definition: 'Minutes to go around Earth once. It follows from the orbit\'s size: about 90 minutes low down, a day at GEO.',
  },
  sunSynchronous: {
    term: 'Sun-synchronous',
    group: 'Orbits',
    definition: 'A near-polar orbit, around 98°, that passes over each place at the same local time. Popular with Earth-imaging satellites.',
  },
  leo: {
    term: 'LEO (low Earth orbit)',
    group: 'Orbits',
    definition: 'The whole orbit below 2,000 km. Home to the ISS, Starlink and most debris.',
  },
  meo: {
    term: 'MEO (medium Earth orbit)',
    group: 'Orbits',
    definition: 'Between 2,000 km and the geostationary region. Mostly navigation satellites (GPS, Galileo).',
  },
  geo: {
    term: 'GEO (geostationary)',
    group: 'Orbits',
    definition: 'About 35,800 km up, where an orbit takes one day, so a satellite stays over one spot. Includes the graveyard orbits just above it.',
  },
  heo: {
    term: 'HEO (highly elliptical)',
    group: 'Orbits',
    definition: 'Orbits that cross regions, like transfer orbits and Molniya orbits.',
  },

  // ---- The catalog ----
  satcat: {
    term: 'SATCAT',
    group: 'The catalog',
    definition: "CelesTrak's satellite catalog: every object tracked since 1957, with its type, status and orbit. The model trains on a copy frozen on Nov 3, 2026.",
  },
  catalogNumber: {
    term: 'Catalog # (NORAD ID)',
    group: 'The catalog',
    definition: 'The number every tracked object gets, in the order it was cataloged. Sputnik 1 is 2.',
  },
  launchId: {
    term: 'Launch ID',
    group: 'The catalog',
    definition: 'The international designator, e.g. 2002-009A: launch year, launch number, piece letter. Every piece of one launch or breakup shares the first part.',
  },
  status: {
    term: 'Status',
    group: 'The catalog',
    definition: 'Whether a satellite still works, as the catalog records it. Blank means it was never recorded.',
  },
  trash: {
    term: 'Trash',
    group: 'The catalog',
    definition: "Debris, spent rocket bodies and satellites the catalog marks as no longer working. Everything else with a known type and status is not trash.",
  },
  unknown: {
    term: 'Unknown',
    group: 'The catalog',
    definition: "Objects the catalog can't label: unknown type, or a satellite whose status was never recorded. The model predicts them; it isn't trained on them.",
  },
  starlink: {
    term: 'Starlink',
    group: 'The catalog',
    definition: "SpaceX's internet constellation: thousands of working satellites in a few nearly identical orbits, about two thirds of everything not trash.",
  },
  fengyun1c: {
    term: 'Fengyun-1C',
    group: 'The catalog',
    definition: 'A weather satellite China destroyed in a 2007 anti-satellite test. It left the biggest single debris cloud in the catalog.',
  },
  orbitData: {
    term: 'Orbit data (GP elements)',
    group: 'The catalog',
    definition: "CelesTrak's current orbit for an object, precise enough to compute where it is now. The globe uses it; the model doesn't.",
  },

  // ---- The model ----
  randomForest: {
    term: 'Random forest',
    group: 'The model',
    definition: 'Many decision trees, each a flowchart of yes/no questions about the orbit, trained on slightly different samples. They vote, and the majority wins.',
  },
  trashScore: {
    term: 'Trash score',
    group: 'The model',
    definition: "The share of the model's decision trees that vote trash, from 0 to 1. At 0.5 or more, the answer is trash.",
  },
  confidence: {
    term: 'Confidence',
    group: 'The model',
    definition: "The share of the model's decision trees that voted for its answer. A vote share, not a guarantee.",
  },
  inputs: {
    term: 'Inputs',
    group: 'The model',
    definition: 'The four numbers the model sees: perigee, apogee, inclination and period. Never names or IDs.',
  },
  prediction: {
    term: 'Prediction (Model says)',
    group: 'The model',
    definition: "The model's answer, trash or not trash, from the four orbit values alone.",
  },
  splitByLaunch: {
    term: 'Split by launch',
    group: 'The model',
    definition: "Keeping every piece of a launch or breakup on the same side of training and testing, so the model is tested on launches it never saw.",
  },
  randomSplit: {
    term: 'Random split',
    group: 'The model',
    definition: 'Testing on random objects instead of whole launches. Pieces of one breakup end up on both sides, which makes the score look better than it is.',
  },
  crossValidation: {
    term: 'Cross-validation',
    group: 'The model',
    definition: 'Splitting the training launches into 5 groups, training on 4 and testing on the 5th, five times over, then averaging. Steadier than one test.',
  },
  heldOutTest: {
    term: 'Held-out test',
    group: 'The model',
    definition: 'Launches kept aside from the start and used once, after the model was finished.',
  },
  baseline: {
    term: 'Baseline',
    group: 'The model',
    definition: 'A model that always gives the most common answer. Anything worth using has to beat it.',
  },
  naiveBayes: {
    term: 'Naive Bayes',
    group: 'The model',
    definition: "A simple model that treats each input as unrelated to the others. That doesn't hold here: period follows from perigee and apogee.",
  },
  logisticRegression: {
    term: 'Logistic regression',
    group: 'The model',
    definition: "A model that draws one straight boundary between trash and not trash, so it can't wrap tightly around debris clouds the way trees can.",
  },
  permutationImportance: {
    term: 'Permutation importance',
    group: 'The model',
    definition: 'How much the score drops when one input is shuffled, cutting its link to the answer. It shows what the model leans on, not what makes something trash.',
  },

  // ---- Scores ----
  positiveClass: {
    term: 'Positive class',
    group: 'Scores',
    definition: 'The answer the scores are about. Here it is trash, so precision and recall describe how the model handles trash.',
  },
  accuracy: {
    term: 'Accuracy',
    group: 'Scores',
    definition: 'The share of all objects labeled correctly. It can look good just by favoring the more common answer, so the headline score is balanced accuracy.',
  },
  balancedAccuracy: {
    term: 'Balanced accuracy',
    group: 'Scores',
    definition: 'The average of recall on trash and recall on working objects, so both count equally however many of each there are. Always giving the same answer scores 50%.',
  },
  precision: {
    term: 'Precision',
    group: 'Scores',
    definition: 'Of the objects the model calls trash, the share the catalog agrees are trash.',
  },
  recall: {
    term: 'Recall',
    group: 'Scores',
    definition: 'Of the objects the catalog says are trash, the share the model also calls trash. Also called sensitivity.',
  },
  specificity: {
    term: 'Specificity',
    group: 'Scores',
    definition: 'Of the working objects, the share the model leaves alone. Recall on not trash.',
  },
  f1: {
    term: 'F1 score',
    group: 'Scores',
    definition: "Precision and recall in one number, their harmonic mean. It's low if either one is low.",
  },
  confusionMatrix: {
    term: 'Confusion matrix',
    group: 'Scores',
    definition: 'A scorecard: each test object lands in one of four boxes, by what the catalog says and what the model said. Precision, recall and specificity all come from these counts.',
  },
  falseAlarm: {
    term: 'False alarm / miss',
    group: 'Scores',
    definition: 'A false alarm is a working object the model calls trash. A miss is trash the model lets through.',
  },
  rocAuc: {
    term: 'ROC-AUC',
    group: 'Scores',
    definition: 'The chance that a random trash object gets a higher trash score than a random working one. 0.5 is guessing, 1 is perfect.',
  },
  prAuc: {
    term: 'PR-AUC',
    group: 'Scores',
    definition: 'Average precision over every trash-score cutoff. Guessing scores the share of objects that are trash, so read it against that.',
  },
  brierScore: {
    term: 'Brier score',
    group: 'Scores',
    definition: 'The average squared gap between the trash score and the right answer (1 for trash, 0 for not). Lower is better; always saying 0.5 scores 0.25.',
  },
  spread: {
    term: '± (standard deviation)',
    group: 'Scores',
    definition: 'How much a cross-validated score moved between its 5 rounds. A small spread means the score is steady.',
  },
} as const satisfies Record<string, Term>;
