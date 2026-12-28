export const REPUTATION = Object.freeze({
  windowMs: 7 * 86_400_000,
  dailyCap: 40,
  confirmationWindowMs: 14 * 86_400_000,
  maxTrustBonus: 0.04,
  maxAgreementNudge: 0.03,
  weights: Object.freeze({
    place_published: 20,
    verify: 3,
    verify_confirmed: 8,
    photo: 5,
    correction: 8,
    rating: 4,
    checkin: 1,
    post: 2,
  }),
  badges: Object.freeze({
    "Neighborhood Explorer": { places: 6 },
    "Local Guide": { confirmed: 4, ratings: 3 },
    "Community Builder": { posts: 5, ratings: 3 },
    "Cafe Connoisseur": { cafeVisits: 5 },
    "Hidden Gem Hunter": { quietPlaces: 3 },
    "Trusted Contributor": { score: 60, confirmed: 3 },
    "Early Adopter": {},
    "ThirdPlace Regular": { checkins: 8 },
  }),
});

export function diminishing(points, priorCount) {
  return Math.max(1, Math.round(points / (1 + priorCount * 0.5)));
}

export function trustBonus(score) {
  return Math.min(
    REPUTATION.maxTrustBonus,
    Math.max(0, Number(score) || 0) / 1500,
  );
}
