import { gatherings } from "./discovery.js";
import { placePicker } from "./collections.js";

const eventDate = (starts) =>
  new Date(starts).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "America/New_York",
  });

export function eventsHome(data, mine, filters, { E, signedIn }) {
  const items = data.items || [];
  const days = new Map();
  for (const event of items) {
    const key = new Date(event.starts).toLocaleDateString("en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
      timeZone: "America/New_York",
    });
    if (!days.has(key)) days.set(key, []);
    days.get(key).push(event);
  }
  const card = (event) => `<article class="feed-card">
      <p class="eyebrow">${E(event.kind)} · ${E(event.region)}</p>
      <h2><button class="text-btn" data-event="${event.id}">${E(event.title)}</button></h2>
      <p>${eventDate(event.starts)} · ${E(event.placeName)}</p>
      <p>${E(event.cost === "unknown" ? "Cost unknown" : event.cost)}${event.canceled ? " · Canceled" : ""}</p>
    </article>`;
  return `<p class="eyebrow">Community discovery</p><h1>Events</h1>
    <p>Listings come from members at existing places. Nothing here is invented.</p>
    <form id="event-filters" class="socialcard">
      <label>View<select name="view"><option value="list" ${filters.view !== "calendar" ? "selected" : ""}>List</option><option value="calendar" ${filters.view === "calendar" ? "selected" : ""}>Calendar</option></select></label>
      <label>Neighborhood<select name="region"><option value="">All areas</option>${["brooklyn", "manhattan", "queens", "bronx", "westchester"].map((r) => `<option value="${r}" ${filters.region === r ? "selected" : ""}>${r}</option>`).join("")}</select></label>
      <label>Category<select name="kind"><option value="">All gatherings</option>${gatherings.map((k) => `<option ${filters.kind === k ? "selected" : ""}>${k}</option>`).join("")}</select></label>
      <label>Cost<select name="cost"><option value="">Any cost</option><option value="free" ${filters.cost === "free" ? "selected" : ""}>Free</option><option value="paid" ${filters.cost === "paid" ? "selected" : ""}>Paid</option></select></label>
      <button>Filter</button>
    </form>
    ${
      signedIn
        ? `<form id="event-create" class="socialcard">
      <h2>Create a gathering</h2>
      <p>Choose an existing place. ThirdPlace does not invent venues or events.</p>
      ${placePicker()}
      <label>Event name<input name="title" required maxlength="80"></label>
      <label>Type<select name="kind">${gatherings.map((k) => `<option>${k}</option>`).join("")}</select></label>
      <label>Starts<input required type="datetime-local" name="starts"></label>
      <label>Description<textarea name="description" maxlength="500"></textarea></label>
      <label>Cost<select name="cost"><option value="unknown">Unknown</option><option value="free">Free</option><option value="paid">Paid</option></select></label>
      <label>Capacity<input type="number" name="capacity" min="1" max="500" placeholder="Optional"></label>
      <label>Attendance visibility<select name="attendeeVisibility"><option value="counts">Counts only</option><option value="names">Names visible</option><option value="private">Private</option></select></label>
      <label><input type="checkbox" name="inviteOnly"> Private invitations only</label>
      <label>Invite usernames<input name="invites" placeholder="optional, comma separated"></label>
      <button class="primary">Publish gathering</button>
    </form>`
        : ""
    }
    ${
      mine?.reminders?.length
        ? `<section class="socialcard"><h2>Reminders</h2>${mine.reminders.map(card).join("")}</section>`
        : ""
    }
    ${
      mine
        ? `<section class="socialcard"><h2>Your upcoming events</h2>${
            [...(mine.hosting || []), ...(mine.going || [])]
              .filter((event) => event.upcoming)
              .filter(
                (event, index, rows) =>
                  rows.findIndex((row) => row.id === event.id) === index,
              )
              .map(card)
              .join("") || "<p>No upcoming events on your calendar.</p>"
          }</section>`
        : ""
    }
    ${
      filters.view === "calendar"
        ? [...days.entries()]
            .map(([day, rows]) => `<section class="socialcard"><h2>${E(day)}</h2>${rows.map(card).join("")}</section>`)
            .join("") || "<p>No gatherings match these filters.</p>"
        : items.map(card).join("") || "<p>No gatherings match these filters.</p>"
    }`;
}

export function eventPage(event, { E, placeLink, member, me }) {
  const host = me && me === event.owner;
  return `<p class="eyebrow">${E(event.kind)}</p>
    <h1>${E(event.title)}</h1>
    <p>${eventDate(event.starts)} · ${placeLink(event.place, event.placeName)}</p>
    <p>Host ${member(event.owner)}</p>
    <p>${E(event.description || "No description yet.")}</p>
    <p>${E(event.cost === "unknown" ? "Cost unknown" : event.cost)}${event.capacity ? " · Capacity " + event.capacity : ""}${event.canceled ? " · Canceled" : ""}</p>
    <p>${
      event.counts
        ? `${event.counts.interested} interested · ${event.counts.going} going`
        : "Attendance is private"
    }</p>
    ${
      event.attendees?.length
        ? `<p>${event.attendees.map((a) => "@" + E(a.owner) + " · " + E(a.status)).join("<br>")}</p>`
        : ""
    }
    ${
      event.canceled
        ? ""
        : `<div class="feed-actions">
      <button data-rsvp="${event.id}" data-status="interested">Interested</button>
      <button data-rsvp="${event.id}" data-status="going">Going</button>
      <button data-rsvp="${event.id}" data-status="none">Clear RSVP</button>
      <button data-rsvp="${event.id}" data-status="${event.mine?.status || "interested"}" data-remind="1">Remind me</button>
      <button data-share-event="${event.id}">Share</button>
      <button data-report-event="${event.id}">Report event</button>
    </div>`
    }
    ${
      event.updates?.length
        ? `<section class="socialcard"><h2>Updates</h2>${event.updates.map((u) => `<p>${E(u.body)}</p>`).join("")}</section>`
        : ""
    }
    ${
      host
        ? `<form id="event-update" class="socialcard" data-id="${event.id}">
      <label>Host update<textarea name="body" maxlength="500"></textarea></label>
      <button>Post update</button>
    </form>
    <form id="event-invite" class="socialcard" data-id="${event.id}">
      <label>Invite a member<input name="handle" maxlength="24"></label>
      <button>Send invitation</button>
    </form>`
        : ""
    }`;
}
