/* Shared, deterministic scene data and DOM projection math; no graphics runtime. */
(function (root) {
  'use strict';
  const hash = (value) => Array.from(String(value)).reduce((n, c) => ((n * 31) + c.charCodeAt(0)) >>> 0, 0);
  function groups(entries, continues, round = 0) {
    const available = new Map(entries.map((entry) => [entry.id, entry]));
    const used = new Set();
    const take = (items) => {
      const chosen=[];
      for(const entry of items) if(chosen.length<3 && available.has(entry.id) && !used.has(entry.id)) {
        used.add(entry.id);chosen.push(available.get(entry.id));
      }
      return chosen;
    };
    const watching = take(continues);
    const recent = take([...entries].sort((a, b) => b.added - a.added || a.title.localeCompare(b.title)));
    const pool = entries.filter((entry) => !used.has(entry.id)).sort((a, b) => hash(a.id) - hash(b.id));
    const offset = pool.length ? (round * 3) % pool.length : 0;
    const tonight = take([...pool.slice(offset), ...pool.slice(0, offset)]);
    return [
      { id: 'continue', label: 'Continue Watching', entries: watching, bays: [0, 1, 2] },
      { id: 'recent', label: 'Recently Added', entries: recent, bays: [3, 4, 5] },
      { id: 'tonight', label: 'For Tonight', entries: tonight, bays: [6, 7, 8] },
    ].filter((group) => group.entries.length);
  }

  // Solve the planar homography, preserving the real video element and WebVTT cues.
  function projectQuad(points, width = 960, height = 540) {
    const source = [[0, 0], [1, 0], [1, 1], [0, 1]];
    const rows = [];
    source.forEach(([u, v], index) => {
      const { x, y } = points[index];
      rows.push([u, v, 1, 0, 0, 0, -u * x, -v * x, x]);
      rows.push([0, 0, 0, u, v, 1, -u * y, -v * y, y]);
    });
    for (let col = 0; col < 8; col += 1) {
      let pivot = col;
      for (let row = col + 1; row < 8; row += 1) if (Math.abs(rows[row][col]) > Math.abs(rows[pivot][col])) pivot = row;
      [rows[col], rows[pivot]] = [rows[pivot], rows[col]];
      const divisor = rows[col][col];
      if (Math.abs(divisor) < 1e-10) return null;
      rows[col] = rows[col].map((value) => value / divisor);
      for (let row = 0; row < 8; row += 1) {
        if (row === col) continue;
        const factor = rows[row][col];
        rows[row] = rows[row].map((value, index) => value - factor * rows[col][index]);
      }
    }
    const [a, b, c, d, e, f, g, h] = rows.map((row) => row[8]);
    const matrix = [a / width, d / width, 0, g / width, b / height, e / height, 0, h / height, 0, 0, 1, 0, c, f, 0, 1];
    return `matrix3d(${matrix.join(',')})`;
  }
  const api = { groups, projectQuad };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MidnightData = api;
})(typeof window === 'undefined' ? globalThis : window);
