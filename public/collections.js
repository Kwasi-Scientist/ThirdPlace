export function collectionsHome(data, { E }) {
  const section = (title, rows) =>
    `<section class="socialcard"><h2>${title}</h2>${
      rows.length
        ? rows
            .map(
              (c) =>
                `<button class="collection-row" data-collection="${c.id}"><strong>${E(c.title)}</strong><span>${E(c.visibility)} · ${c.places.length} places · @${E(c.owner)}</span></button>`,
            )
            .join("")
        : "<p>None yet.</p>"
    }</section>`;
  return `<p class="eyebrow">Community discovery</p><h1>Collections</h1>
    <form id="collection-create" class="socialcard">
      <h2>Create a collection</h2>
      <label>Name<input name="title" required maxlength="80" placeholder="Quiet cafes in Westchester"></label>
      <label>Description<textarea name="description" maxlength="500" placeholder="What belongs here?"></textarea></label>
      <label>Visibility<select name="visibility"><option value="private">Private</option><option value="unlisted">Unlisted</option><option value="public">Public</option></select></label>
      <button class="primary">Create collection</button>
    </form>
    ${
      data.invites?.length
        ? `<section class="socialcard"><h2>Invitations</h2>${data.invites
            .map(
              (invite) =>
                `<p>@${E(invite.owner)} invited you to ${E(invite.title)} as ${E(invite.role)}</p>
                 <button data-collection-respond="${invite.id}" data-accept="1">Accept</button>
                 <button data-collection-respond="${invite.id}">Decline</button>`,
            )
            .join("")}</section>`
        : ""
    }
    ${section("Your collections", data.mine || [])}
    ${section("Collaborating", data.collab || [])}
    ${section("Saved", data.saved || [])}
    ${section("Following", data.followed || [])}
    ${section("Public collections", data.discover || [])}`;
}

export function collectionPage(c, { E, placeLink }) {
  const mapId = "collection-map";
  return `<p class="eyebrow">${E(c.visibility)} collection</p>
    <h1>${E(c.title)}</h1>
    <p>${E(c.description || "No description yet.")}</p>
    <p>By @${E(c.owner)} · ${c.places.length} places</p>
    ${c.cover ? `<img class="collection-cover" alt="" src="/api/social/collection-cover?id=${c.id}${c.shareToken ? "&share=" + E(c.shareToken) : ""}">` : ""}
    <div class="feed-actions">
      ${c.role === "public" || c.role === "link" ? `<button data-collection-follow="${c.id}">${c.following ? "Unfollow" : "Follow"}</button><button data-collection-save="${c.id}">${c.saved ? "Unsave" : "Save collection"}</button>` : ""}
      ${c.shareToken ? `<button data-copy-share="${E(c.shareToken)}">Copy share link</button><button data-revoke-share="${c.id}">Revoke link</button>` : ""}
    </div>
    ${
      c.role === "owner"
        ? `<form id="collection-edit" class="socialcard" data-id="${c.id}">
            <label>Name<input name="title" maxlength="80" value="${E(c.title)}"></label>
            <label>Description<textarea name="description" maxlength="500">${E(c.description)}</textarea></label>
            <label>Visibility<select name="visibility">
              ${["private", "unlisted", "public"].map((v) => `<option ${c.visibility === v ? "selected" : ""}>${v}</option>`).join("")}
            </select></label>
            <label>Cover photo<input type="file" name="cover" accept="image/jpeg,image/png,image/webp"></label>
            <button>Save collection</button>
          </form>
          <form id="collection-invite" class="socialcard" data-id="${c.id}">
            <h2>Collaborators</h2>
            <label>Username<input name="handle" maxlength="24"></label>
            <label>Role<select name="role"><option value="viewer">Viewer</option><option value="editor">Editor</option></select></label>
            <button>Invite</button>
            ${(c.members || []).map((m) => `<p>@${E(m.handle)} · ${E(m.role)} · ${E(m.status)}</p>`).join("")}
          </form>`
        : ""
    }
    ${
      c.role === "owner" || c.role === "editor"
        ? `<form id="collection-add" class="socialcard" data-id="${c.id}">
            <h2>Add a place</h2>
            <label>Place ID<input name="place" required placeholder="Open a place and copy its link id"></label>
            <label>Collection note<input name="note" maxlength="300"></label>
            <button>Add place</button>
          </form>`
        : ""
    }
    <div id="${mapId}" class="collection-map" aria-label="Collection map"></div>
    ${(c.places || [])
      .map(
        (place) => `<section class="socialcard">
          <p class="eyebrow">${E(place.region || "")}</p>
          ${placeLink(place.place, place.name)}
          ${place.note ? `<p>${E(place.note)}</p>` : ""}
          <label>Your note<textarea data-collection-note="${c.id}" data-place="${E(place.place)}" maxlength="300">${E(place.personalNote || "")}</textarea></label>
          ${c.role === "owner" || c.role === "editor" ? `<button data-collection-remove="${c.id}" data-place="${E(place.place)}">Remove</button>` : ""}
        </section>`,
      )
      .join("") || "<p>No places in this collection yet.</p>"}`;
}

export function drawCollectionMap(places) {
  const root = document.getElementById("collection-map");
  if (!root || !window.L) return;
  const map = L.map(root).setView([40.73, -73.93], 11);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: "&copy; OpenStreetMap",
  }).addTo(map);
  const bounds = [];
  for (const place of places || []) {
    L.circleMarker([place.lat, place.lon], { radius: 7, color: "#315d45" })
      .addTo(map)
      .bindTooltip(place.name);
    bounds.push([place.lat, place.lon]);
  }
  if (bounds.length) map.fitBounds(bounds, { padding: [20, 20] });
  setTimeout(() => map.invalidateSize(), 0);
}
