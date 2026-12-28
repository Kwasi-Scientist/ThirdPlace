export const vibes = [
  "Cozy",
  "Lively",
  "Intimate",
  "Creative",
  "Scenic",
  "Social",
];
export const gatherings = [
  "Book club",
  "Trivia",
  "Open mic",
  "Community gathering",
  "Study session",
  "Walking group",
  "Board game night",
  "Photography meetup",
];
export const metrics = ["Welcoming", "Comfortable", "Social"];
export const extraTypes = {
  tea_house: ["♨", "Tea house"],
  lounge: ["◐", "Lounge"],
  museum: ["▥", "Museum"],
  waterfront: ["≈", "Waterfront"],
  food_hall: ["✦", "Food hall"],
  botanical_garden: ["❀", "Botanical garden"],
};
export const activities = {
  Reading: [
    "library",
    "bookstore",
    "cafe",
    "tea_house",
    "park",
    "waterfront",
    "botanical_garden",
  ],
  "Board games": ["community_space", "food_hall", "cafe", "tea_house"],
  Picnics: ["park", "waterfront"],
  "Casual dates": [
    "cafe",
    "tea_house",
    "museum",
    "botanical_garden",
    "waterfront",
    "park",
    "lounge",
    "food_hall",
  ],
  "People-watching": [
    "public_plaza",
    "waterfront",
    "cafe",
    "food_hall",
    "park",
    "tea_house",
  ],
};
export const groups = {
  Solo: [
    "library",
    "bookstore",
    "museum",
    "park",
    "waterfront",
    "tea_house",
    "cafe",
    "botanical_garden",
    "public_plaza",
    "coworking_space",
    "food_hall",
  ],
  Date: activities["Casual dates"],
  "Small group": [
    "cafe",
    "tea_house",
    "park",
    "lounge",
    "food_hall",
    "community_space",
    "waterfront",
    "public_plaza",
    "museum",
    "botanical_garden",
  ],
  "Large gathering": ["community_space", "park", "public_plaza", "food_hall"],
};
const hints = {
  cafe: ["Cozy", "Social"],
  tea_house: ["Cozy", "Intimate"],
  bookstore: ["Cozy", "Creative"],
  museum: ["Creative"],
  lounge: ["Intimate", "Lively"],
  community_space: ["Social", "Creative"],
  food_hall: ["Lively", "Social"],
  waterfront: ["Scenic"],
  botanical_garden: ["Scenic"],
  park: ["Scenic"],
  public_plaza: ["Lively"],
  library: ["Cozy"],
};
export function traits(p) {
  const a = p.atmosphere;
  const reported = a?.tags?.length > 0;
  const tags = reported ? a.tags : hints[p.category] || [];
  const free =
    p.profile.fee === "yes" || a?.paid
      ? ""
      : a?.free
        ? "No purchase · reported"
        : p.profile.publicAccess
          ? "Likely no spend"
          : "";
  return { tags, reported, free };
}
export function matches(p, { group, tag, free, event, activity }) {
  const t = traits(p);
  return (
    (!group || groups[group]?.includes(p.category)) &&
    (!tag || t.tags.includes(tag)) &&
    (!free || !!t.free) &&
    (!event || p.events?.some((e) => event === "any" || e.kind === event)) &&
    (!Object.hasOwn(activities, activity) ||
      activities[activity].includes(p.category))
  );
}
export function preferenceScore(p, categories, preferred) {
  const { tags } = traits(p);
  return (
    (categories.has(p.category) ? 0.16 : 0) +
    (preferred.some((v) => tags.includes(v)) ? 0.24 : 0)
  );
}
