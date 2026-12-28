export function profilePage(p, { own, E, portrait, placeLink, control, member }) {
  if (p.locked)
    return `<section class="socialcard"><div class="identity">${portrait(p)}<div><h1>${E(p.handle)}</h1><p>Private profile</p></div></div>
      <p>Only approved followers can see this profile.</p>
      ${own ? "" : control(p.relation ? "unfollow" : "follow", p.relation === "pending" ? "Cancel request" : "Request to follow", p.handle)}</section>`;
  const stats = p.stats || {};
  return `${
    p.cover
      ? `<img class="profile-cover" alt="" loading="lazy" src="/api/social/cover?user=${E(p.handle)}">`
      : `<div class="profile-cover placeholder-cover"></div>`
  }
  <section class="socialcard profile-hero">
    <div class="identity">${portrait(p)}<div>
      <h1>${E(p.name || p.handle)}</h1>
      <p>@${E(p.handle)} · ${p.private ? "Private" : "Public"}</p>
    </div></div>
    ${p.city ? `<p>${E(p.city)}</p>` : ""}
    ${p.bio ? `<p>${E(p.bio)}</p>` : ""}
    <p class="profile-counts">${stats.followers ?? 0} followers · ${stats.following ?? 0} following · ${stats.posts ?? 0} posts</p>
    ${
      own
        ? `<div class="feed-actions"><button type="button" data-act="settings">Account settings</button><button type="button" data-act="visits">Visit history</button>${
            p.role === "moderator" || p.role === "administrator"
              ? `<button type="button" data-act="moderation">Moderation</button>`
              : ""
          }</div>${p.warning ? `<p class="trust-banner">${E(p.warning)}</p>` : ""}`
        : control(p.relation ? "unfollow" : "follow", p.relation === "pending" ? "Cancel request" : p.relation ? "Unfollow" : p.private ? "Request to follow" : "Follow", p.handle) +
          control("report", "Report", p.handle) +
          control("block", "Block", p.handle)
    }
  </section>
  ${
    p.badges?.length
      ? `<section class="socialcard"><h2>Badges</h2><div class="badge-row">${p.badges
          .map((b) => `<span class="badge-chip">${E(b.badge)}</span>`)
          .join("")}</div></section>`
      : ""
  }
  ${
    p.activities?.length || p.neighborhoods?.length
      ? `<section class="socialcard"><h2>Interests</h2><p>${E((p.activities || []).join(" · "))}</p><p>${E((p.neighborhoods || []).join(" · "))}</p></section>`
      : ""
  }
  ${
    p.featured?.length
      ? `<section class="socialcard"><h2>Featured places</h2>${p.featured
          .map((x) => placeLink(x.place, x.name))
          .join("")}</section>`
      : ""
  }
  <section class="socialcard"><h2>Shared favorites</h2>${
    (p.favorites || []).map((x) => placeLink(x.place, x.name)).join("") ||
    "<p>No shared favorites yet.</p>"
  }</section>
  ${
    own && stats.score != null
      ? `<section class="socialcard"><h2>Contributions</h2><p>Reputation ${stats.score}. This score reflects useful contributions, not popularity.</p>
         <p>${stats.checkins || 0} check-ins · ${stats.ratings || 0} ratings · ${stats.photos || 0} photos</p></section>`
      : ""
  }`;
}

