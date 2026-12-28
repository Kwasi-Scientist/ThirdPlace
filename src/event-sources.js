export const eventSources = [
  {
    id: "thirdplace-hosts",
    name: "ThirdPlace hosts",
    license: "User-created listings at existing catalog places",
    live: true,
  },
];

export function listEventSources() {
  return eventSources.map(({ id, name, license, live }) => ({
    id,
    name,
    license,
    live,
  }));
}

export async function ingestExternalEvents() {
  return {
    imported: 0,
    skipped: eventSources.filter((source) => !source.live).map((source) => source.id),
    reason:
      "No external event provider is connected. Sources need confirmed access and licensing before import.",
  };
}
