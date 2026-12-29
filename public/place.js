const categories = [
  "interior",
  "exterior",
  "seating",
  "food",
  "atmosphere",
  "outdoor",
];

export function placeGallery(page, place, { E, categoryLabel, similarLabel }) {
  const slides = [];
  if (place.profile?.photo)
    slides.push({
      src: place.profile.photo.url,
      caption: `${place.profile.photo.author || "Wikimedia Commons"} · imported photo`,
      report: "",
    });
  for (const photo of page.photos || [])
    slides.push({
      src: `/api/social/place-photo?id=${photo.id}`,
      caption: `${photo.caption || photo.category} · ${photo.attribution || photo.owner}`,
      report: photo.id,
    });
  if (page.signedIn)
    for (const post of page.posts || [])
      slides.push({
        src: `/api/social/post-photo?id=${post.id}`,
        caption: post.body || `Photo by ${post.owner}`,
        report: "",
      });
  const gallery = slides.length
    ? `<div class="place-gallery" tabindex="0">${slides
        .map(
          (slide) => `<figure>
            <img src="${E(slide.src)}" alt="${E(slide.caption)}" loading="lazy">
            <figcaption>${E(slide.caption)}${slide.report ? ` <button data-report-photo="${slide.report}">Report photo</button>` : ""}</figcaption>
          </figure>`,
        )
        .join("")}</div>`
    : `<div class="placeholder place-placeholder">${E(categoryLabel)} · No photographs yet</div>`;
  return `<section class="place-destination">
    ${gallery}
    <p class="claim-sub">Last verified ${page.lastVerified ? E(new Date(page.lastVerified).toLocaleString()) : "not yet checked"}.</p>
    <p class="claim-sub">Imported details: ${page.sources?.imported || 0}. Visitor checks: ${page.sources?.visitor || 0}. Suggested activities are inferred from place type unless visitors report them.</p>
    <form class="place-photo-form" data-place="${E(place.placeId)}">
      <h3>Add a community photo</h3>
      <label>Photo<input type="file" name="photo" accept="image/jpeg,image/png,image/webp" required></label>
      <label>Category<select name="category">${categories.map((c) => `<option>${c}</option>`).join("")}</select></label>
      <label>Caption<input name="caption" maxlength="200"></label>
      <label>Attribution<input name="attribution" maxlength="120" placeholder="Your name or source"></label>
      <button>Upload photo</button>
    </form>
    <h3>Similar nearby</h3>
    ${(page.similar || [])
      .map(
        (item) =>
          `<p><button class="text-btn" data-act="place" data-user="${E(item.place)}">${E(item.name)}</button> · ${E(similarLabel(item))} · ${Math.max(1, Math.round(item.meters))} m</p>`,
      )
      .join("") || "<p>No similar places nearby yet.</p>"}
  </section>`;
}
