function label(n) {
  if (n.kind === "like")
    return `@${n.actor} liked your post${n.name ? " at " + n.name : ""}`;
  if (n.kind === "reply")
    return `@${n.actor} replied to your post${n.name ? " at " + n.name : ""}`;
  if (n.count > 1 && n.actors?.length)
    return `${n.actors.map((h) => "@" + h).join(", ")} · ${n.name || n.kind}`;
  return n.name || n.title || "Notification";
}

export function inboxPage(data, { E, relativeDate }) {
  const groups = data.groups?.length ? data.groups : data.items || [];
  const latest = Math.max(0, ...(data.items || []).map((x) => x.created));
  return `<p class="eyebrow">Activity</p><h1>Notifications</h1>
  <div class="feed-actions">
    ${data.unread ? `<button data-seen="${latest}">Mark all as read</button>` : ""}
    <button type="button" data-act="settings">Notification settings</button>
  </div>
  ${
    groups
      .map((n) => {
        const source = n.source || (n.kind === "like" || n.kind === "reply" ? "post" : "stored");
        return `<div class="alert-row ${n.seen ? "" : "new"}">
          <button type="button" class="alert-open" data-notice="${E(n.href || "")}" data-thread="${source === "post" ? n.id : ""}" data-through="${n.created}" data-kind="${E(n.kind)}">
            <span>${E(label(n))}</span>
            <small>${n.seen ? "" : "New · "}${E(relativeDate(n.created))}${n.count > 1 ? " · " + n.count : ""}</small>
          </button>
          <button type="button" class="text-btn" data-dismiss-notice
            data-source="${source}" data-stored="${n.storedId || ""}" data-id="${n.id || ""}"
            data-kind="${E(n.kind)}" data-actor="${E(n.actor || "")}" data-created="${n.created}">Dismiss</button>
        </div>`;
      })
      .join("") ||
    `<div class="empty-state"><strong>No notifications yet.</strong>Follows, replies, invitations, badges, and place updates will appear here.</div>`
  }
  <p class="muted">Email and browser push stay off until a provider is configured. In-app alerts refresh automatically.</p>`;
}

export function openNotice(href, thread) {
  if (thread) return { tab: "thread", h: String(thread) };
  if (!href) return { tab: "notifications", h: "" };
  const [kind, value] = href.split(":");
  if (kind === "thread") return { tab: "thread", h: value };
  if (kind === "profile") return { tab: "profile", h: value };
  if (kind === "event") return { tab: "event", h: value };
  if (kind === "collection") return { tab: "collection", h: value };
  if (kind === "place") return { tab: "explore", h: value };
  return { tab: "notifications", h: "" };
}
