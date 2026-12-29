import {
  vibes,
  metrics,
  activities,
  groups,
  extraTypes,
  gatherings,
  traits,
  matches,
  preferenceScore,
} from "./discovery.js";
import { feedTabs, feedSkeleton, emptyFeed, feedCard } from "./home.js";
import { profilePage, settingsPage, visitsPage } from "./profile.js";
import { checkinPanel, readPhoto } from "./checkin.js";
import {
  collectionsHome,
  collectionPage,
  drawCollectionMap,
  bindPlacePickers,
} from "./collections.js";
import { eventsHome, eventPage } from "./events.js";
import { placeGallery } from "./place.js";
import { inboxPage, openNotice } from "./notifications.js";
import { moderationPage } from "./moderation.js";
const state = {
  vibe: "any",
  region: "",
  tab: "explore",
  places: [],
  queue: [],
  selectedPlaceId: null,
  selectedPlace: null,
  search: "",
  userLocation: null,
  map: null,
  markers: new Map(),
  userMarker: null,
  hasFitted: false,
  loading: false,
};
const categoryMeta = {
  ...extraTypes,
  bookstore: ["▤", "Bookstore"],
  cafe: ["☕", "Cafe"],
  library: ["▥", "Library"],
  public_plaza: ["◇", "Public plaza"],
  community_space: ["⌂", "Community space"],
  park: ["♧", "Park"],
  coworking_space: ["▦", "Coworking"],
};

