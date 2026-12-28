export function moderationPage(data, { E }) {
  const report = (row) => `<article class="socialcard">
    <p class="eyebrow">${E(row.type)} · ${E(row.category)} · ${E(row.status || "pending")}</p>
    <p>Reported by @${E(row.owner)} · ${E(row.target)}</p>
    <p>${E(row.reason || "No extra detail")}</p>
    <div class="feed-actions">
      ${row.type === "post" ? `<button data-mod="hide-post" data-id="${E(row.target)}">Remove post</button>` : ""}
      ${row.type === "reply" ? `<button data-mod="hide-reply" data-id="${E(row.target)}">Remove reply</button>` : ""}
      ${row.type === "photo" ? `<button data-mod="hide-photo" data-id="${E(row.target)}">Remove photo</button>` : ""}
      ${row.type === "event" ? `<button data-mod="hide-event" data-id="${E(row.target)}">Hide event</button>` : ""}
      ${row.type === "account" ? `<button data-mod="warn" data-handle="${E(row.target)}">Warn account</button>
        <button data-mod="suspend" data-handle="${E(row.target)}">Suspend account</button>` : ""}
      <button data-mod="resolve-report" data-type="${E(row.type)}" data-target="${E(row.target)}" data-owner="${E(row.owner)}" data-status="resolved">Mark resolved</button>
      <button data-mod="resolve-report" data-type="${E(row.type)}" data-target="${E(row.target)}" data-owner="${E(row.owner)}" data-status="dismissed">Dismiss</button>
    </div>
  </article>`;
  return `<p class="eyebrow">Staff</p><h1>Moderation</h1>
    <p>Roles are assigned only with the server-side <code>grant-role</code> command. This dashboard cannot grant privileges.</p>
    <section class="socialcard"><h2>Reported content</h2>${
      (data.reports || []).map(report).join("") || "<p>No pending reports.</p>"
    }</section>
    <section class="socialcard"><h2>Location submissions</h2>${
      (data.submissions || [])
        .map(
          (row) => `<article class="socialcard"><p class="eyebrow">${E(row.body?.type || "submission")} · pending</p>
          <p>${E(row.body?.name || row.body?.placeId || "Suggestion")} · @${E(row.actor || "guest")}</p>
          <div class="feed-actions">
            <button data-mod="review-submission" data-id="${row.id}" data-status="published">Approve</button>
            <button data-mod="review-submission" data-id="${row.id}" data-status="duplicate">Duplicate</button>
            <button data-mod="review-submission" data-id="${row.id}" data-status="rejected">Reject</button>
          </div></article>`,
        )
        .join("") || "<p>No pending submissions.</p>"
    }</section>
    <section class="socialcard"><h2>Duplicate and closure reviews</h2>${
      (data.duplicates || [])
        .map(
          (row) => `<article class="socialcard"><p class="eyebrow">${E(row.kind)} · pending</p>
          <p>${E(row.detail || row.place_a)}</p>
          <div class="feed-actions">
            <button data-mod="review-duplicate" data-id="${row.id}" data-status="confirmed">Confirm</button>
            <button data-mod="review-duplicate" data-id="${row.id}" data-status="dismissed">Keep listing</button>
          </div></article>`,
        )
        .join("") || "<p>No pending place reviews.</p>"
    }</section>
    <section class="socialcard"><h2>Events</h2>${
      (data.events || [])
        .map(
          (row) => `<p>${E(row.title)} · @${E(row.owner)} · ${E(row.name)}
          ${row.hidden ? `<button data-mod="restore-event" data-id="${row.id}">Restore</button>` : `<button data-mod="hide-event" data-id="${row.id}">Hide</button>`}</p>`,
        )
        .join("") || "<p>No events to review.</p>"
    }</section>
    <section class="socialcard"><h2>Hidden content</h2>
      ${(data.hidden?.posts || []).map((row) => `<p>Post ${row.id} · <button data-mod="restore-post" data-id="${row.id}">Restore</button></p>`).join("")}
      ${(data.hidden?.replies || []).map((row) => `<p>Reply ${row.id} · <button data-mod="restore-reply" data-id="${row.id}">Restore</button></p>`).join("")}
      ${(data.hidden?.photos || []).map((row) => `<p>Photo ${row.id} · ${E(row.status)} · <button data-mod="restore-photo" data-id="${row.id}">Restore</button></p>`).join("") || "<p>Nothing is hidden.</p>"}
    </section>
    <section class="socialcard"><h2>Warned or suspended accounts</h2>${
      (data.accounts || [])
        .map(
          (row) => `<p>@${E(row.handle)} · ${E(row.status)}
          <button data-mod="unsuspend" data-handle="${E(row.handle)}">Restore account</button></p>`,
        )
        .join("") || "<p>No restricted accounts.</p>"
    }</section>
    <section class="socialcard"><h2>Audit log</h2>${
      (data.history || [])
        .map(
          (row) =>
            `<p><small>${E(row.actor)} · ${E(row.action)} · ${E(row.target_type)} ${E(row.target)}</small></p>`,
        )
        .join("") || "<p>No administrative actions yet.</p>"
    }</section>`;
}
