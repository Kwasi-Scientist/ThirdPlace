export function checkinPanel(placeId) {
  return `<details class="checkin-box"><summary>Check in</summary>
    <p>Private by default. This does not share your location or that you are here now.</p>
    <form class="checkin-form" data-place="${placeId}">
      <label>Note<textarea name="note" maxlength="500" placeholder="Optional note for yourself"></textarea></label>
      <label>Your rating<select name="rating"><option value="">Skip</option><option>5</option><option>4</option><option>3</option><option>2</option><option>1</option></select></label>
      <label>Photo<input type="file" name="photo" accept="image/jpeg,image/png,image/webp"></label>
      <details><summary>Optional visit questions</summary>
        <label>Crowd<select name="crowd"><option value="">Skip</option><option>Empty</option><option>Some seats</option><option>Packed</option></select></label>
        <label>Atmosphere<select name="atmosphere"><option value="">Skip</option><option>Quiet</option><option>Moderate</option><option>Lively</option></select></label>
        <label>Seating<select name="seating"><option value="">Skip</option><option>Plenty</option><option>Limited</option><option>None</option></select></label>
        <label>Good for this visit?<select name="fit"><option value="">Skip</option><option>Great fit</option><option>Okay</option><option>Not a fit</option></select></label>
      </details>
      <button class="primary">Save private check-in</button>
    </form>
  </details>`;
}

export async function readPhoto(file) {
  if (!file) return "";
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}