function getActorId() {
  const key = "thirdplace_actor_id";
  let id = localStorage.getItem(key);
  if (!id) {
    id = `web-${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(key, id);
  }
  return id;
}
function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
function titleCase(value) {
  return String(value ?? "")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (m) => m.toUpperCase());
}
function formatValue(value) {
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return titleCase(value);
}
function categoryFor(place) {
  return categoryMeta[place.category] ?? ["•", titleCase(place.category)];
}
function claim(place, key) {
  return (
    place.attributes?.[key] ??
    (place.claims ?? []).find((item) => item.attributeKey === key) ??
    null
  );
}
function claimValue(place, key, fallback = "Not yet checked") {
  const item = claim(place, key);
  return item ? formatValue(item.value) : fallback;
}
function imported(place) {
  return (
    place.status === "unverified" &&
    !place.claims.some((c) => c.sourceType === "user_micro_verify")
  );
}
function freshnessClass(place) {
  if (imported(place)) return "unverified";
  if (["suspected_closed", "closed"].includes(place.status))
    return "suspected_closed";
  const conf = place.overallConfidence;
  if (conf >= 0.7) return "fresh";
  if (conf >= 0.4) return "aging";
  return "stale";
}
function freshnessCopy(place) {
  if (imported(place)) return "Imported · Needs a first check";
  const kind = freshnessClass(place);
  if (kind === "fresh") return "Recently checked";
  if (kind === "aging") return "Needs a check";
  if (kind === "suspected_closed") return "May be closed";
  return "Low confidence";
}
function regionLabel(region) {
  return titleCase(region);
}
function addressFor(place) {
  return claim(place, "address")?.value ?? regionLabel(place.region);
}
function relativeDate(value) {
  if (!value) return "date unknown";
  const days = Math.max(
    0,
    Math.round((Date.now() - new Date(value).getTime()) / 86400000),
  );
  if (days === 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 14) return `${days} days ago`;
  if (days < 60) return `${Math.round(days / 7)} weeks ago`;
  return `${Math.round(days / 30)} months ago`;
}
function haversine(a, b) {
  const r = 3958.8;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLon = ((b.lon - a.lon) * Math.PI) / 180;
  const x =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a.lat * Math.PI) / 180) *
      Math.cos((b.lat * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;
  return 2 * r * Math.asin(Math.sqrt(x));
}
function distanceLabel(place) {
  if (!state.userLocation) return "";
  const miles = haversine(state.userLocation, {
    lat: place.lat,
    lon: place.lon,
  });
  return miles < 0.1 ? "< 0.1 mi" : `${miles.toFixed(miles < 10 ? 1 : 0)} mi`;
}
function showToast(message, isError = false) {
  const toast = document.getElementById("toast");
  toast.textContent = message;
  toast.classList.toggle("error", isError);
  toast.classList.remove("hidden");
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => toast.classList.add("hidden"), 3200);
}
function setLoading(isLoading) {
  state.loading = isLoading;
  const list = document.getElementById("places-list");
  if (isLoading)
    list.innerHTML =
      '<div class="skeleton-card"></div><div class="skeleton-card"></div><div class="skeleton-card"></div>';
}

function buildQuery() {
  const params = new URLSearchParams();
  if (state.region) params.set("region", state.region);
  const category = document.getElementById("filter-category").value;
  if (category) params.set("category", category);
  if (!$("filter-wifi").disabled) {
    if ($("filter-wifi").checked) params.set("wifi", "true");
    if ($("filter-outlets").checked) params.set("outlets", "available");
    if ($("filter-laptop").checked) params.set("laptopPolicy", "friendly");
  }
  if (document.getElementById("filter-hide-stale").checked)
    params.set("community", "true");
  if (state.search) params.set("q", state.search);
  if (state.map && state.hasFitted && !$("collection").value && !state.search)
    params.set("bbox", state.map.getBounds().toBBoxString());
  return params.toString();
}
function filteredPlaces() {
  const filter = filters();
  state.favorites = new Set(
    Object.values(library)
      .filter((item) => item.lists.includes("Favorites"))
      .map((item) => item.category),
  );
  state.preferred = preferred();
  const list = $("collection").value;
  let results = state.places
    .filter(
      (p) =>
        !list ||
        (list === "recent"
          ? recent.includes(p.placeId)
          : library[p.placeId]?.lists.includes(list.slice(5))),
    )
    .filter((p) => matches(p, filter))
    .map((p) => [p, score(p)])
    .filter((x) => x[1] !== -Infinity)
    .sort((a, b) => b[1] - a[1])
    .map((x) => x[0]);
  return document.getElementById("filter-hide-stale").checked
    ? results.filter((p) =>
        p.claims.some(
          (c) =>
            c.sourceType === "user_micro_verify" &&
            c.freshnessState !== "stale",
        ),
      )
    : results;
}
function updateFilterStatus() {
  const controls = [
    "filter-category",
    "filter-wifi",
    "filter-outlets",
    "filter-laptop",
    "filter-hide-stale",
  ];
  const extra = discoveryIds.filter((id) =>
    id === "no-spend" ? $(id).checked : $(id).value,
  ).length;
  $("discovery-count").textContent = extra ? " · " + extra + " active" : "";
  const count =
    extra +
    Number(Boolean($("purpose").value)) +
    Number(Boolean($("collection").value)) +
    controls.filter((id) => {
      const el = document.getElementById(id);
      return (
        !el.disabled &&
        (el.type === "checkbox" ? el.checked : Boolean(el.value))
      );
    }).length +
    (state.search ? 1 : 0);
  document.getElementById("active-filter-label").textContent = count
    ? `· ${count} filter${count === 1 ? "" : "s"} active`
    : "";
  document
    .getElementById("clear-filters")
    .classList.toggle("hidden", count === 0);
}

let sequence = 0;
async function fetchPlaces(silent = false) {
  const seq = ++sequence;
  if (!silent) setLoading(true);
  try {
    const qs = buildQuery();
    const res = await fetch(`/api/places${qs ? `?${qs}` : ""}`);
    if (!res.ok) throw new Error("Could not load places");
    const data = await res.json();
    if (seq !== sequence) return;
    state.places = data.places ?? [];
    renderMarkers();
    renderPlaces();
  } catch (error) {
    document.getElementById("places-list").innerHTML =
      '<div class="empty-state"><strong>We lost the trail.</strong>Places could not be loaded. Please try again.</div>';
    showToast(error.message, true);
  } finally {
    setLoading(false);
  }
}
async function fetchQueue() {
  try {
    const params = new URLSearchParams();
    if (state.region) params.set("region", state.region);
    const res = await fetch(`/api/reverification-queue?${params}`);
    if (!res.ok) throw new Error();
    const data = await res.json();
    state.queue = data.queue ?? [];
    document.getElementById("queue-badge").textContent = state.queue.length;
    renderQueue();
  } catch {
    showToast("Community checks could not be loaded", true);
  }
}
async function selectPlace(placeId, { pan = true } = {}) {
  state.selectedPlaceId = placeId;
  renderPlaces();
  updateMarkerSelection();
  const marker = state.markers.get(placeId);
  if (pan && marker && state.map) state.map.setView(marker.getLatLng(), 17);
  const panel = document.getElementById("detail-panel");
  panel.classList.add("open");
  panel.setAttribute("aria-hidden", "false");
  document.getElementById("detail-content").innerHTML =
    '<div class="empty-state">Loading place details…</div>';
  try {
    const res = await fetch(`/api/places/${encodeURIComponent(placeId)}`);
    if (!res.ok) throw new Error();
    const detail = (await res.json()).place;
    if (state.selectedPlaceId !== placeId) return;
    state.selectedPlace = detail;
    history.replaceState(null, "", "?place=" + encodeURIComponent(placeId));
    $("detail-panel").scrollTop = 0;
    if (!marker && pan) state.map?.setView([detail.lat, detail.lon], 16);
    recent.splice(
      0,
      recent.length,
      ...[placeId, ...recent.filter((x) => x !== placeId)].slice(0, 25),
    );
    if (!account) localStorage.setItem("tp-recent", JSON.stringify(recent));
    renderDetail();
  } catch {
    document.getElementById("detail-content").innerHTML =
      '<div class="empty-state"><strong>Details unavailable.</strong>Please try this place again.</div>';
  }
}
function closeDetail() {
  history.replaceState(null, "", location.pathname);
  state.selectedPlaceId = null;
  state.selectedPlace = null;
  document.getElementById("detail-panel").classList.remove("open");
  document.getElementById("detail-panel").setAttribute("aria-hidden", "true");
  renderPlaces();
  updateMarkerSelection();
}
async function submitVerification(placeId, attributeKey, value, button) {
  const buttons = [...document.querySelectorAll(".tap-btn")];
  buttons.forEach((item) => (item.disabled = true));
  button.textContent = "Saving…";
  try {
    const res = await fetch(
      `/api/places/${encodeURIComponent(placeId)}/verify`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ attributeKey, value, actorId: getActorId() }),
      },
    );
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Verification failed");
    if (state.selectedPlaceId !== placeId) return;
    state.selectedPlace = data.place;
    showToast(`Thanks — ${titleCase(attributeKey)} is now checked.`);
    renderDetail();
    await Promise.all([fetchPlaces(), fetchQueue()]);
  } catch (error) {
    showToast(error.message, true);
    buttons.forEach((item) => (item.disabled = false));
    button.textContent = "Try again";
  }
}

function initMap() {
  if (!window.L) {
    document.getElementById("map-unavailable").classList.remove("hidden");
    return;
  }
  state.map = L.map("map", { zoomControl: false, minZoom: 2 }).setView(
    [40.82, -73.91],
    10,
  );
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(state.map);
  L.control.zoom({ position: "bottomright" }).addTo(state.map);
}
function markerIcon(place, isSelected = false) {
  const kind = freshnessClass(place);
  const icon = categoryFor(place)[0];
  return L.divIcon({
    className: `place-marker${library[place.placeId]?.lists.length ? " bookmarked" : ""}${isSelected ? " selected" : ""}`,
    html: `<div class="place-marker-dot marker-${kind}"><span>${escapeHtml(icon)}</span></div>`,
    iconSize: isSelected ? [36, 36] : [28, 28],
    iconAnchor: isSelected ? [18, 32] : [14, 25],
    tooltipAnchor: [0, -24],
  });
}
function renderMarkers() {
  if (!state.map) return;
  state.layer ??= (
    L.markerClusterGroup?.({
      maxClusterRadius: 44,
      showCoverageOnHover: false,
    }) ?? L.layerGroup()
  ).addTo(state.map);
  state.layer.clearLayers();
  state.markers.clear();
  const places = filteredPlaces();
  for (const place of places) {
    const marker = L.marker([place.lat, place.lon], {
      icon: markerIcon(place, place.placeId === state.selectedPlaceId),
      keyboard: true,
      title: place.name,
    });
    marker.bindTooltip(escapeHtml(place.name), {
      className: "place-tooltip",
      direction: "top",
      offset: [0, -10],
    });
    marker.on("click", () => selectPlace(place.placeId, { pan: false }));
    marker.on("mouseover", () =>
      document
        .querySelector(`[data-place-id="${CSS.escape(place.placeId)}"]`)
        ?.classList.add("hovered"),
    );
    marker.on("mouseout", () =>
      document
        .querySelector(`[data-place-id="${CSS.escape(place.placeId)}"]`)
        ?.classList.remove("hovered"),
    );
    marker.place = place;
    state.markers.set(place.placeId, marker);
  }
  const pins = [...state.markers.values()];
  if (state.layer.addLayers) state.layer.addLayers(pins);
  else pins.forEach((m) => state.layer.addLayer(m));
  if (!state.hasFitted && places.length) {
    state.hasFitted = true;
    fitMap();
  }
}
function updateMarkerSelection() {
  state.markers.forEach((marker, id) =>
    marker.setIcon(markerIcon(marker.place, id === state.selectedPlaceId)),
  );
}
function fitMap() {
  if (!state.map) return;
  const points = filteredPlaces().map((p) => [p.lat, p.lon]);
  if (state.userLocation)
    points.push([state.userLocation.lat, state.userLocation.lon]);
  if (!points.length) return;
  if (points.length === 1) state.map.setView(points[0], 14);
  else state.map.fitBounds(points, { padding: [45, 45], maxZoom: 14 });
}
function locateUser() {
  const button = document.getElementById("near-me-btn");
  if (!navigator.geolocation) {
    showToast("Location is not available in this browser", true);
    return;
  }
  button.textContent = "Locating…";
  navigator.geolocation.getCurrentPosition(
    ({ coords }) => {
      state.userLocation = { lat: coords.latitude, lon: coords.longitude };
      button.innerHTML =
        '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 21s6-5.3 6-11a6 6 0 1 0-12 0c0 5.7 6 11 6 11Z"/><circle cx="12" cy="10" r="2"/></svg>Nearest';
      button.classList.add("active");
      if (state.map) {
        if (state.userMarker) state.userMarker.remove();
        state.userMarker = L.circleMarker([coords.latitude, coords.longitude], {
          radius: 7,
          color: "#fff",
          weight: 3,
          fillColor: "#315d45",
          fillOpacity: 1,
        })
          .addTo(state.map)
          .bindTooltip("You are here");
      }
      renderPlaces();
      renderMarkers();
      $("sort").value = "Nearest";
      state.map?.setView([coords.latitude, coords.longitude], 14);
    },
    () => {
      button.textContent = "Near me";
      showToast("We could not access your location", true);
    },
    { enableHighAccuracy: false, timeout: 8000 },
  );
}

function renderPlaces() {
  const all = filteredPlaces();
  const places =
    state.map &&
    state.tab === "explore" &&
    !$("explore-view").classList.contains("listOnly")
      ? all.filter((p) => state.map.getBounds().contains([p.lat, p.lon]))
      : all;
  document.getElementById("places-count").textContent = places.length;
  updateFilterStatus();
  const container = document.getElementById("places-list");
  if (!places.length) {
    if ($("events").value) {
      container.innerHTML =
        '<div class="empty-state"><strong>No upcoming events match.</strong>Try a wider area or open a place to add an event.<br><button class="text-btn" id="browse-venues">Show places without an event filter</button></div>';
      $("browse-venues").onclick = () => {
        $("events").value = "";
        $("events").onchange();
      };
      return;
    }
    container.innerHTML =
      '<div class="empty-state"><strong>No corners found.</strong>Try removing a filter or searching another area.</div>';
    return;
  }
  const limit = state.limit || 60;
  container.innerHTML = places
    .slice(0, limit)
    .map((place) => {
      const [icon, category] = categoryFor(place);
      const selected =
        place.placeId === state.selectedPlaceId ? " selected" : "";
      const kind = freshnessClass(place);
      const distance = distanceLabel(place);
      const hang =
        $("purpose").value === "hangout" && hangout(place, state.vibe);
      const amenityKeys = ["wifi", "outlets", "laptop_policy", "noise_level"];
      const chips = hang
        ? hang.labels
            .slice(0, 3)
            .map(
              (label) => `<span class="attr-chip">${escapeHtml(label)}</span>`,
            )
            .join("")
        : amenityKeys
            .filter((key) => claim(place, key))
            .slice(0, 3)
            .map(
              (key) =>
                `<span class="attr-chip"><strong>${escapeHtml(key === "laptop_policy" ? "Laptops" : titleCase(key))}</strong> · ${escapeHtml(claimValue(place, key))}</span>`,
            )
            .join("");
      return `<div class="result"><button class="heart" aria-label="Favorite ${escapeHtml(place.name)}" data-heart="${place.placeId}">${library[place.placeId]?.lists.includes("Favorites") ? "♥" : "♡"}</button><article class="place-card${selected}" data-place-id="${escapeHtml(place.placeId)}" tabindex="0" role="button" aria-label="View ${escapeHtml(place.name)}"><div class="card-top"><span class="category-icon" aria-hidden="true">${escapeHtml(icon)}</span><div class="card-copy"><h2 class="card-title">${escapeHtml(place.name)}</h2><div class="card-meta">${escapeHtml(category)} · ${escapeHtml(addressFor(place))}</div><div class="freshness-label"><i class="${kind}"></i>${escapeHtml(freshnessCopy(place))}${distance ? `<span class="distance">${escapeHtml(distance)}</span>` : ""}</div></div></div><div class="chips-row">${discoveryLabels(place)}${chips}<span class="attr-chip">${place.open}${distance ? " · ~" + Math.max(1, Math.round(haversine(state.userLocation, place) * 20)) + " min walk" : ""}</span></div></article></div>`;
    })
    .join("");
  if (places.length > limit) {
    const more = document.createElement("button");
    more.className = "text-btn";
    more.textContent = "Show more places";
    more.onclick = () => {
      state.limit = limit + 60;
      renderPlaces();
    };
    container.append(more);
  }
  container
    .querySelectorAll("[data-heart]")
    .forEach((b) => (b.onclick = () => save(b.dataset.heart, "Favorites")));
  container.querySelectorAll(".place-card").forEach((card) => {
    const open = () => selectPlace(card.dataset.placeId);
    card.addEventListener("click", open);
    card.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        open();
      }
    });
    card.addEventListener("mouseenter", () =>
      state.markers.get(card.dataset.placeId)?.openTooltip(),
    );
    card.addEventListener("mouseleave", () =>
      state.markers.get(card.dataset.placeId)?.closeTooltip(),
    );
  });
}
function renderDetail() {
  const place = state.selectedPlace;
  if (!place) return;
  const kind = freshnessClass(place);
  const claims = place.claims ?? [];
  const latest = claims.reduce(
    (current, item) =>
      !current ||
      new Date(item.lastVerifiedAt) > new Date(current.lastVerifiedAt)
        ? item
        : current,
    null,
  );
  const amenities = [
    ["Wi-Fi", claimValue(place, "wifi")],
    ["Outlets", claimValue(place, "outlets")],
    ["Laptop policy", claimValue(place, "laptop_policy")],
    ["Noise", claimValue(place, "noise_level")],
    ["Seating", claimValue(place, "seating")],
    ["Hours", claimValue(place, "hours")],
  ];
  const claimsHtml = claims
    .map(
      (item) =>
        `<div class="claim-row"><i class="${escapeHtml(item.freshnessState)}"></i><div><div class="claim-key">${escapeHtml(titleCase(item.attributeKey))}: ${escapeHtml(formatValue(item.value))}</div><div class="claim-sub">${item.sourceType === "user_micro_verify" ? "Checked" : "Imported · " + escapeHtml(item.sourceType)} ${escapeHtml(relativeDate(item.lastVerifiedAt))} · ${item.verificationCount} confirmation${item.verificationCount === 1 ? "" : "s"}${item.disputeCount ? ` · ${item.disputeCount} disputed` : ""}</div></div><span class="confidence">${Math.round(item.effectiveConfidence * 100)}%</span></div>`,
    )
    .join("");
  document.getElementById("detail-content").innerHTML =
    `<div class="detail-hero"><span class="detail-kicker">${escapeHtml(categoryFor(place)[1])} · ${escapeHtml(regionLabel(place.region))}</span><h2>${escapeHtml(place.name)}</h2><p class="detail-address">${escapeHtml(addressFor(place))}</p><a href="https://www.google.com/maps/dir/?api=1&destination=${place.lat},${place.lon}" target="_blank" rel="noopener">Directions ↗</a><div class="trust-banner"><i class="${kind}"></i><div><strong>${escapeHtml(freshnessCopy(place))}</strong>${latest ? `Latest record update ${escapeHtml(relativeDate(latest.lastVerifiedAt))}` : "Waiting for a first community check"}</div></div></div>${extras(place)}<div class="detail-body"><h3 class="section-title">What to expect</h3><div class="amenity-grid">${amenities.map(([label, value]) => `<div class="amenity"><span class="amenity-label">${escapeHtml(label)}</span><span class="amenity-value">${escapeHtml(value)}</span></div>`).join("")}</div><h3 class="section-title">Freshness details</h3><div class="claims-list">${claimsHtml || '<p class="claim-sub">No details have been checked yet.</p>'}</div><div class="verify-box"><h3>Are you here now?</h3><p>One tap keeps this place useful for everyone.</p>${verifyGroup(
      "Still has Wi-Fi?",
      "wifi",
      [
        ["Yes", true],
        ["No", false],
      ],
    )}${verifyGroup("Outlets available?", "outlets", [
      ["Plenty", "plenty"],
      ["Limited", "limited"],
      ["None", "none"],
    ])}${verifyGroup("Laptop policy?", "laptop_policy", [
      ["All day", "all_day"],
      ["Quiet zone", "quiet_zone_only"],
      ["No weekends", "no_weekends"],
      ["No laptops", "no_laptops"],
    ])}</div></div>`;
  wireExtras(place);
  document.querySelectorAll(".tap-btn").forEach((button) =>
    button.addEventListener("click", () => {
      const raw = button.dataset.value;
      const value = button.dataset.type === "boolean" ? raw === "true" : raw;
      submitVerification(place.placeId, button.dataset.attr, value, button);
    }),
  );
}
function verifyGroup(label, attr, options) {
  return `<div class="verify-group"><span class="verify-label">${escapeHtml(label)}</span><div class="verify-buttons">${options.map(([text, value]) => `<button class="tap-btn" data-attr="${attr}" data-value="${String(value)}"${typeof value === "boolean" ? ' data-type="boolean"' : ""}>${escapeHtml(text)}</button>`).join("")}</div></div>`;
}
function renderQueue() {
  const container = document.getElementById("queue-list");
  if (!state.queue.length) {
    container.innerHTML =
      '<div class="empty-state"><strong>Everything looks current.</strong>No community checks are needed in this area right now.</div>';
    return;
  }
  container.innerHTML = state.queue
    .map((item, index) => {
      const reason = item.needsReverification
        ? "People have reported conflicting information."
        : item.freshnessState === "stale"
          ? "This detail has not been checked recently."
          : "This fast-changing detail is starting to age.";
      return `<article class="queue-card"><div class="queue-priority"><span>CHECK ${String(index + 1).padStart(2, "0")}</span><span>${Math.round(item.effectiveConfidence * 100)}% confidence</span></div><h3>${escapeHtml(item.placeName)}</h3><div class="card-meta">${escapeHtml(regionLabel(item.region))}</div><p class="queue-claim"><strong>${escapeHtml(titleCase(item.attributeKey))}:</strong> ${escapeHtml(formatValue(item.value))}</p><p class="queue-reason">${escapeHtml(reason)}</p><button class="queue-jump" data-place-id="${escapeHtml(item.placeId)}">Check this detail →</button></article>`;
    })
    .join("");
  container.querySelectorAll(".queue-jump").forEach((button) =>
    button.addEventListener("click", async () => {
      switchTab("explore");
      await selectPlace(button.dataset.placeId);
    }),
  );
}
function switchTab(tab, h = "") {
  if (tab === "create") {
    $("create-sheet").showModal();
    return;
  }
  const social = [
    "home",
    "saved",
    "profile",
    "settings",
    "visits",
    "notifications",
    "thread",
    "collections",
    "collection",
    "events",
    "event",
    "moderation",
  ].includes(tab);
  $("network").classList.toggle("hidden", !social);
  $("regions").classList.toggle("hidden", social);
  if (social) {
    closeDetail();
    network(tab, h);
  } else socialVersion++;
  if (tab === "explore") {
    choices();
    renderPlaces();
    renderMarkers();
  }
  state.tab = tab;
  document
    .querySelectorAll(".tab-btn")
    .forEach((button) =>
      button.classList.toggle("active", button.dataset.tab === tab),
    );
  document
    .getElementById("explore-view")
    .classList.toggle("hidden", tab !== "explore");
  document
    .getElementById("queue-view")
    .classList.toggle("hidden", tab !== "queue");
  if (tab === "explore" && state.map)
    setTimeout(() => state.map.invalidateSize(), 0);
}
function clearFilters() {
  for (const id of discoveryIds)
    if (id === "no-spend") $(id).checked = false;
    else $(id).value = "";
  $("collection").value = "";
  $("purpose").value = "";
  syncVibe("any");
  $("sort").selectedIndex = 0;
  updateFilterStatus();
  state.hasFitted = false;
  document.getElementById("search-input").value = "";
  state.search = "";
  document.getElementById("filter-category").value = "";
  [
    "filter-wifi",
    "filter-outlets",
    "filter-laptop",
    "filter-hide-stale",
  ].forEach((id) => (document.getElementById(id).checked = false));
  fetchPlaces();
}
function bindControls() {
  document.querySelectorAll(".region-btn").forEach((button) =>
    button.addEventListener("click", async () => {
      closeDetail();
      state.region = button.dataset.region || "";
      state.hasFitted = false;
      document
        .querySelectorAll(".region-btn")
        .forEach((item) => item.classList.toggle("active", item === button));
      await Promise.all([fetchPlaces(), fetchQueue()]);
    }),
  );
  document
    .querySelectorAll(".tab-btn")
    .forEach((button) =>
      button.addEventListener("click", () => switchTab(button.dataset.tab)),
    );
  [
    "filter-category",
    "filter-wifi",
    "filter-outlets",
    "filter-laptop",
    "filter-hide-stale",
  ].forEach((id) =>
    document.getElementById(id).addEventListener("change", () => {
      state.hasFitted = false;
      fetchPlaces();
    }),
  );
  let timer;
  document.getElementById("search-input").addEventListener("input", (event) => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      state.search = event.target.value;
      state.hasFitted = false;
      fetchPlaces();
    }, 250);
  });
  document
    .getElementById("clear-filters")
    .addEventListener("click", clearFilters);
  document.getElementById("near-me-btn").addEventListener("click", locateUser);
  document.getElementById("fit-map-btn").addEventListener("click", fitMap);
  document
    .getElementById("detail-close")
    .addEventListener("click", closeDetail);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && state.selectedPlaceId) closeDetail();
  });
}
async function init() {
  bindControls();
  socialUI();
  setupPosts();
  try {
    await session();
  } catch {
    showToast("Account unavailable", true);
  }
  initMap();
  setup();
  let t;
  const saved = JSON.parse(localStorage.getItem("tp-map") || "null");
  if (saved && state.map) {
    state.hasFitted = true;
    state.map.setView(saved.center, saved.zoom);
  }
  state.map?.on("moveend", () => {
    state.limit = 60;
    localStorage.setItem(
      "tp-map",
      JSON.stringify({
        center: state.map.getCenter(),
        zoom: state.map.getZoom(),
      }),
    );
    clearTimeout(t);
    t = setTimeout(() => {
      if (
        state.tab === "explore" &&
        state.hasFitted &&
        !state.search &&
        !$("collection").value
      )
        fetchPlaces(true);
    }, 350);
    renderPlaces();
  });
  await Promise.all([fetchPlaces(), fetchQueue()]);
  const params = new URLSearchParams(location.search);
  const id = params.get("place");
  if (id) selectPlace(id);
  const share = params.get("share");
  if (share) switchTab("collection", "share:" + share);
  const eventId = params.get("event");
  if (eventId) switchTab("event", eventId);
}
const $ = (id) => document.getElementById(id);
let library = JSON.parse(
  globalThis.localStorage?.getItem("tp-library") || "{}",
);
const recent = JSON.parse(
  globalThis.localStorage?.getItem("tp-recent") || "[]",
);
const lists = () => [
  ...new Set([
    "Favorites",
    "Want to try",
    ...Object.values(library).flatMap((v) => v.lists),
  ]),
];
function choices() {
  const sel = $("collection"),
    old = sel.value;
  sel.replaceChildren(
    new Option("All places", ""),
    new Option("Recently viewed", "recent"),
    ...lists().map((v) => new Option(v, "list:" + v)),
  );
  sel.value = old;
}
function save(id, list) {
  const entry = (library[id] ??= { lists: [], note: "" });
  entry.category ??=
    state.places.find((p) => p.placeId === id)?.category ??
    state.selectedPlace?.category;
  entry.lists = entry.lists.includes(list)
    ? entry.lists.filter((x) => x !== list)
    : [...entry.lists, list];
  if (!entry.lists.includes("Favorites")) entry.shared = false;
  persist(id);
  choices();
  renderPlaces();
  renderMarkers();
  if (state.selectedPlaceId === id) renderDetail();
}
export function hangout(p, vibe = "any") {
  const { category, profile, live, attributes } = p;
  if (
    ![
      ...Object.keys(extraTypes),
      "cafe",
      "park",
      "public_plaza",
      "community_space",
      "bookstore",
      "library",
    ].includes(category) ||
    p.open === "Reported closed"
  )
    return null;
  const outdoor = [
    "waterfront",
    "botanical_garden",
    "park",
    "public_plaza",
  ].includes(category);
  const seats = profile.outdoor === "yes";
  if (vibe === "outdoors" && !outdoor && !seats) return null;
  if (vibe === "chat" && category === "library") return null;
  const crowd = live.find((x) => x.kind === "crowd")?.value;
  const sound = live.find((x) => x.kind === "noise")?.value;
  const noise = sound ?? attributes.noise_level?.value;
  const labels = [];
  let fit = 0.38;
  if (crowd) {
    labels.push(crowd + " now");
    fit += crowd === "Packed" ? -0.38 : 0.18;
  }
  if (noise) {
    labels.push(titleCase(noise) + (sound ? " now" : ""));
    if (/loud/i.test(noise)) fit -= 0.25;
    if (/quiet/i.test(noise))
      fit += vibe === "quiet" ? 0.4 : vibe === "chat" ? -0.15 : 0.1;
    if (/moderate/i.test(noise) && vibe === "chat") fit += 0.3;
  }
  if (seats || outdoor) {
    labels.push(seats ? "Outdoor seating" : "Outdoors");
    fit += seats ? 0.15 : 0.08;
  }
  if (profile.fee === "no") {
    labels.push("No entry fee");
    fit += 0.12;
  }
  if (profile.indoor === "yes") {
    labels.push("Indoor seating");
    fit += 0.1;
  }
  if (vibe === "quiet" && category === "library" && !noise) fit += 0.18;
  if (vibe === "chat" && ["cafe", "community_space"].includes(category))
    fit += 0.12;
  return { labels, fit: Math.max(0.01, Math.min(1, fit)) };
}
function score(p) {
  const dist = state.userLocation ? haversine(state.userLocation, p) : null;
  const quiet =
    p.live.find((x) => x.kind === "noise")?.value ??
    p.attributes.noise_level?.value;
  const latest = Math.max(
    0,
    ...p.claims
      .filter((c) => c.sourceType === "user_micro_verify")
      .map((c) => Date.parse(c.lastVerifiedAt)),
    ...p.live.map((x) => x.at),
  );
  const open = ["Open now", "Closing soon"].includes(p.open);
  const value = (k) => p.attributes[k]?.value;
  const purpose = $("purpose").value;
  const fit = Object.hasOwn(activities, purpose)
    ? true
    : purpose === "hangout"
      ? hangout(p, state.vibe)?.fit
      : {
          "Deep work": /quiet/i.test(quiet) && value("wifi") === true,
          Study: p.category === "library" || /quiet/i.test(quiet),
          "Take a call": p.category === "coworking_space",
          "Meet a friend": ["cafe", "park", "public_plaza"].includes(
            p.category,
          ),
          "Work for free": p.profile.fee === "no" || p.category === "library",
          "Work outdoors": p.profile.outdoor === "yes" || p.category === "park",
          "Late-night work": /24\/7|-(22|23|00|01|02):/.test(value("hours")),
        }[purpose];
  if (purpose && !fit) return -Infinity;
  const mode = $("sort").value;
  if (mode === "Nearest") return -(dist ?? 0);
  if (mode === "Open now") return open ? 1 : -Infinity;
  if (mode === "Quietest")
    return /quiet/i.test(quiet) ? 2 : /moderate/i.test(quiet) ? 1 : 0;
  if (mode === "Most reliable") return p.overallConfidence ?? 0;
  if (mode === "Recently checked") return latest;
  const terms = [
    [25, dist == null ? null : 1 / (1 + dist)],
    [purpose === "hangout" ? 50 : 25, fit],
    [20, p.open === "Hours unknown" ? null : open ? 1 : 0],
    [15, p.overallConfidence],
    [15, latest ? 1 / (1 + (Date.now() - latest) / 86400000) : null],
  ].filter((t) => t[1] != null);
  return (
    (mode === "For you"
      ? preferenceScore(p, state.favorites, state.preferred)
      : 0) +
    (p.open.includes("closed") || p.open === "Closed now" ? -2 : 0) +
    terms.reduce((n, [w, v]) => n + w * v, 0) /
      (terms.reduce((n, [w]) => n + w, 0) || 1)
  );
}
async function post(body) {
  const res = await fetch("/api/community", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-ThirdPlace": "1" },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw Error(data.error);
  return data;
}
function extras(p) {
  const v = p.profile,
    id = p.placeId,
    photo = v.photo,
    E = escapeHtml;
  const site = /^https?:\/\//i.test(v.website)
    ? '<a target="_blank" rel="noopener" href="' +
      E(v.website) +
      '">Website ↗</a>'
    : "";
  const phone = v.phone
    ? '<a href="tel:' +
      String(v.phone).replace(/[^+0-9]/g, "") +
      '">Call ' +
      E(v.phone) +
      "</a>"
    : "";
  const rows = [
    ["Wheelchair access", v.accessibility],
    ["Indoor seating", v.indoor],
    ["Outdoor seating", v.outdoor],
    ["Entry fee", v.fee],
    ["Hours", p.attributes.hours?.value],
  ];
  return `<section class="extras">
 <div id="place-gallery"><div class="placeholder place-placeholder">${E(categoryFor(p)[0])} · Loading photos…</div></div>
 <strong>${E(p.open)}</strong> · ${E([v.neighborhood, v.city || titleCase(p.region), v.zip].filter(Boolean).join(" "))}
 <div class="actions">${site} ${phone} <a href="https://maps.apple.com/?daddr=${p.lat},${p.lon}" target="_blank" rel="noopener">Apple Maps ↗</a><button id="share">Copy link</button></div>
 ${rows
   .filter((r) => r[1])
   .map(([k, x]) => "<p>" + k + " · " + E(x) + "</p>")
   .join("")}
 ${account ? `<p><button type="button" data-add-to-collection="${E(id)}">Add to a collection</button></p>` : ""}
 ${account ? checkinPanel(id) : ""}
 ${postComposer(p)}
 ${communityPanel(p)}
 <details><summary>Save to a list & private notes</summary>
 ${lists()
   .map(
     (l) =>
       `<button data-list="${E(l)}">${library[id]?.lists.includes(l) ? "✓ " : ""}${E(l)}</button>`,
   )
   .join("")}
 <button id="custom">+ New list</button><textarea id="note" maxlength="500" placeholder="Private note">${E(library[id]?.note)}</textarea></details>
 <h3>Right now</h3><div id="signals">${signals(p)}</div>
 <details><summary>I'm here · Send a live update</summary>
 ${Object.entries({
   crowd: ["Empty", "Some seats", "Packed"],
   noise: ["Quiet", "Moderate", "Loud"],
   internet: ["Working", "Offline"],
   access: ["Open", "Unexpected closure"],
 })
   .map(
     ([k, opts]) =>
       "<p>" +
       titleCase(k) +
       "</p>" +
       opts.map((x) => `<button data-live="${k}">${x}</button>`).join(""),
   )
   .join("")}</details>
 <details><summary>Report a problem</summary><button data-issue="duplicate">Duplicate</button><button data-issue="closure">Permanently closed</button><button data-issue="correction">Suggest correction</button></details></section>`;
}
function signals(p) {
  return (
    p.live
      .map(
        (x) =>
          `<p>${titleCase(x.kind)} · ${escapeHtml(x.value)} · ${x.n} report(s) · ${Math.max(0, Math.floor((Date.now() - x.at) / 60000))} min ago</p>`,
      )
      .join("") || "No recent reports"
  );
}
async function loadPlacePage(p) {
  const root = $("place-gallery");
  if (!root) return;
  try {
    const page = await api("place-page?id=" + encodeURIComponent(p.placeId));
    if (state.selectedPlaceId !== p.placeId) return;
    root.outerHTML = placeGallery(page, p, {
      E: escapeHtml,
      categoryLabel: categoryFor(p)[0],
      similarLabel: (item) => categoryFor(item)[1],
    });
    document
      .querySelectorAll('.place-destination [data-act="place"]')
      .forEach((button) => {
        button.onclick = () => selectPlace(button.dataset.user);
      });
    const form = document.querySelector(".place-photo-form");
    if (form)
      form.onsubmit = async (e) => {
        e.preventDefault();
        if (!account) return switchTab("profile");
        try {
          const photo = await readPhoto(form.photo.files[0]);
          await api("place-photo", {
            place: p.placeId,
            photo,
            category: form.category.value,
            caption: form.caption.value,
            attribution: form.attribution.value,
          });
          showToast("Photo added to this place");
          loadPlacePage(p);
        } catch (err) {
          showToast(err.message, true);
        }
      };
  } catch (err) {
    root.innerHTML = `<div class="placeholder place-placeholder">${escapeHtml(categoryFor(p)[0])} · No photographs yet</div>`;
  }
}
function wireExtras(p) {
  if (account) loadWall(document.querySelector(".post-box .wall"));
  else $("sign-in-post").onclick = () => switchTab("profile");
  wireCommunity(p);
  loadPlacePage(p);
  const id = p.placeId;
  $("share").onclick = async () => {
    try {
      await navigator.clipboard.writeText(
        location.origin + "/?place=" + encodeURIComponent(id),
      );
      showToast("Link copied");
    } catch {
      prompt("Copy link", location.href);
    }
  };
  $("note").oninput = (e) => {
    (library[id] ??= { lists: [] }).note = e.target.value;
    persist(id);
  };
  $("custom").onclick = () => {
    const l = prompt("New list name")?.trim();
    if (l && !lists().includes(l)) save(id, l.slice(0, 60));
  };
  document
    .querySelectorAll("[data-list]")
    .forEach((b) => (b.onclick = () => save(id, b.dataset.list)));
  document.querySelectorAll("[data-live],[data-issue]").forEach(
    (b) =>
      (b.onclick = async () => {
        const type = b.dataset.issue || "live",
          note = type === "live" ? "" : prompt("What should we check?");
        if (note === null) return;
        b.disabled = true;
        try {
          await post({
            placeId: id,
            type,
            note,
            kind: b.dataset.live,
            value: b.textContent,
          });
          showToast(type === "live" ? "Report recorded" : "Sent for review");
          await refreshLive();
          fetchPlaces();
        } catch (e) {
          showToast(e.message, true);
        } finally {
          b.disabled = false;
        }
      }),
  );
}
async function refreshLive() {
  const id = state.selectedPlaceId;
  if (!id) return;
  const { place } = await (
    await fetch("/api/places/" + encodeURIComponent(id))
  ).json();
  if (place && id === state.selectedPlaceId && $("signals")) {
    state.selectedPlace = place;
    $("signals").innerHTML = signals(place);
    document.querySelector(".extras strong").textContent = place.open;
  }
}
function syncVibe(vibe) {
  state.vibe = vibe;
  const active = $("purpose").value === "hangout";
  const leisure = active || Object.hasOwn(activities, $("purpose").value);
  for (const id of ["filter-wifi", "filter-outlets", "filter-laptop"]) {
    $(id).disabled = leisure;
    $(id).closest("label").classList.toggle("hidden", leisure);
  }
  document.querySelector(".rail-intro .eyebrow").textContent = leisure
    ? "Take a break"
    : "Places worth staying";
  $("vibes").classList.toggle("hidden", !active);
  for (const button of $("vibes").children)
    button.setAttribute("aria-pressed", String(button.dataset.vibe === vibe));
}
function setupTheme() {
  const system = matchMedia("(prefers-color-scheme: dark)");
  const apply = () => {
    const dark =
      (localStorage.getItem("tp-theme") ??
        (system.matches ? "dark" : "light")) === "dark";
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    $("theme").setAttribute("aria-pressed", String(dark));
    $("theme").title = dark ? "Switch to light mode" : "Switch to dark mode";
    document.querySelector('meta[name="theme-color"]').content = dark
      ? "#101915"
      : "#f7f5ef";
  };
  $("theme").onclick = () => {
    localStorage.setItem(
      "tp-theme",
      document.documentElement.dataset.theme === "dark" ? "light" : "dark",
    );
    apply();
  };
  system.addEventListener("change", apply);
  apply();
}
const discoveryIds = ["tag", "group", "events", "no-spend"];
const preferred = () =>
  account
    ? account.preferred
    : JSON.parse(localStorage.getItem("tp-preferred") || "[]");
function filters() {
  return {
    tag: $("tag").value,
    group: $("group").value,
    free: $("no-spend").checked,
    event: $("events").value,
    activity: $("purpose").value,
  };
}
function tagOptions(values) {
  return vibes
    .map(
      (t) =>
        `<label><input type="checkbox" name="tags" value="${t}" ${values.includes(t) ? "checked" : ""}><span>${t}</span></label>`,
    )
    .join("");
}
function setupDiscovery() {
  for (const [id, options] of [
    ["tag", vibes],
    ["group", Object.keys(groups)],
    ["events", gatherings],
    ["purpose", Object.keys(activities)],
  ])
    for (const label of options) $(id).add(new Option(label, label));
  for (const [id, [, label]] of Object.entries(extraTypes))
    $("filter-category").add(new Option(label, id));
  for (const id of discoveryIds)
    $(id).onchange = () => {
      state.limit = 60;
      if (state.selectedPlaceId) closeDetail();
      renderMarkers();
      renderPlaces();
    };
  $("preferred").innerHTML = tagOptions(preferred());
  $("preferences").onsubmit = async (e) => {
    e.preventDefault();
    const tags = new FormData(e.target).getAll("tags");
    try {
      if (account) {
        await api("preferences", { tags, owner: account.user.handle });
        account.preferred = tags;
      } else localStorage.setItem("tp-preferred", JSON.stringify(tags));
      $("sort").value = "For you";
      $("discover").open = false;
      renderMarkers();
      renderPlaces();
      showToast("Your picks are ready");
    } catch (err) {
      showToast(err.message, true);
    }
  };
}
function discoveryLabels(p) {
  const { tags, reported, free } = traits(p);
  const event = p.events?.find((e) =>
    ["", "any", e.kind].includes($("events").value),
  );
  const tagsShown = $("tag").value ? [$("tag").value] : tags.slice(0, 2);
  const labels = [
    event && event.kind + " · " + eventDate(event.starts),
    free,
    tagsShown.length &&
      (reported ? "Visitors: " : "Suggested: ") + tagsShown.join(" · "),
  ];
  if ($("sort").value === "For you" && state.favorites?.has(p.category))
    labels.push("Like your favorites");
  if (
    $("sort").value === "For you" &&
    tags.some((t) => state.preferred.includes(t))
  )
    labels.push("Your vibe");
  return labels
    .filter(Boolean)
    .map((x) => `<span class="attr-chip discovery-chip">${E(x)}</span>`)
    .join("");
}
const eventDate = (starts) =>
  new Date(starts).toLocaleString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "America/New_York",
    timeZoneName: "short",
  });
function communityPanel(p) {
  const { tags, reported, free } = traits(p),
    a = p.atmosphere;
  const events = (p.events || [])
    .map(
      (
        e,
      ) => `<article class="event-item"><b>${E(e.title)}</b><br>${E(e.kind)} · ${eventDate(e.starts)}
 ${account?.myEvents.includes(e.id) ? `<button data-cancel="${e.id}">Cancel event</button>` : ""}</article>`,
    )
    .join("");
  return `<div id="community-panel"><h3>Atmosphere</h3>
 <p>${reported ? "Visitor tags" : "Suggested by place type"} · ${tags.map(E).join(", ") || "No tags yet"}</p>
 <p>${free ? E(free) + (free === "Likely no spend" ? " · " + E(p.profile.publicAccess) : "") : a?.paid ? "Visitors report a purchase or fee is required" : "Purchase policy unknown"}</p>
 ${a ? `<div class="rating-row">${metrics.map((m, i) => `<span>${m}<b>${a.ratings[i]} / 5</b></span>`).join("")}</div><small>${a.count} visitor rating${a.count === 1 ? "" : "s"} in 180 days</small>` : "<p>No ratings yet</p>"}
 ${
   account
     ? `<details id="rate-details"><summary>Rate your visit</summary><form id="rate-form" class="discovery-form">
 <div class="tag-options">${tagOptions([])}</div>
 ${metrics.map((m) => `<label>${m}<select required name="${m}"><option value="">Rate 1–5</option>${[1, 2, 3, 4, 5].map((n) => `<option>${n}</option>`).join("")}</select></label>`).join("")}
 <label>Can you stay without buying anything?<select name="spend"><option value="unknown">Not sure</option><option value="free">Yes</option><option value="paid">No</option></select></label>
 <button disabled>Save rating</button></form></details>`
     : ""
 }
 <h3>Local events</h3>${events || "<p>No upcoming events listed.</p>"}
 ${
   account
     ? `<details><summary>Add an event</summary><form id="event-form" class="discovery-form">
 <small>Public listing · Check details with the host.</small>
 <label>Event name<input required name="title" maxlength="80"></label>
 <label>Type<select name="kind">${gatherings.map((k) => `<option>${k}</option>`).join("")}</select></label>
 <label>Starts in your device’s time zone<input required type="datetime-local" name="starts"></label>
 <button>Publish event</button></form></details>`
     : '<button id="join-discovery">Sign in to rate or add an event</button>'
 }
 </div>`;
}
function wireCommunity(p) {
  if (!account) {
    $("join-discovery").onclick = () => switchTab("profile");
    return;
  }
  const place = p.placeId,
    owner = account.user.handle;
  const rate = $("rate-form");
  $("rate-details").ontoggle = async (e) => {
    if (!e.target.open || !rate.querySelector("button").disabled) return;
    try {
      const { vote } = await api("rating?place=" + encodeURIComponent(place));
      if (vote) {
        rate.querySelector(".tag-options").innerHTML = tagOptions(vote.tags);
        for (const name of [...metrics, "spend"])
          rate.elements.namedItem(name).value = vote[name.toLowerCase()];
      }
      rate.querySelector("button").disabled = false;
    } catch (err) {
      showToast(err.message, true);
    }
  };
  async function update(button, action, body) {
    button.disabled = true;
    try {
      await api(action, { owner, place, ...body });
      if (action !== "rate") await session();
      const result = await fetch("/api/places/" + encodeURIComponent(place));
      const fresh = (await result.json()).place;
      if (place === state.selectedPlaceId && $("community-panel")) {
        state.selectedPlace = fresh;
        $("community-panel").outerHTML = communityPanel(fresh);
        wireCommunity(fresh);
      }
      await fetchPlaces(true);
      showToast(
        action === "rate"
          ? "Rating saved"
          : action === "event"
            ? "Event published"
            : "Event canceled",
      );
    } catch (err) {
      showToast(err.message, true);
    } finally {
      button.disabled = false;
    }
  }
  rate.onsubmit = (e) => {
    e.preventDefault();
    const f = new FormData(rate);
    update(e.submitter, "rate", {
      tags: f.getAll("tags"),
      ratings: metrics.map((k) => Number(f.get(k))),
      spend: f.get("spend"),
    });
  };
  $("event-form").onsubmit = (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.target));
    update(e.submitter, "event", { ...data, starts: Date.parse(data.starts) });
  };
  document.querySelectorAll("[data-cancel]").forEach(
    (b) =>
      (b.onclick = () => {
        if (confirm("Cancel this public event?"))
          update(b, "cancel-event", { id: Number(b.dataset.cancel) });
      }),
  );
}
function setup() {
  setupDiscovery();
  choices();
  syncVibe("any");
  for (const button of $("vibes").children)
    button.onclick = () => {
      syncVibe(button.dataset.vibe);
      state.limit = 60;
      renderMarkers();
      renderPlaces();
    };
  for (const id of ["collection", "purpose", "sort"])
    $(id).onchange = () => {
      if (id === "purpose") syncVibe("any");
      if (id === "sort" && $("sort").value === "Nearest" && !state.userLocation)
        locateUser();
      state.hasFitted = !$("collection").value;
      fetchPlaces();
    };
  $("area").onclick = () => {
    state.hasFitted = true;
    state.search = "";
    $("search-input").value = "";
    fetchPlaces();
  };
  $("mobile").onclick = () => {
    const list = $("explore-view").classList.toggle("listOnly");
    $("mobile").textContent = list ? "Show map" : "Show list";
    state.map?.invalidateSize();
    renderPlaces();
    window.scrollTo(0, 0);
  };
  $("kind").innerHTML = $("filter-category").innerHTML;
  $("kind").remove(0);
  $("cancel").onclick = () => $("suggest").close();
  $("add").onclick = () => {
    if (!state.map) return showToast("Map required", true);
    closeDetail();
    $("explore-view").classList.remove("listOnly");
    $("mobile").textContent = "Show list";
    state.map.invalidateSize();
    $("map").scrollIntoView();
    showToast("Tap the map to drop a pin");
    state.map.off("click", pin).once("click", pin);
  };
  function pin({ latlng }) {
    state.pin = latlng;
    $("pin").textContent =
      "Pin at " + latlng.lat.toFixed(5) + ", " + latlng.lng.toFixed(5);
    $("feedback").textContent = "";
    $("suggest").showModal();
  }
  $("proposal").onsubmit = async (e) => {
    e.preventDefault();
    try {
      await post({
        ...Object.fromEntries(new FormData(e.target)),
        type: "place",
        lat: state.pin.lat,
        lon: state.pin.lng,
      });
      $("suggest").close();
      e.target.reset();
      showToast("Place sent for review");
    } catch (err) {
      $("feedback").textContent = err.message;
    }
  };
  setInterval(() => {
    if (!document.hidden) {
      refreshLive().catch(() => {});
      if (state.tab === "explore") fetchPlaces(true);
    }
  }, 60000);
}
let account = null,
  authMode = "login",
  socialVersion = 0;
const E = escapeHtml;
async function api(path, body) {
  const headers = { "X-ThirdPlace": "social" };
  const opts = { headers };
  if (body) {
    opts.method = "POST";
    headers["Content-Type"] =
      body instanceof File ? body.type : "application/json";
    opts.body = body instanceof File ? body : JSON.stringify(body);
  }
  const res = await fetch("/api/social/" + path, opts);
  const data = await res.json();
  if (!res.ok) {
    if (res.status === 401 && account) {
      account = null;
      badge(0);
      library = guest();
      $("preferred").innerHTML = tagOptions(preferred());
      choices();
      switchTab("profile");
    }
    throw Error(data.error || "Request failed");
  }
  return data;
}
const guest = () => JSON.parse(localStorage.getItem("tp-library") || "{}");
async function session() {
  const data = await api("me");
  if (account?.user.handle !== data.user?.handle) recent.length = 0;
  account = data.user ? data : null;
  library = data.library ?? guest();
  checkAlerts();
  $("preferred").innerHTML = tagOptions(preferred());
  choices();
}
let writes = Promise.resolve();
function persist(id) {
  if (!account) {
    localStorage.setItem("tp-library", JSON.stringify(library));
    return;
  }
  const owner = account.user.handle;
  const entry = structuredClone(library[id]);
  writes = writes
    .then(async () => {
      if (account?.user.handle === owner)
        await api("save", { ...entry, place: id, owner });
    })
    .catch((err) => showToast("Save failed · " + err.message, true));
}
const control = (act, label, h = "") =>
  `<button type="button" data-act="${act}" data-user="${E(h)}">${E(label)}</button>`;
const member = (h) => control("visit", "@" + h, h);
function auth() {
  const reg = authMode === "register";
  return `<section class="socialcard login"><p class="eyebrow">Your ThirdPlace</p><h1>${reg ? "Create your profile" : "Welcome back"}</h1>
 <p>Save your favorite spots and follow people who share your interests.</p>
 <form id="credentials"><label>Username<input name="handle" autocomplete="username" required pattern="[A-Za-z0-9_]{3,24}" maxlength="24" placeholder="3–24 letters, numbers or underscores"></label>
 <label>Passphrase<input type="password" name="password" autocomplete="${reg ? "new-password" : "current-password"}" required minlength="15" maxlength="128" placeholder="At least 15 characters"></label>
 ${reg ? "<p>Private by default. Use a unique passphrase and save it in a password manager. This preview has no email recovery.</p>" : ""}
 <button class="primary">${reg ? "Create account" : "Sign in"}</button></form>${control("mode", reg ? "Sign in instead" : "Create an account")}</section>`;
}
function portrait(p) {
  return p.photo
    ? `<img class="avatar" alt="" src="/api/social/avatar?user=${p.handle}">`
    : `<span class="avatar">${E((p.name || p.handle)[0].toUpperCase())}</span>`;
}
function placeLink(id, name) {
  return control("place", name + " ↗", id);
}
function person(p, own = false) {
  return profilePage(p, { own, E, portrait, placeLink, control, member });
}
async function settings() {
  const prefData = await api("notification-prefs");
  return settingsPage(
    { ...account, prefs: prefData.prefs },
    { E, portrait, member, control },
  );
}
let feedMode = "foryou";
let feedBefore = "";
let nearbyLocationAsked = false;
async function network(tab, h = "") {
  const version = ++socialVersion;
  const root = $("network");
  root.innerHTML = "<p>Loading…</p>";
  try {
    await writes;
    if (account) await session();
    if (version !== socialVersion) return;
    let html = "";
    if (tab === "saved") {
      const rows = await Promise.all(
        Object.entries(library)
          .filter(([, v]) => v.lists.length || v.note)
          .map(async ([id, v]) => {
            const { place } = await (
              await fetch("/api/places/" + encodeURIComponent(id))
            ).json();
            if (!place) return "";
            return `<section class="socialcard"><p class="eyebrow">${E(v.lists.join(" · ") || "Notes")}</p>${placeLink(id, place.name)}<p>${E(v.note)}</p>${account && v.lists.includes("Favorites") ? control("shareFavorite", v.shared ? "Remove from profile" : "Share on profile", id) : ""}</section>`;
          }),
      );
      html =
        "<h1>Saved places</h1><p>" +
        (account
          ? "Private until you share a favorite."
          : "Stored in this browser. Sign in to use account lists.") +
        "</p>" +
        (account && Object.keys(guest()).length
          ? control("import", "Import this browser’s saved places and notes")
          : "") +
        (rows.join("") ||
          "<p>Tap a heart on the map’s results to get started.</p>") +
        `<div class="feed-actions"><button data-open-collections>Collections</button><button data-open-events>Events</button></div>` +
        control("explore", "Explore places");
    } else if (tab === "collection") {
      const share = h.startsWith("share:") ? h.slice(6) : "";
      const data = await api(
        share
          ? "collection?share=" + encodeURIComponent(share)
          : "collection?id=" + encodeURIComponent(h),
      );
      html = collectionPage(data, { E, placeLink });
      queueMicrotask(() => drawCollectionMap(data.places));
    } else if (tab === "events") {
      const params = new URLSearchParams(h || "");
      const data = await api("events?" + params);
      const mine = account ? await api("my-events") : null;
      html = eventsHome(
        data,
        mine,
        {
          view: params.get("view") || "list",
          region: params.get("region") || "",
          kind: params.get("kind") || "",
          cost: params.get("cost") || "",
        },
        { E, signedIn: !!account },
      );
    } else if (tab === "event") {
      html = eventPage(await api("event?id=" + encodeURIComponent(h)), {
        E,
        placeLink,
        member,
        me: account?.user.handle,
      });
    } else if (!account) html = auth();
    else if (tab === "notifications") html = await inbox();
    else if (tab === "moderation")
      html = moderationPage(await api("moderation"), { E });
    else if (tab === "thread")
      html =
        control("notifications", "← Notifications") +
        wall("id=" + encodeURIComponent(h));
    else if (tab === "settings") html = await settings();
    else if (tab === "visits") {
      const visits = await api("visits");
      html = visitsPage(visits, { E, relativeDate, placeLink });
      queueMicrotask(() => drawVisitMap(visits.places));
    }
    else if (tab === "collections") {
      html = collectionsHome(await api("collections"), { E });
    } else if (tab === "profile") {
      const profile = h
        ? await api("profile?user=" + encodeURIComponent(h))
        : account.user;
      html =
        (h ? control("home", "← People") : "") +
        person(profile, !h) +
        (profile.locked
          ? ""
          : "<h2>Place posts</h2>" +
            wall("owner=" + encodeURIComponent(h || account.user.handle)));
    } else if (tab === "home") {
      html = await renderHome();
    }
    if (version === socialVersion) {
      root.innerHTML = html;
      bindPlacePickers(root, { E: escapeHtml });
      loadWall(root.querySelector(".wall"));
      root.scrollTop = 0;
    }
  } catch (err) {
    if (version === socialVersion) root.textContent = err.message;
  }
}
function wall(scope) {
  return `<div class="wall" data-scope="${E(scope)}" aria-live="polite">Loading posts…</div>`;
}
function feedParams(before = "") {
  const params = new URLSearchParams({ mode: feedMode });
  if (state.region) params.set("region", state.region);
  if (feedMode === "nearby" && state.userLocation) {
    params.set("lat", state.userLocation.lat.toFixed(4));
    params.set("lon", state.userLocation.lon.toFixed(4));
  }
  if (before) params.set("before", before);
  return params;
}
function requestNearbyLocation() {
  return new Promise((resolve) => {
    if (!navigator.geolocation) {
      showToast("Location is not available in this browser", true);
      return resolve(null);
    }
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        state.userLocation = {
          lat: coords.latitude,
          lon: coords.longitude,
        };
        resolve(state.userLocation);
      },
      () => {
        showToast("We could not access your location", true);
        resolve(null);
      },
      { enableHighAccuracy: false, timeout: 8000 },
    );
  });
}
async function renderHome(before = "") {
  if (feedMode === "nearby" && !state.userLocation && !nearbyLocationAsked) {
    nearbyLocationAsked = true;
    await requestNearbyLocation();
  }
  const data = await api("home?" + feedParams(before));
  feedBefore = data.next || "";
  const helpers = { E, relativeDate, portrait, placeLink, member };
  return `<p class="eyebrow">Social discovery</p><h1>Home</h1>
    ${feedTabs(feedMode)}
    <div id="feed-list">${
      data.cards.length
        ? data.cards.map((card) => feedCard(card, helpers)).join("")
        : emptyFeed(feedMode, data.coldStart, data)
    }</div>
    ${data.more ? `<button type="button" data-feed-more="${E(String(data.next || ""))}">Load more</button>` : ""}
    <section class="socialcard"><h2>Find people</h2><form id="find"><input name="query" aria-label="Username" placeholder="Search usernames"><button>Search</button></form><div id="matches"></div></section>`;
}
function postComposer(p) {
  if (!account)
    return '<button id="sign-in-post">Sign in to share photos and comments</button>';
  return `<section class="post-box"><h3>Photos & comments</h3>
 <form class="post-form" data-place="${E(p.placeId)}">
 <textarea aria-label="Comment about this place" maxlength="1500" name="body" placeholder="What was it like here?"></textarea>
 <label>Attach a photo<input type="file" name="photo" accept="image/jpeg,image/png,image/webp"></label>
 <small>JPEG, PNG or WebP · up to 5 MB</small>
 <div class="photo-preview"></div>
 <div class="post-actions"><small>${account.user.private ? "Approved followers" : "Signed-in members"} · follows profile privacy</small><button class="publish">Post</button></div>
 </form>${wall("place=" + encodeURIComponent(p.placeId))}</section>`;
}
function postCard(p, atPlace = false) {
  const mine = p.owner === account.user.handle;
  const user = (h) =>
    `<button type="button" class="post-user" data-author="${E(h)}">@${E(h)}</button>`;
  return `<article class="post-card" data-post="${p.id}">
 <header>${user(p.owner)}<small>${E(relativeDate(p.created))} · ${p.private ? "Followers" : "Members"}</small></header>
 ${atPlace ? "" : placeLink(p.place, p.name)}
 ${p.photo ? `<img loading="lazy" class="place-photo" src="/api/social/post-photo?id=${p.id}" alt="Photo of ${E(p.name)} shared by @${E(p.owner)}">` : ""}
 ${p.body ? `<p class="post-body">${E(p.body)}</p>` : ""}
 <div class="post-actions"><button data-interact="like" aria-pressed="${p.liked}">${p.liked ? "♥ Liked" : "♡ Like"} · ${p.likes}</button>
 <button data-interact="respond">Reply · ${p.replies.length}</button>
 ${mine ? '<button data-interact="delete-post">Delete</button>' : ""}</div>
 <div class="replies">${p.replies
   .map(
     (
       r,
     ) => `<div class="reply">${user(r.actor)}<small>${E(relativeDate(r.created))}</small>
 <p class="post-body">${E(r.body)}</p>${r.actor === account.user.handle ? `<button data-interact="delete-reply" data-reply="${r.id}">Delete reply</button>` : `<button data-report-reply="${r.id}">Report reply</button>`}</div>`,
   )
   .join("")}</div>
 <form class="reply-form hidden"><textarea name="body" required maxlength="600" aria-label="Your reply" placeholder="Write a reply…"></textarea><small>Visible to everyone who can see this post.</small><button class="publish">Send reply</button></form>
 </article>`;
}
async function loadWall(root, before) {
  if (!root || !account) return;
  const scope = root.dataset.scope;
  const url = "posts?" + scope + (before ? "&before=" + before : "");
  const version = String(Number(root.dataset.version || 0) + 1);
  root.dataset.version = version;
  try {
    const { items, more } = await api(url);
    if (!root.isConnected || !account || root.dataset.version !== version)
      return;
    const html =
      items.map((p) => postCard(p, scope.startsWith("place="))).join("") +
      (more
        ? `<button data-more="${items.at(-1).id}">Older posts</button>`
        : "");
    if (before) {
      root.querySelector("[data-more]")?.remove();
      root.insertAdjacentHTML("beforeend", html);
    } else
      root.innerHTML =
        html ||
        `<p class="post-empty">${scope.startsWith("place=") ? "Be the first to share a visit." : scope.startsWith("id=") ? "This post is no longer available." : "No posts yet."}</p>`;
  } catch (err) {
    root.textContent = err.message;
  }
}
function badge(n) {
  $("alerts").classList.toggle("hidden", !account);
  $("unread").textContent = n;
  $("unread").classList.toggle("hidden", !n);
  $("alerts").setAttribute(
    "aria-label",
    n ? "Notifications, " + n + " unread" : "Notifications",
  );
}
async function checkAlerts() {
  if (!account) return badge(0);
  const owner = account.user.handle;
  try {
    const data = await api("notifications");
    if (account?.user.handle === owner) badge(data.unread);
  } catch {
    if (!account) badge(0);
  }
}
async function inbox() {
  const data = await api("notifications");
  badge(data.unread);
  return inboxPage(data, { E, relativeDate });
}
function imageData(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(Error("Could not open the photo"));
    reader.readAsDataURL(file);
  });
}
async function refreshCard(card) {
  const id = card.dataset.post;
  const { items } = await api("posts?id=" + id);
  if (!card.isConnected) return;
  if (!items.length) {
    card.remove();
    return;
  }
  const draft = card.querySelector("textarea").value;
  const show = !card.querySelector("form").classList.contains("hidden");
  const tmp = document.createElement("div");
  tmp.innerHTML = postCard(
    items[0],
    card.closest(".wall").dataset.scope.startsWith("place="),
  );
  const next = tmp.firstElementChild;
  if (show) {
    next.querySelector("textarea").value = draft;
    next.querySelector("form").classList.remove("hidden");
  }
  card.replaceWith(next);
}
function setupPosts() {
  $("alerts").onclick = () => switchTab("notifications");
  setInterval(() => {
    if (!document.hidden && account) checkAlerts();
  }, 30000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && account) checkAlerts();
  });
  document.addEventListener("change", async (e) => {
    const input = e.target;
    if (!input.matches(".post-form input[type=file]")) return;
    const preview = input.form.querySelector(".photo-preview");
    preview.replaceChildren();
    const file = input.files[0];
    if (!file) return;
    if (
      !["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
      file.size > 5242880
    ) {
      input.value = "";
      return showToast("Select a JPEG, PNG or WebP up to 5 MB", true);
    }
    try {
      const src = await imageData(file);
      if (input.files[0] !== file) return;
      preview.innerHTML =
        '<img alt="Selected photo"><button type="button">Remove photo</button>';
      preview.querySelector("img").src = src;
      preview.querySelector("button").onclick = () => {
        input.value = "";
        preview.replaceChildren();
      };
    } catch (err) {
      showToast(err.message, true);
    }
  });
  document.addEventListener("submit", async (e) => {
    const form = e.target;
    if (!form.matches(".post-form,.reply-form")) return;
    e.preventDefault();
    if (!account) return;
    const button = form.querySelector("button.publish");
    if (button.disabled) return;
    button.disabled = true;
    const owner = account.user.handle,
      body = form.elements.body.value.trim();
    try {
      if (form.matches(".post-form")) {
        const file = form.elements.photo.files[0];
        if (!file && !body) throw Error("Write a comment or choose a photo");
        const photo = file ? (await imageData(file)).split(",")[1] : null;
        await api("post", { place: form.dataset.place, owner, body, photo });
        form.reset();
        form.querySelector(".photo-preview").replaceChildren();
        if (form.isConnected)
          await loadWall(form.parentElement.querySelector(".wall"));
        showToast("Posted");
      } else {
        const card = form.closest(".post-card");
        await api("reply", { owner, id: Number(card.dataset.post), body });
        form.reset();
        form.classList.add("hidden");
        await refreshCard(card);
      }
    } catch (err) {
      showToast(err.message, true);
    } finally {
      button.disabled = false;
    }
  });
  document.addEventListener("click", async (e) => {
    const btn = e.target.closest(
      "[data-interact],[data-more],[data-author],[data-thread],[data-seen]",
    );
    if (!btn || !account) return;
    const d = btn.dataset,
      owner = account.user.handle;
    if (d.author)
      return switchTab("profile", d.author === owner ? "" : d.author);
    if (d.thread) {
      try {
        await api("seen", {
          owner,
          id: Number(d.thread),
          through: Number(d.through),
        });
        return switchTab("thread", d.thread);
      } catch (err) {
        return showToast(err.message, true);
      }
    }
    if (d.more) return loadWall(btn.closest(".wall"), d.more);
    btn.disabled = true;
    try {
      if (d.seen) {
        await api("seen", { owner, through: Number(d.seen) });
        return switchTab("notifications");
      }
      const card = btn.closest(".post-card"),
        id = Number(card.dataset.post);
      if (d.interact === "respond") {
        card.querySelector("form").classList.toggle("hidden");
        card.querySelector("textarea").focus();
        return;
      }
      if (d.interact === "like") {
        await api("like", {
          owner,
          id,
          liked: btn.getAttribute("aria-pressed") !== "true",
        });
        if (card.closest("#feed-list")) switchTab("home");
        else await refreshCard(card);
      } else {
        if (
          !confirm(
            d.reply
              ? "Delete your reply?"
              : "Delete your post, photo and all replies?",
          )
        )
          return;
        await api(d.interact, { owner, id: Number(d.reply || id) });
        if (d.reply) {
          if (card.closest("#feed-list")) switchTab("home");
          else await refreshCard(card);
        } else if (card.closest(".wall")) await loadWall(card.closest(".wall"));
        else switchTab("home");
        checkAlerts();
      }
    } catch (err) {
      showToast(err.message, true);
    } finally {
      btn.disabled = false;
    }
  });
}
function drawVisitMap(places) {
  const el = $("visit-map");
  if (!el || !window.L || !places?.length) return;
  const map = L.map(el, { zoomControl: false }).setView(
    [places[0].lat, places[0].lon],
    11,
  );
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: "&copy; OpenStreetMap",
  }).addTo(map);
  const bounds = [];
  for (const place of places) {
    L.circleMarker([place.lat, place.lon], { radius: 7, color: "#315d45" })
      .addTo(map)
      .bindTooltip(place.name);
    bounds.push([place.lat, place.lon]);
  }
  if (bounds.length) map.fitBounds(bounds, { padding: [20, 20] });
  setTimeout(() => map.invalidateSize(), 0);
}
function socialUI() {
  $("checks").onclick = () => switchTab("queue");
  $("create-sheet").addEventListener("close", () => {
    const choice = $("create-sheet").returnValue;
    if (choice === "place") {
      switchTab("explore");
      $("add").click();
    } else if (choice === "post" || choice === "photo" || choice === "checkin") {
      switchTab("explore");
      showToast(
        choice === "checkin"
          ? "Open a place, then use Check in. Visits stay private."
          : "Open a place to share a post or photo.",
      );
    } else if (choice === "event") {
      switchTab("events");
    } else if (choice === "collection") {
      switchTab("collections");
    }
  });
  document.addEventListener("change", async (e) => {
    const field = e.target.closest("[data-collection-note]");
    if (!field || !account) return;
    try {
      await api("collection-note", {
        id: Number(field.dataset.collectionNote),
        place: field.dataset.place,
        note: field.value,
      });
    } catch (err) {
      showToast(err.message, true);
    }
  });
  document.addEventListener("click", async (e) => {
    const communityBtn = e.target.closest(
      "[data-open-collections],[data-open-events],[data-collection],[data-collection-respond],[data-collection-follow],[data-collection-save],[data-copy-share],[data-revoke-share],[data-collection-remove],[data-event],[data-rsvp],[data-share-event],[data-report-photo],[data-report-event],[data-report-reply],[data-add-to-collection],[data-mod],[data-notice],[data-dismiss-notice]",
    );
    if (communityBtn) {
      try {
        if (communityBtn.dataset.openCollections !== undefined)
          return switchTab(account ? "collections" : "profile");
        if (communityBtn.dataset.openEvents !== undefined) return switchTab("events");
        if (communityBtn.dataset.collection)
          return switchTab("collection", communityBtn.dataset.collection);
        if (communityBtn.dataset.event)
          return switchTab("event", communityBtn.dataset.event);
        if (!account) return switchTab("profile");
        if (communityBtn.dataset.collectionRespond) {
          await api("collection-respond", {
            id: Number(communityBtn.dataset.collectionRespond),
            accept: communityBtn.dataset.accept === "1",
          });
          return switchTab("collections");
        }
        if (communityBtn.dataset.collectionFollow) {
          const id = Number(communityBtn.dataset.collectionFollow);
          const current = await api("collection?id=" + id);
          await api("collection-follow", { id, on: !current.following });
          return switchTab("collection", String(id));
        }
        if (communityBtn.dataset.collectionSave) {
          const id = Number(communityBtn.dataset.collectionSave);
          const current = await api("collection?id=" + id);
          await api("collection-save", { id, on: !current.saved });
          return switchTab("collection", String(id));
        }
        if (communityBtn.dataset.copyShare) {
          await navigator.clipboard.writeText(
            location.origin + "/?share=" + communityBtn.dataset.copyShare,
          );
          showToast("Share link copied");
          return;
        }
        if (communityBtn.dataset.revokeShare) {
          await api("collection-share", {
            id: Number(communityBtn.dataset.revokeShare),
            revoke: true,
          });
          showToast("Share link revoked");
          return switchTab("collection", communityBtn.dataset.revokeShare);
        }
        if (communityBtn.dataset.collectionRemove) {
          await api("collection-place", {
            id: Number(communityBtn.dataset.collectionRemove),
            place: communityBtn.dataset.place,
            remove: true,
          });
          return switchTab("collection", communityBtn.dataset.collectionRemove);
        }
        if (communityBtn.dataset.rsvp) {
          await api("event-rsvp", {
            id: Number(communityBtn.dataset.rsvp),
            status: communityBtn.dataset.status,
            remind: communityBtn.dataset.remind === "1",
          });
          showToast("RSVP saved");
          return switchTab("event", communityBtn.dataset.rsvp);
        }
        if (communityBtn.dataset.shareEvent) {
          await navigator.clipboard.writeText(
            location.origin + "/?event=" + communityBtn.dataset.shareEvent,
          );
          showToast("Event link copied");
          return;
        }
        if (communityBtn.dataset.reportPhoto) {
          const reason = prompt("Why should we review this photo?");
          if (!reason) return;
          await api("report-content", {
            type: "photo",
            target: communityBtn.dataset.reportPhoto,
            category: "inappropriate",
            reason,
          });
          showToast("Photo reported");
          return;
        }
        if (communityBtn.dataset.reportReply || communityBtn.dataset.reportEvent) {
          const reason = prompt("Why should we review this?");
          if (!reason) return;
          await api("report-content", {
            type: communityBtn.dataset.reportReply ? "reply" : "event",
            target: communityBtn.dataset.reportReply || communityBtn.dataset.reportEvent,
            category: "other",
            reason,
          });
          showToast("Report sent for review");
          return;
        }
        if (communityBtn.dataset.mod) {
          const d = communityBtn.dataset;
          await api("moderation-act", {
            action: d.mod,
            id: d.id ? Number(d.id) : undefined,
            handle: d.handle,
            status: d.status,
            type: d.type,
            target: d.target,
            owner: d.owner,
          });
          showToast("Moderation updated");
          return switchTab("moderation");
        }
        if (communityBtn.dataset.dismissNotice !== undefined) {
          const d = communityBtn.dataset;
          await api("dismiss-notification", {
            source: d.source,
            storedId: d.stored ? Number(d.stored) : undefined,
            id: d.id ? Number(d.id) : undefined,
            kind: d.kind,
            actor: d.actor,
            created: Number(d.created),
          });
          return switchTab("notifications");
        }
        if (communityBtn.dataset.notice !== undefined) {
          const d = communityBtn.dataset;
          if (d.thread)
            await api("seen", {
              owner: account.user.handle,
              id: Number(d.thread),
              through: Number(d.through),
            });
          else
            await api("seen", {
              owner: account.user.handle,
              through: Number(d.through),
            });
          const next = openNotice(d.notice, d.thread);
          if (next.tab === "explore" && next.h) {
            switchTab("explore");
            return selectPlace(next.h);
          }
          return switchTab(next.tab, next.h);
        }
        if (communityBtn.dataset.addToCollection) {
          const data = await api("collections");
          const names = data.mine.map((c) => `${c.id}: ${c.title}`).join("\n");
          const choice = prompt(
            "Add to which collection?\n" + (names || "Create a collection first."),
          );
          const id = Number(String(choice || "").split(":")[0]);
          if (!id) return;
          await api("collection-place", {
            id,
            place: communityBtn.dataset.addToCollection,
          });
          showToast("Added to collection");
          return;
        }
      } catch (err) {
        showToast(err.message, true);
      }
      return;
    }
    const feedBtn = e.target.closest("[data-feed],[data-feed-refresh],[data-feed-more],[data-save-place],[data-share-post],[data-report-post],[data-share-visit],[data-nearby-locate]");
    if (!feedBtn) return;
    try {
      if (feedBtn.dataset.feed) {
        feedMode = feedBtn.dataset.feed;
        return switchTab("home");
      }
      if (feedBtn.dataset.nearbyLocate !== undefined) {
        nearbyLocationAsked = true;
        await requestNearbyLocation();
        return switchTab("home");
      }
      if (feedBtn.dataset.feedRefresh !== undefined) return switchTab("home");
      if (feedBtn.dataset.feedMore) {
        const data = await api("home?" + feedParams(feedBtn.dataset.feedMore));
        const helpers = { E, relativeDate, portrait, placeLink, member };
        feedBtn.insertAdjacentHTML(
          "beforebegin",
          data.cards.map((card) => feedCard(card, helpers)).join(""),
        );
        if (data.more) feedBtn.dataset.feedMore = data.next || "";
        else feedBtn.remove();
        return;
      }
      if (!account) return switchTab("profile");
      if (feedBtn.dataset.savePlace) {
        save(feedBtn.dataset.savePlace, "Favorites");
        showToast("Saved to Favorites");
        return;
      }
      if (feedBtn.dataset.sharePost) {
        await navigator.clipboard.writeText(
          location.origin + "/?place=" + encodeURIComponent(feedBtn.dataset.place),
        );
        showToast("Post link copied");
        return;
      }
      if (feedBtn.dataset.reportPost) {
        const reason = prompt("Why should we review this post?");
        if (!reason) return;
        await api("report-content", {
          type: "post",
          target: feedBtn.dataset.reportPost,
          category: "other",
          reason,
        });
        showToast("Report sent for review");
        return;
      }
      if (feedBtn.dataset.shareVisit) {
        const visits = await api("visits");
        const visit = visits.items.find(
          (item) => String(item.id) === feedBtn.dataset.shareVisit,
        );
        if (!visit) return;
        await api("share-checkin", {
          owner: account.user.handle,
          id: visit.id,
          shared: true,
        });
        await api(
          "post",
          {
            owner: account.user.handle,
            place: visit.place,
            body: visit.note || "Shared a visit.",
          },
          201,
        );
        showToast("Visit shared as a post");
      }
    } catch (err) {
      showToast(err.message, true);
    }
  });
  document.addEventListener("submit", async (e) => {
    if (!e.target.matches(".checkin-form")) return;
    e.preventDefault();
    if (!account) return switchTab("profile");
    const form = e.target;
    const data = new FormData(form);
    try {
      await api("checkin", {
        owner: account.user.handle,
        place: form.dataset.place,
        note: data.get("note"),
        rating: data.get("rating") ? Number(data.get("rating")) : null,
        photo: await readPhoto(form.querySelector("[name=photo]").files[0]),
        answers: {
          crowd: data.get("crowd"),
          atmosphere: data.get("atmosphere"),
          seating: data.get("seating"),
          fit: data.get("fit"),
        },
      });
      form.reset();
      showToast("Private check-in saved");
    } catch (err) {
      showToast(err.message, true);
    }
  });
  $("network").onsubmit = async (e) => {
    if (e.target.matches(".reply-form")) return;
    e.preventDefault();
    const form = e.target,
      b = Object.fromEntries(new FormData(form));
    delete b.placeQuery;
    const btn = form.querySelector("button:not([type='button'])");
    if (btn) btn.disabled = true;
    try {
      if (form.id === "find") {
        const { users } = await api(
          "people?user=" + encodeURIComponent(b.query),
        );
        $("matches").innerHTML =
          users.map((p) => member(p.handle)).join("") || "No matches";
        return;
      }
      if (form.id === "credentials") {
        await api(authMode, b);
        form.reset();
        await session();
        authMode = "login";
      }
      if (form.id === "settings") {
        const visibility = {};
        for (const key of [
          "bio",
          "city",
          "activities",
          "neighborhoods",
          "featured",
          "badges",
          "photos",
          "stats",
        ])
          visibility[key] = !!form.querySelector(`[name=vis-${key}]`)?.checked;
        await api("edit", {
          ...b,
          private: !!b.private,
          activities: String(b.activities || "")
            .split(",")
            .map((x) => x.trim())
            .filter(Boolean),
          neighborhoods: String(b.neighborhoods || "")
            .split(",")
            .map((x) => x.trim())
            .filter(Boolean),
          featured: account.user.featured?.map((x) => x.place) || [],
          visibility,
        });
        await session();
      }
      if (form.id === "avatar") await api("avatar", b.photo);
      if (form.id === "cover") await api("cover", b.photo);
      if (form.id === "password") await api("password", b);
      if (form.id === "notification-prefs") {
        const prefs = {};
        for (const key of [
          "follows",
          "likes",
          "replies",
          "mentions",
          "collections",
          "events",
          "badges",
          "places",
          "grouping",
        ])
          prefs[key] = !!form.elements[key].checked;
        await api("notification-prefs", prefs);
        showToast("Notification preferences saved");
        return switchTab("settings");
      }
      if (form.id === "delete-account") {
        if (!confirm("Delete this account and personal data?")) return;
        await api("delete-account", { password: b.password });
        location.replace("/");
        return;
      }
      if (form.id === "collection-create") {
        const created = await api("collection-create", b);
        showToast("Collection created");
        return switchTab("collection", String(created.id));
      }
      if (form.id === "collection-edit") {
        await api("collection-edit", { ...b, id: Number(form.dataset.id) });
        if (form.cover.files[0])
          await api(
            "collection-cover?id=" + encodeURIComponent(form.dataset.id),
            form.cover.files[0],
          );
        showToast("Collection saved");
        return switchTab("collection", form.dataset.id);
      }
      if (form.id === "collection-invite") {
        await api("collection-invite", { ...b, id: Number(form.dataset.id) });
        showToast("Invitation sent");
        return switchTab("collection", form.dataset.id);
      }
      if (form.id === "collection-add") {
        if (!b.place) throw new Error("Choose a place from the search results");
        await api("collection-place", { ...b, id: Number(form.dataset.id) });
        showToast("Place added");
        return switchTab("collection", form.dataset.id);
      }
      if (form.id === "event-filters") {
        const params = new URLSearchParams(b);
        return switchTab("events", params.toString());
      }
      if (form.id === "event-create") {
        if (!account) return switchTab("profile");
        if (!b.place) throw new Error("Choose a place from the search results");
        await api("event", {
          owner: account.user.handle,
          ...b,
          starts: Date.parse(b.starts),
          capacity: b.capacity ? Number(b.capacity) : null,
          inviteOnly: !!form.inviteOnly.checked,
          invites: String(b.invites || "")
            .split(",")
            .map((x) => x.trim())
            .filter(Boolean),
        });
        showToast("Gathering published");
        return switchTab("events");
      }
      if (form.id === "event-update") {
        await api("event-update", { id: Number(form.dataset.id), body: b.body });
        showToast("Update posted");
        return switchTab("event", form.dataset.id);
      }
      if (form.id === "event-invite") {
        await api("event-invite", { id: Number(form.dataset.id), handle: b.handle });
        showToast("Invitation sent");
        return switchTab("event", form.dataset.id);
      }
      showToast(form.id === "credentials" ? "Signed in" : "Changes saved");
      switchTab("profile");
    } catch (err) {
      showToast(err.message, true);
    } finally {
      if (btn) btn.disabled = false;
    }
  };
  $("network").onclick = async (e) => {
    if (e.target.closest("#export-account")) {
      try {
        const data = await api("export");
        const blob = new Blob([JSON.stringify(data, null, 2)], {
          type: "application/json",
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = "thirdplace-export.json";
        a.click();
        URL.revokeObjectURL(url);
        showToast("Export downloaded");
      } catch (err) {
        showToast(err.message, true);
      }
      return;
    }
    const b = e.target.closest("[data-act]");
    if (!b) return;
    const { act, user: h } = b.dataset;
    b.disabled = true;
    try {
      if (act === "mode") {
        authMode = authMode === "register" ? "login" : "register";
        return network(state.tab);
      }
      if (act === "visit") {
        switchTab("profile", h);
        return;
      }
      if (
        act === "home" ||
        act === "explore" ||
        act === "notifications" ||
        act === "settings" ||
        act === "visits" ||
        act === "moderation"
      )
        return switchTab(act);
      if (act === "place") {
        switchTab("explore");
        return selectPlace(h);
      }
      if (act === "logout") {
        await writes;
        await api("logout", {});
        location.replace("/");
        return;
      }
      if (act === "shareFavorite") {
        library[h].shared = !library[h].shared;
        persist(h);
        return network("saved");
      }
      if (act === "import") {
        for (const [id, v] of Object.entries(guest())) {
          const old = library[id];
          library[id] = {
            lists: [...new Set([...(old?.lists || []), ...v.lists])],
            note: old?.note || v.note,
            shared: old?.shared ?? false,
          };
          persist(id);
        }
        return network("saved");
      }
      const reason = act === "report" ? prompt("What should we review?") : "";
      if (act === "report" && !reason) return;
      await api(act, { handle: h, reason });
      if (act === "report") {
        showToast("Report sent for review");
        return;
      }
      switchTab(
        act === "block" ? "home" : "profile",
        ["follow", "unfollow"].includes(act) ? h : "",
      );
    } catch (err) {
      showToast(err.message, true);
    } finally {
      btn.disabled = false;
    }
  };
}
if (typeof document !== "undefined") {
  setupTheme();
  init();
}
