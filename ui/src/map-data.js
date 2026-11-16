import { mergedRecords, valueText } from './data.js';

export function mapData(data, options = {}) {
  const result = mergedRecords(data, options.placeAliases ?? ['places'], options.idField);
  const items = [];
  let unlocated = result.invalid;
  for (const { id, record } of result.records) {
    const latitude = record[options.latitudeField ?? 'latitude'];
    const longitude = record[options.longitudeField ?? 'longitude'];
    // Do not turn null, empty strings or references into a plausible coordinate.
    if (typeof latitude !== 'number' || !Number.isFinite(latitude) || Math.abs(latitude) > 85.05112878 ||
        typeof longitude !== 'number' || !Number.isFinite(longitude) || Math.abs(longitude) > 180) {
      unlocated++; continue;
    }
    const raw = record[options.sourceField];
    items.push({ id, record, latitude, longitude,
      label: valueText(record[options.labelField ?? 'label'], id),
      note: valueText(record[options.noteField]),
      sources: (Array.isArray(raw) ? raw : [raw]).filter((url) => typeof url === 'string' && /^https?:\/\//i.test(url)),
    });
  }
  return { items, unlocated, partial: Object.values(data).some((set) => set?.truncated) };
}
