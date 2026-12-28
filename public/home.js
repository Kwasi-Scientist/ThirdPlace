export function feedTabs(mode) {
  return `<div class="feed-tabs" role="tablist" aria-label="Home feeds">
    ${["foryou", "following", "nearby"]
      .map(
        (id) =>
          `<button type="button" role="tab" data-feed="${id}" aria-selected="${mode === id}">${
            id === "foryou" ? "For You" : id === "following" ? "Following" : "Nearby"
          }</button>`,
      )
      .join("")}
    <button type="button" class="text-btn" data-feed-refresh>Refresh</button>
  </div>`;
}

export function feedSkeleton() {
  return `<div class="feed-skeleton" aria-hidden="true"><i></i><i></i><i></i></div>`;
}

export function emptyFeed(mode, coldStart, extra = {}) {
  if (mode === "following")
    return `<div class="empty-state"><strong>No followed activity yet.</strong>Follow people who share places you like, or browse For You for recommendations.</div>`;
  if (mode === "nearby" && extra.needsLocation)
    return `<div class="empty-state"><strong>See places near you.</strong>Share a coarse location, or choose a region on Explore. Precise location is used for this search only and is not saved.
      <div class="feed-actions"><button type="button" data-nearby-locate>Use my location</button></div></div>`;
  if (mode === "nearby")
    return `<div class="empty-state"><strong>Nothing nearby yet.</strong>Try another region, or check back as neighbors share visits and photos.</div>`;
  return `<div class="empty-state"><strong>${
    coldStart ? "Let’s find your first places." : "No posts in this feed yet."
  }</strong>Save a few favorites or explore the map. Recommendations below use your region and interests.</div>`;
}

export function feedCard(card, { E, relativeDate, portrait, placeLink, member }) {
  if (card.kind === "place")
    return `<article class="feed-card place-rec">
      <p class="eyebrow">${E(card.reason || "Recommended")}</p>
      <h2>${placeLink(card.place, card.name)}</h2>
      <p>${E(card.neighborhood || "")}</p>
      <div class="feed-actions">
        <button type="button" data-save-place="${E(card.place)}">${card.saved ? "Saved" : "Save place"}</button>
        <button type="button" data-act="place" data-user="${E(card.place)}">Open on map</button>
      </div>
    </article>`;
  if (card.kind === "favorite")
    return `<article class="feed-card">
      <header>${member(card.owner)} shared a favorite · ${E(relativeDate(card.created))}</header>
      <h2>${placeLink(card.place, card.name)}</h2>
      <p>${E(card.neighborhood || "")}</p>
    </article>`;
  const avatar = card.avatar
    ? `<img class="avatar" alt="" src="/api/social/avatar?user=${E(card.owner)}">`
    : `<span class="avatar">${E((card.authorName || card.owner)[0].toUpperCase())}</span>`;
  return `<article class="feed-card post-card" data-post="${card.id}">
    <header>
      <div class="identity">${avatar}<div>
        <button type="button" class="post-user" data-author="${E(card.owner)}">${E(card.authorName || card.owner)}</button>
        <small>@${E(card.owner)} · ${E(relativeDate(card.created))} · ${card.private ? "Followers" : "Members"}</small>
      </div></div>
    </header>
    <p class="feed-place">${placeLink(card.place, card.name)}${
      card.neighborhood ? " · " + E(card.neighborhood) : ""
    }</p>
    ${
      card.photo
        ? `<img loading="lazy" class="place-photo" src="/api/social/post-photo?id=${card.id}" alt="Photo of ${E(card.name)} shared by @${E(card.owner)}">`
        : ""
    }
    ${card.body ? `<p class="post-body">${E(card.body)}</p>` : ""}
    <div class="feed-actions">
      <button data-interact="like" aria-pressed="${card.liked}">${card.liked ? "♥ Liked" : "♡ Like"} · ${card.likes}</button>
      <button data-interact="respond">Reply · ${card.replies.length}</button>
      <button type="button" data-save-place="${E(card.place)}">${card.saved ? "Saved" : "Save"}</button>
      <button type="button" data-share-post="${card.id}" data-place="${E(card.place)}">Share</button>
      <button type="button" data-act="place" data-user="${E(card.place)}">Map</button>
      <button type="button" data-report-post="${card.id}">Report</button>
    </div>
    <div class="replies">${(card.replies || [])
      .map(
        (r) => `<div class="reply"><button type="button" class="post-user" data-author="${E(r.actor)}">@${E(r.actor)}</button>
        <small>${E(relativeDate(r.created))}</small><p class="post-body">${E(r.body)}</p></div>`,
      )
      .join("")}</div>
    <form class="reply-form hidden"><textarea name="body" required maxlength="600" aria-label="Your reply" placeholder="Write a reply…"></textarea><button class="publish">Send reply</button></form>
  </article>`;
}
