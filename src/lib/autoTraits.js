// Automatic affective and psychomotor ratings for printing report cards.
// Every trait gets a rating of 3, 4 or 5 (never lower, never higher).
// The rating is worked out from the student, the trait and a "shuffle" number, so printing the same
// students again gives the same ratings, and pressing Shuffle gives a fresh set. Nothing is saved.

const mix = (text) => {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  // final mixing so every part of the text affects the result
  h ^= h >>> 16
  h = Math.imul(h, 2246822507)
  h ^= h >>> 13
  h = Math.imul(h, 3266489909)
  h ^= h >>> 16
  return h >>> 0
}

export const autoTraitScore = (seed, studentId, traitId) =>
  3 + (mix(`${seed}|${studentId}|${traitId}`) % 3)

// The class ratings, with every trait replaced by this student's automatic rating
export const withAutoTraits = (qualityData, traits, studentId, seed) => ({
  ...(qualityData || {}),
  trait_scores: Object.fromEntries(
    (traits || []).map(t => [t.id, autoTraitScore(seed, studentId, t.id)])
  ),
})