export function settingsPage(account, { E, portrait, member, control }) {
  const { user: p, links, followers } = account;
  const group = (kind) => links.filter((x) => x.kind === kind);
  const vis = p.visibility || {};
  const checks = ["bio", "city", "activities", "neighborhoods", "featured", "badges", "photos", "stats"]
    .map(
      (key) =>
        `<label><input type="checkbox" name="vis-${key}" ${vis[key] !== false ? "checked" : ""}> Show ${key} publicly</label>`,
    )
    .join("");
  return `<p class="eyebrow">Account</p><h1>Settings</h1>
    <section class="socialcard"><div class="identity">${portrait(p)}<div><h2>${E(p.name || p.handle)}</h2>@${E(p.handle)}</div></div>
    <form id="settings"><label>Display name<input name="name" maxlength="50" value="${E(p.name || "")}"></label>
    <label>Neighborhood or city<input name="city" maxlength="64" value="${E(p.city || "")}"></label>
    <label>Bio<textarea name="bio" maxlength="300">${E(p.bio || "")}</textarea></label>
    <label>Preferred activities<input name="activities" maxlength="160" value="${E((p.activities || []).join(", "))}" placeholder="Reading, Casual dates"></label>
    <label>Favorite neighborhoods<input name="neighborhoods" maxlength="160" value="${E((p.neighborhoods || []).join(", "))}" placeholder="Fort Greene, Riverdale"></label>
    <label><input type="checkbox" name="private" ${p.private ? "checked" : ""}> Private profile</label>
    <fieldset><legend>Public profile fields</legend>${checks}</fieldset>
    <p>Visit history and precise location never appear on your public profile.</p>
    <button class="primary">Save profile</button></form>
    <form id="avatar"><label>Profile photo · JPEG, PNG or WebP up to 5 MB<input type="file" name="photo" accept="image/jpeg,image/png,image/webp" required></label><button>Upload photo</button></form>
    <form id="cover"><label>Cover photo · JPEG, PNG or WebP up to 5 MB<input type="file" name="photo" accept="image/jpeg,image/png,image/webp" required></label><button>Upload cover</button></form></section>
    <section class="socialcard"><h3>Following · ${group("follow").length}</h3>${group("follow").map((x) => member(x.target)).join("")}
    <h3>Followers & requests</h3>${
      followers
        .map(
          (x) =>
            "<div>" +
            member(x.owner) +
            (x.kind === "pending" ? control("accept", "Approve", x.owner) : "") +
            control("remove", x.kind === "pending" ? "Decline" : "Remove", x.owner) +
            "</div>",
        )
        .join("") || "No followers yet"
    }
    <h3>Blocked</h3>${group("block").map((x) => control("unblock", "Unblock @" + x.target, x.target)).join("") || "No blocked accounts"}</section>
    <section class="socialcard"><h3>Notifications</h3>
    <form id="notification-prefs">
      ${["follows", "likes", "replies", "mentions", "collections", "events", "badges", "places", "grouping"]
        .map(
          (key) =>
            `<label><input type="checkbox" name="${key}" ${account.prefs?.[key] !== false ? "checked" : ""}> ${key === "grouping" ? "Group similar alerts" : "Notify me about " + key}</label>`,
        )
        .join("")}
      <button>Save notification preferences</button>
    </form>
    <p class="muted">In-app notifications stay on. Email and push are prepared but not connected to a paid service.</p></section>
    <section class="socialcard"><h3>Account security</h3><details><summary>Change passphrase and revoke other sessions</summary>
    <form id="password"><label>Current passphrase<input required type="password" name="current" autocomplete="current-password"></label>
    <label>New passphrase<input required minlength="15" maxlength="128" type="password" name="password" autocomplete="new-password"></label>
    <button>Change passphrase</button></form></details>
    <p><button type="button" id="export-account">Download my data</button></p>
    <form id="delete-account"><label>Delete this account and personal data<input required type="password" name="password" autocomplete="current-password" placeholder="Confirm passphrase"></label>
    <button>Delete account</button></form>
    ${control("logout", "Sign out")}</section>`;
}

export function visitsPage(data, { E, relativeDate, placeLink }) {
  return `<p class="eyebrow">Only you can see this</p><h1>Visit history</h1>
    <p>Check-ins stay private unless you choose to share a visit as a post.</p>
    <div id="visit-map" class="visit-map" role="img" aria-label="Map of places you visited"></div>
    ${
      data.places?.length
        ? `<section class="socialcard"><h2>Places visited</h2>${data.places
            .map((p) => `<p>${placeLink(p.place, p.name)} · ${p.visits} visit${p.visits === 1 ? "" : "s"}</p>`)
            .join("")}</section>`
        : `<div class="empty-state"><strong>No check-ins yet.</strong>Open a place and tap Check in. This stays private by default.</div>`
    }
    ${(data.items || [])
      .map(
        (item) => `<article class="socialcard"><p class="eyebrow">${E(relativeDate(item.visited_at))}</p>
        <h2>${placeLink(item.place, item.name)}</h2>
        <p>${item.visits} visit${item.visits === 1 ? "" : "s"}${item.rating ? " · Your rating " + item.rating : ""}</p>
        ${item.note ? `<p>${E(item.note)}</p>` : ""}
        ${item.photo ? `<img class="place-photo" alt="" loading="lazy" src="/api/social/checkin-photo?id=${item.id}">` : ""}
        <button type="button" data-share-visit="${item.id}">Share this visit as a post</button></article>`,
      )
      .join("")}`;
}
